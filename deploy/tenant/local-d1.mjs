/* A small D1-compatible adapter for local SQLite tests and the dev server.
   This file is not part of the deployed Worker graph. */
import { Database } from "bun:sqlite";

export class LocalStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new LocalStatement(this.db, this.sql, params);
  }

  runSync() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
  }

  async run() {
    return this.runSync();
  }

  async all() {
    return { results: this.db.prepare(this.sql).all(...this.params) };
  }

  async first(column) {
    const row = this.db.prepare(this.sql).get(...this.params) ?? null;
    return column ? (row?.[column] ?? null) : row;
  }
}

export class LocalD1 {
  constructor() {
    this.db = new Database(":memory:");
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  prepare(sql) {
    return new LocalStatement(this.db, sql);
  }

  async batch(statements) {
    const transaction = this.db.transaction(() => statements.map((statement) => statement.runSync()));
    return transaction();
  }

  exec(sql) {
    this.db.exec(sql);
    return { count: 0 };
  }
}
