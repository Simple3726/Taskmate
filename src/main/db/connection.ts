import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  DEFAULT_WORKSPACE_COLOR,
  DEFAULT_WORKSPACE_ICON,
  DEFAULT_WORKSPACE_NAME
} from '@shared/constants'
import * as schema from './schema'

export interface DatabaseContext {
  sqlite: Database.Database
  db: BetterSQLite3Database<typeof schema>
  dbPath: string
  close: () => void
}

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#007AFF',
  icon TEXT NOT NULL DEFAULT 'folder',
  context TEXT NOT NULL DEFAULT '',
  no_ai INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY NOT NULL,
  raw_text TEXT NOT NULL,
  workspace_hint_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  draft_payload TEXT,
  created_at TEXT NOT NULL,
  parsed_at TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_captures_status_created
  ON captures(status, created_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  due_time TEXT,
  duration_minutes INTEGER,
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'todo',
  needs_review INTEGER NOT NULL DEFAULT 0,
  review_reason TEXT,
  confidence REAL,
  source_capture_id TEXT REFERENCES captures(id) ON DELETE SET NULL,
  google_event_id TEXT,
  sync_to_calendar INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_workspace_deleted_status
  ON tasks(workspace_id, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date_deleted
  ON tasks(due_date, deleted_at);
CREATE INDEX IF NOT EXISTS idx_tasks_source_capture
  ON tasks(source_capture_id);

CREATE TABLE IF NOT EXISTS subtasks (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subtasks_task_id
  ON subtasks(task_id);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS task_tags (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, tag_id)
);

CREATE TABLE IF NOT EXISTS ai_runs (
  id TEXT PRIMARY KEY NOT NULL,
  capture_id TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  input_json TEXT NOT NULL,
  output_json TEXT,
  latency_ms INTEGER NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_runs_created_at
  ON ai_runs(created_at);

CREATE TABLE IF NOT EXISTS dictionary (
  id TEXT PRIMARY KEY NOT NULL,
  term TEXT NOT NULL,
  meaning TEXT NOT NULL,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  op TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_queue_next_retry
  ON sync_queue(next_retry_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_reminders (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  snoozed_until TEXT,
  fired_for_key TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`

const CURRENT_SCHEMA_VERSION = 1

export function createDatabaseConnection(
  dbPath: string,
  options: { backupDir?: string } = {}
): DatabaseContext {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const fileExistedBeforeOpen = dbPath !== ':memory:' && existsSync(dbPath)
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('synchronous = NORMAL')
  sqlite.pragma('busy_timeout = 5000')

  // Register Unicode NFC + Vietnamese locale case-folding for Ctrl+F SQLite search
  sqlite.function('vi_norm', { deterministic: true }, (value: unknown) => {
    if (typeof value !== 'string') return ''
    return value.normalize('NFC').toLocaleLowerCase('vi-VN')
  })

  // FR-08: Automatic pre-migration backup when upgrading an existing on-disk DB schema
  const existingSchemaVersion = Number(sqlite.pragma('user_version', { simple: true }) ?? 0)
  if (
    fileExistedBeforeOpen &&
    existingSchemaVersion > 0 &&
    existingSchemaVersion < CURRENT_SCHEMA_VERSION
  ) {
    const preMigrationDir = options.backupDir ?? join(dirname(dbPath), 'backups')
    mkdirSync(preMigrationDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15)
    copyFileSync(dbPath, join(preMigrationDir, `taskmate-pre-migration-${stamp}.db`))
  }

  sqlite.exec(BOOTSTRAP_SQL)
  if (existingSchemaVersion < CURRENT_SCHEMA_VERSION) {
    sqlite.pragma(`user_version = ${CURRENT_SCHEMA_VERSION}`)
  }

  const db = drizzle(sqlite, { schema })
  seedDefaultWorkspace(sqlite, db)

  return {
    sqlite,
    db,
    dbPath,
    close: () => {
      if (sqlite.open) {
        sqlite.close()
      }
    }
  }
}

function seedDefaultWorkspace(
  sqlite: Database.Database,
  db: BetterSQLite3Database<typeof schema>
): void {
  const seedTx = sqlite.transaction(() => {
    const existing = db
      .select()
      .from(schema.workspaces)
      .where(eq(schema.workspaces.isDefault, 1))
      .get()

    if (!existing) {
      const now = new Date().toISOString()
      db.insert(schema.workspaces)
        .values({
          id: randomUUID(),
          name: DEFAULT_WORKSPACE_NAME,
          color: DEFAULT_WORKSPACE_COLOR,
          icon: DEFAULT_WORKSPACE_ICON,
          context: 'Công việc đời sống và cá nhân hằng ngày',
          noAi: 0,
          isDefault: 1,
          archived: 0,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now
        })
        .run()
    }
  })

  seedTx()
}

export interface DatabaseHealth {
  sqliteVersion: string
  journalMode: string
  foreignKeysEnabled: boolean
  defaultWorkspaceName: string | null
}

export function getDatabaseHealth(ctx: DatabaseContext): DatabaseHealth {
  const versionRow = ctx.sqlite
    .prepare<[], { version: string }>('SELECT sqlite_version() AS version')
    .get()
  const journalMode = String(ctx.sqlite.pragma('journal_mode', { simple: true }) ?? '')
  const foreignKeys = Number(ctx.sqlite.pragma('foreign_keys', { simple: true }) ?? 0)

  const defaultWorkspace = ctx.db
    .select({ name: schema.workspaces.name })
    .from(schema.workspaces)
    .where(eq(schema.workspaces.isDefault, 1))
    .get()

  return {
    sqliteVersion: versionRow?.version ?? 'unknown',
    journalMode: journalMode.toLowerCase(),
    foreignKeysEnabled: foreignKeys === 1,
    defaultWorkspaceName: defaultWorkspace?.name ?? null
  }
}
