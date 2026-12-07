// Drafts live here and nowhere else. One SQLite file is the archive (V2 decision 1).
//
// The lane is stored by id + conventions version with the field values as JSON, so a draft
// composed under conventions v1 can still be read after the lane changes — it just gets
// re-validated knowingly against the version it was written with.

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Draft } from "./lane";

export interface DraftRow {
  id: string;
  lane: string;
  conventions: number;
  fields: Draft;
  created_at: number;
  updated_at: number;
}

export type Db = Database;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS drafts (
      id          TEXT PRIMARY KEY,
      lane        TEXT NOT NULL,
      conventions INTEGER NOT NULL,
      fields      TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      updated_at  INTEGER NOT NULL
    );
  `);
  return db;
}

export function saveDraft(
  db: Db,
  input: { id?: string; lane: string; conventions: number; fields: Draft },
): DraftRow {
  const now = Date.now();
  const id = input.id ?? crypto.randomUUID();
  const existing = getDraft(db, id);

  db.query(
    `INSERT INTO drafts (id, lane, conventions, fields, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(id) DO UPDATE SET
       fields = excluded.fields,
       conventions = excluded.conventions,
       updated_at = excluded.updated_at`,
  ).run(id, input.lane, input.conventions, JSON.stringify(input.fields), existing?.created_at ?? now, now);

  return getDraft(db, id)!;
}

export function getDraft(db: Db, id: string): DraftRow | null {
  const row = db
    .query<{ id: string; lane: string; conventions: number; fields: string; created_at: number; updated_at: number }, [string]>(
      `SELECT id, lane, conventions, fields, created_at, updated_at FROM drafts WHERE id = ?1`,
    )
    .get(id);
  if (!row) return null;
  return { ...row, fields: JSON.parse(row.fields) as Draft };
}

export function listDrafts(db: Db, limit = 50): DraftRow[] {
  const rows = db
    .query<{ id: string; lane: string; conventions: number; fields: string; created_at: number; updated_at: number }, [number]>(
      `SELECT id, lane, conventions, fields, created_at, updated_at
         FROM drafts ORDER BY updated_at DESC LIMIT ?1`,
    )
    .all(limit);
  return rows.map((r) => ({ ...r, fields: JSON.parse(r.fields) as Draft }));
}

export function deleteDraft(db: Db, id: string): boolean {
  const res = db.query(`DELETE FROM drafts WHERE id = ?1`).run(id);
  return res.changes > 0;
}
