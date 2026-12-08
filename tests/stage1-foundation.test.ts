import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDatabaseConnection, getDatabaseHealth } from '@main/db/connection'
import * as schema from '@main/db/schema'
import { DEFAULT_WORKSPACE_NAME } from '@shared/constants'
import {
  OpenExternalUrlPayloadSchema,
  WindowControlPayloadSchema
} from '@shared/ipc-schemas'
import { formatVietnameseDeadline } from '@shared/date-format'

describe('Stage 1 — Foundation: SQLite WAL, Drizzle Schema, Zod IPC & Ocean Glass Utils', () => {
  it('opens a file-backed SQLite database in WAL mode and seeds default "Cá nhân" workspace once', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-stage1-'))
    const dbFile = join(tempDir, 'taskmate.db')

    const ctx1 = createDatabaseConnection(dbFile)
    try {
      const health = getDatabaseHealth(ctx1)
      expect(health.journalMode).toBe('wal')
      expect(health.foreignKeysEnabled).toBe(true)
      expect(health.defaultWorkspaceName).toBe(DEFAULT_WORKSPACE_NAME)

      const allWorkspaces = ctx1.db.select().from(schema.workspaces).all()
      expect(allWorkspaces).toHaveLength(1)
      expect(allWorkspaces[0]?.name).toBe('Cá nhân')
      expect(allWorkspaces[0]?.isDefault).toBe(1)
      expect(allWorkspaces[0]?.noAi).toBe(0)
    } finally {
      ctx1.close()
    }

    // Re-opening must not duplicate the default workspace
    const ctx2 = createDatabaseConnection(dbFile)
    try {
      const allWorkspacesAfterReopen = ctx2.db.select().from(schema.workspaces).all()
      expect(allWorkspacesAfterReopen).toHaveLength(1)
    } finally {
      ctx2.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('creates all 10 required Spec v1.1 Section 6 tables in SQLite', () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      const rows = ctx.sqlite
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
      const tableNames = rows.map((r) => r.name)

      expect(tableNames).toEqual([
        'ai_runs',
        'captures',
        'dictionary',
        'settings',
        'subtasks',
        'sync_queue',
        'tags',
        'task_reminders',
        'task_tags',
        'tasks',
        'workspaces'
      ])
    } finally {
      ctx.close()
    }
  })

  it('validates IPC payloads strictly via Zod and blocks unsafe external URL protocols', () => {
    expect(WindowControlPayloadSchema.safeParse({ action: 'minimize' }).success).toBe(true)
    expect(WindowControlPayloadSchema.safeParse({ action: 'eval-arbitrary' }).success).toBe(false)

    expect(
      OpenExternalUrlPayloadSchema.safeParse({ url: 'https://docs.google.com/document/d/123' })
        .success
    ).toBe(true)
    expect(OpenExternalUrlPayloadSchema.safeParse({ url: 'http://localhost:3000' }).success).toBe(
      true
    )

    // Unsafe protocols MUST be rejected
    expect(OpenExternalUrlPayloadSchema.safeParse({ url: 'file:///C:/Windows/System32' }).success).toBe(
      false
    )
    expect(OpenExternalUrlPayloadSchema.safeParse({ url: 'javascript:alert(1)' }).success).toBe(
      false
    )
    expect(OpenExternalUrlPayloadSchema.safeParse({ url: 'ms-settings:display' }).success).toBe(
      false
    )
  })

  it('formats Vietnamese floating dates and times accurately without UTC day-shift bugs', () => {
    expect(formatVietnameseDeadline('2026-12-11', '14:00', 2026)).toBe('Thứ 6, 11/12 • 14:00')
    expect(formatVietnameseDeadline('2026-12-11', null, 2026)).toBe('Thứ 6, 11/12 (cả ngày)')
    expect(formatVietnameseDeadline('2027-01-05', null, 2026)).toBe('Thứ 3, 05/01/2027 (cả ngày)')
    expect(formatVietnameseDeadline(null, null, 2026)).toBeNull()
  })
})
