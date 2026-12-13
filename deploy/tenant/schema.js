/* Applies the checked-in migrations once per version.
   The deploy host provisions an empty D1 database; this keeps the first boot
   self-contained without a Wrangler token. An existing database is not skipped
   as a whole: each recorded version is skipped, and every unrecorded migration
   is applied. A column or table that already exists means an older deployment
   applied that step before versions were recorded, so it is not an error. */

import { MIGRATIONS } from "./migrations.generated.js";

/* State belongs to the database object, not to the module: an isolate can hold
   more than one DB and the local harness uses several. `ready` is only set when
   nothing is pending, or after a second failed attempt, so a temporary D1 error
   gets one retry without turning every request into a migration attempt. */
const schemaState = new WeakMap();

export function schemaStatus(db) {
  return (
    schemaState.get(db)?.result || { applied: 0, adopted: false, pending: [], checked: false }
  );
}

function statementsOf(sql) {
  /* D1's exec parser rejects a leading comment as an incomplete statement.
     Remove line comments and run one prepared statement at a time. */
  return sql
    .replace(/^\s*--.*$/gm, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function alreadyApplied(error) {
  const text = String(error?.message || error || "").toLowerCase();
  return (
    text.includes("duplicate column name") ||
    text.includes("already exists") ||
    text.includes("duplicate table") ||
    text.includes("duplicate index")
  );
}

export async function ensureSchema(db) {
  /* A caller can pass a stub binding in a test or a health probe. It cannot
     hold a schema, so treat it like a missing database instead of throwing on
     every request. */
  if (!db || typeof db.prepare !== "function") {
    return { applied: 0, adopted: false, pending: [] };
  }
  const previous = schemaState.get(db);
  /* A finished database does no work again. Keep the last real result for
     health, but report zero applied for this boot. */
  if (previous?.ready) return { ...previous.result, applied: 0 };
  /* A failed migration is retried, but not on every request. */
  if (previous?.nextRetryAt && previous.nextRetryAt > Date.now()) {
    return { ...previous.result, applied: 0 };
  }

  const existing = await db
    .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .first();
  const adopted = Number(existing?.count || 0) > 0;

  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const recorded = await db.prepare("SELECT version FROM schema_migrations").all();
  const done = new Set((recorded?.results || []).map((row) => row.version));

  let applied = 0;
  const pending = [];
  for (const migration of MIGRATIONS) {
    if (done.has(migration.name)) continue;
    let failure = null;
    const statements = statementsOf(migration.sql);
    /* Migration 0013 rebuilds a table. All of its statements must run in one
       transaction, or a failure between the drop and the rename could lose the
       only copy. D1 batch and the local adapter both roll back on error. */
    if (
      ["0013_assistant_control_mode.sql", "0028_integration_revocation_status.sql"].includes(
        migration.name,
      ) &&
      typeof db.batch === "function" &&
      statements.length > 1
    ) {
      try {
        await db.batch(statements.map((statement) => db.prepare(statement)));
        await db
          .prepare("INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)")
          .bind(migration.name, new Date().toISOString())
          .run();
        applied += 1;
        continue;
      } catch (error) {
        pending.push(migration.name);
        console.error("[schema]", migration.name, error?.message || String(error));
        continue;
      }
    }
    for (const statement of statements) {
      try {
        await db.prepare(statement).run();
      } catch (error) {
        if (alreadyApplied(error)) continue;
        failure = error;
        break;
      }
    }
    if (failure) {
      /* Stop this version, keep the ones already recorded and report it. The
         next boot retries; a half-applied step is idempotent because every
         statement is either guarded or tolerated as already applied. */
      pending.push(migration.name);
      console.error("[schema]", migration.name, failure?.message || String(failure));
      continue;
    }
    await db
      .prepare("INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)")
      .bind(migration.name, new Date().toISOString())
      .run();
    applied += 1;
  }

  const result = { applied, adopted, pending };
  const attempts = (previous?.attempts || 0) + 1;
  schemaState.set(db, {
    ready: pending.length === 0,
    attempts,
    nextRetryAt: pending.length ? Date.now() + 60_000 : 0,
    result,
  });
  return result;
}
