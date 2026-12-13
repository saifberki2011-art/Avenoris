/* Proves that an existing database is upgraded to the current schema.

   The old runner treated any database with a `users` table as fully migrated,
   so tables added later (n8n, agent center, owner secrets) never appeared on a
   deployment that already had users. This check starts from the first migration
   only and requires every later version to be applied without losing a row. */

import { readFileSync } from "node:fs";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { ensureSchema } from "./tenant/schema.js";

let passed = 0;
function ok(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const db = new LocalD1();
db.exec(readFileSync(new URL("./db/migrations/0001_multitenant.sql", import.meta.url), "utf8"));
db.exec(
  `INSERT OR IGNORE INTO users
     (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
   VALUES ('user-old', 'owner@old.test', 'Owner', 'hash', 'platform_owner', 'active',
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
);

const result = await ensureSchema(db);
ok(result.adopted === true, "an existing database is recognized");
ok(result.applied >= 10, "every unrecorded migration is applied");
ok(Array.isArray(result.pending) && result.pending.length === 0, "no migration is left pending");

const tables = new Set(
  (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map(
    (row) => row.name,
  ),
);
for (const name of [
  "n8n_connections",
  "n8n_workflows",
  "n8n_executions",
  "agent_configs",
  "documents",
  "agent_profiles",
  "agent_events",
  "task_runtime",
  "assistant_messages",
  "agent_daily_usage",
  "owner_secrets",
  "n8n_remote_workflows",
  "n8n_remote_executions",
  "n8n_sync_state",
  "vps_metric_snapshots",
  "vps_metric_tokens",
  "ai_budget_settings",
  "ai_agent_budgets",
  "ai_budget_ledger",
  "ai_budget_events",
  "ai_result_cache",
  "tenant_oauth_apps",
  "sheet_write_requests",
]) {
  ok(tables.has(name), `table exists after upgrade: ${name}`);
}

const users = await db.prepare("SELECT COUNT(*) AS count FROM users").first();
ok(Number(users?.count || 0) === 1, "existing rows survive the upgrade");

/* A few migrations insert a short version name themselves, so the table can
   hold an extra synonym row. Every migration still has a recorded version. */
const recorded = new Set(
  (await db.prepare("SELECT version FROM schema_migrations").all()).results.map(
    (row) => row.version,
  ),
);
for (const name of [
  "0007_platform.sql",
  "0009_execution.sql",
  "0010_agent_center.sql",
  "0011_agent_daily_usage.sql",
  "0012_owner_secrets.sql",
  "0017_n8n_sync_metrics.sql",
  "0018_prospects_notifications.sql",
  "0021_ai_budget",
  "0022_ai_minute_budget",
  "0025_tenant_oauth_apps",
  "0026_oauth_state_binding",
  "0027_sheet_write_requests",
  "0028_integration_revocation_status",
]) {
  ok(recorded.has(name), `version is recorded: ${name}`);
}

const columns = new Set(
  (await db.prepare("PRAGMA table_info(ai_usage)").all()).results.map((row) => row.name),
);
ok(columns.has("cost_micros"), "an added column is present after the upgrade");

const oauthColumns = new Set(
  (await db.prepare("PRAGMA table_info(oauth_states)").all()).results.map((row) => row.name),
);
ok(oauthColumns.has("binding_hash"), "OAuth state has a browser binding hash");
ok(oauthColumns.has("config_json"), "OAuth state stores per-flow configuration");

const integrationSql = (
  await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'integrations'").first()
)?.sql || "";
ok(
  integrationSql.includes("revocation_pending"),
  "failed Google revocations have a visible pending status",
);

const again = await ensureSchema(db);
ok(again.applied === 0, "a migrated database needs no work on the next boot");
ok(again.pending.length === 0, "a migrated database reports nothing pending");

/* The real upgrade case: a later migration was applied by an older deployment
   but no version was recorded. The replay must tolerate the duplicate columns
   instead of stopping, and it must not lose the rows. */
const replay = new LocalD1();
replay.exec(readFileSync(new URL("./db/migrations/0001_multitenant.sql", import.meta.url), "utf8"));
replay.exec(readFileSync(new URL("./db/migrations/0007_platform.sql", import.meta.url), "utf8"));
replay.exec("DELETE FROM schema_migrations");
replay.exec(
  `INSERT OR IGNORE INTO users
     (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
   VALUES ('user-replay', 'owner@replay.test', 'Owner', 'hash', 'platform_owner', 'active',
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
);
const replayResult = await ensureSchema(replay);
ok(replayResult.pending.length === 0, "a partly applied migration replays without pending work");
ok(replayResult.applied >= 10, "the replay records every version");
const replayUsers = await replay.prepare("SELECT COUNT(*) AS count FROM users").first();
ok(Number(replayUsers?.count || 0) === 1, "the replay keeps the existing row");
const replaySecrets = await replay
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'owner_secrets'")
  .first();
ok(Boolean(replaySecrets), "the replay adds the table the old deployment missed");

console.log(`\n schema checks passed: ${passed} assertions. D1 was local SQLite; no network call was made.`);
