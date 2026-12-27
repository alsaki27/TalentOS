// src/lib/backup.ts
// Snapshot the core tables to JSON. Built after this app lived through an hour-long
// Supabase outage and a fully wiped `jobs` table mid-session — recovery only worked
// because a source import file happened to still be on disk. This is the safety net
// for next time that isn't down to luck.

import { query } from "@/server/db/neon";
import { uploadFileInParts, downloadFile } from "@/server/storage/storageApi";

const BACKUP_TABLES = ["candidates", "jobs", "applications", "resumes"] as const;
const RESTORE_TABLES = ["candidates", "jobs", "resumes", "applications"] as const;

export interface BackupSnapshot {
  takenAt: string;
  tables: Record<string, unknown[]>;
  counts: Record<string, number>;
}

// Rows are read and written in batches: these tables no longer fit in a
// Worker's 128 MB at once, which failed every scheduled backup.
const BATCH_ROWS = 200;

// The snapshot as JSON text, a piece at a time, one row per line. `counts` is
// filled in as rows are read and written last.
export async function* backupSnapshotJson(takenAt: string, counts: Record<string, number>) {
  yield `{"takenAt":${JSON.stringify(takenAt)},"tables":{`;
  for (const [index, table] of BACKUP_TABLES.entries()) {
    yield `${index ? "," : ""}${JSON.stringify(table)}:[`;
    let after: unknown = null;
    counts[table] = 0;
    for (;;) {
      // Postgres writes each row's JSON. Parsing rows and serialising them again
      // here ran past the Worker's CPU limit.
      const rows: { id: unknown; json: string }[] =
        (await query<{ id: unknown; json: string }>(
          `SELECT t.id, row_to_json(t)::text AS json FROM ${table} t${after === null ? "" : " WHERE t.id > $1"} ORDER BY t.id LIMIT ${BATCH_ROWS}`,
          after === null ? [] : [after]
        )) ?? [];
      if (!rows.length) break;
      yield `${counts[table] ? "," : ""}\n${rows.map((row) => row.json).join(",\n")}`;
      counts[table] += rows.length;
      if (rows.length < BATCH_ROWS) break;
      after = rows[rows.length - 1].id;
    }
    yield "]";
  }
  yield `},"counts":${JSON.stringify(counts)}}`;
}

export async function storeBackupSnapshot() {
  const takenAt = new Date().toISOString();
  const counts: Record<string, number> = {};
  const path = `backups/${takenAt.replace(/[:.]/g, "-")}.json`;
  await uploadFileInParts(path, backupSnapshotJson(takenAt, counts), "application/json");
  return { path, takenAt, counts };
}

export function parseBackupSnapshot(input: unknown): BackupSnapshot {
  if (!input || typeof input !== "object") throw new Error("Invalid backup snapshot.");
  const snapshot = input as Partial<BackupSnapshot>;
  if (typeof snapshot.takenAt !== "string" || !snapshot.tables || typeof snapshot.tables !== "object") {
    throw new Error("Invalid backup snapshot.");
  }

  for (const table of BACKUP_TABLES) {
    if (!Array.isArray(snapshot.tables[table])) {
      throw new Error(`Backup snapshot is missing table: ${table}`);
    }
  }

  return {
    takenAt: snapshot.takenAt,
    tables: snapshot.tables as Record<string, unknown[]>,
    counts: snapshot.counts ?? {},
  };
}

export async function loadStoredBackupSnapshot(path: string): Promise<BackupSnapshot> {
  const cleanPath = path.startsWith("backups/") ? path : `backups/${path}`;
  const blob = await downloadFile(cleanPath);
  const text = await blob.text();
  return parseBackupSnapshot(JSON.parse(text));
}

export async function restoreBackupSnapshot(snapshot: BackupSnapshot) {
  const restored: Record<string, number> = {};

  for (const table of RESTORE_TABLES) {
    const rows = snapshot.tables[table] ?? [];
    if (!rows.length) {
      restored[table] = 0;
      continue;
    }

    const cols = Object.keys(rows[0] as Record<string, unknown>);
    for (const row of rows) {
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
      const values = cols.map((col) => (row as any)[col]);
      await query(
        `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${cols.map((col) => `${col} = EXCLUDED.${col}`).join(", ")}`,
        values
      );
    }
    restored[table] = rows.length;
  }

  return restored;
}
