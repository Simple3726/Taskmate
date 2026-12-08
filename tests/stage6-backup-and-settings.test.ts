import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import {
  DailyBackupScheduler,
  isDailyBackupDue,
  runSqliteBackup,
  writeSafeJsonExportToFile
} from '@main/backup/backup-service'
import { createDatabaseConnection } from '@main/db/connection'
import { setSetting } from '@main/db/repositories/settings-repo'
import { createTask } from '@main/db/repositories/task-repo'
import { DpapiSecretStore } from '@main/secrets/secret-store'
import { getAppSettings, updateAppSettings } from '@main/settings/settings-service'

describe('Stage 6 — SQLite Backup API (7-Day Retention), Safe JSON Export & DPAPI Settings', () => {
  it('creates consistent SQLite WAL backups via Online Backup API and retains only the 7 newest backups', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-backup-'))
    const dbFile = join(tempDir, 'taskmate.db')
    const backupDir = join(tempDir, 'backups')
    const ctx = createDatabaseConnection(dbFile, { backupDir })

    try {
      createTask(ctx, {
        title: 'Task kiểm thử sao lưu SQLite WAL',
        description: 'Đảm bảo snapshot toàn vẹn 100%',
        dueDate: '2026-12-09',
        dueTime: '14:00',
        durationMinutes: 60,
        priority: 'high',
        status: 'todo',
        tags: ['backup'],
        subtasks: ['Kiểm tra đọc lại file .db'],
        needsReview: false,
        reviewReason: null,
        confidence: null,
        sourceCaptureId: null
      })

      // Run 9 sequential daily backups -> should prune the 2 oldest and retain exactly 7
      let latestFilePath = ''
      for (let day = 1; day <= 9; day++) {
        const fakeDate = new Date(2026, 11, day, 9, 0, 0)
        const res = await runSqliteBackup(ctx, {
          backupDir,
          retainCount: 7,
          now: fakeDate
        })
        latestFilePath = res.filePath
      }

      const remainingFiles = readdirSync(backupDir).sort()
      expect(remainingFiles).toHaveLength(7)
      expect(remainingFiles[0]).toBe('taskmate-20261203-090000.db')
      expect(remainingFiles[6]).toBe('taskmate-20261209-090000.db')

      // Open the latest backup snapshot independently and verify data integrity!
      const restoredSqlite = new Database(latestFilePath, { readonly: true })
      try {
        const taskRow = restoredSqlite
          .prepare<[], { title: string; due_date: string; due_time: string }>(
            'SELECT title, due_date, due_time FROM tasks'
          )
          .get()
        expect(taskRow?.title).toBe('Task kiểm thử sao lưu SQLite WAL')
        expect(taskRow?.due_date).toBe('2026-12-09')
        expect(taskRow?.due_time).toBe('14:00')
      } finally {
        restoredSqlite.close()
      }
    } finally {
      ctx.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('triggers daily backup on first launch and skips redundant runs on the same local day', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-sched-'))
    const dbFile = join(tempDir, 'taskmate.db')
    const backupDir = join(tempDir, 'backups')
    const ctx = createDatabaseConnection(dbFile, { backupDir })

    try {
      const day1Morning = new Date('2026-12-08T08:00:00+07:00')
      const day1Evening = new Date('2026-12-08T20:00:00+07:00')
      const day2Morning = new Date('2026-12-09T08:00:00+07:00')

      const scheduler = new DailyBackupScheduler(ctx, backupDir)

      expect(isDailyBackupDue(ctx, day1Morning)).toBe(true)
      const firstRun = await scheduler.checkAndRunIfDue(day1Morning)
      expect(firstRun).not.toBeNull()

      // Same day 12h later -> NOT due yet
      expect(isDailyBackupDue(ctx, day1Evening)).toBe(false)
      const secondRun = await scheduler.checkAndRunIfDue(day1Evening)
      expect(secondRun).toBeNull()

      // Next day -> due again!
      expect(isDailyBackupDue(ctx, day2Morning)).toBe(true)
      const thirdRun = await scheduler.checkAndRunIfDue(day2Morning)
      expect(thirdRun).not.toBeNull()
    } finally {
      ctx.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('exports full portable JSON data while STRICTLY excluding all API keys and OAuth tokens', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-export-'))
    const dbFile = join(tempDir, 'taskmate.db')
    const secretFile = join(tempDir, 'secrets.enc.json')
    const exportFile = join(tempDir, 'taskmate-export.json')
    const ctx = createDatabaseConnection(dbFile)

    try {
      const mockDpapi = {
        isEncryptionAvailable: () => true,
        encryptString: (plain: string) => Buffer.from(`enc:${plain}`, 'utf-8'),
        decryptString: (buf: Buffer) => buf.toString('utf-8').replace(/^enc:/, '')
      }
      const secretStore = new DpapiSecretStore(secretFile, mockDpapi)
      const fakeSecretKey = 'AQ.SuperSecretGeminiKey999999999'
      secretStore.setSecret('gemini_api_key', fakeSecretKey)

      // Defense-in-depth: even if a setting key looks like a token, JSON export must filter it out
      setSetting(ctx, 'legacy_oauth_token', 'SHOULD_NEVER_BE_EXPORTED')
      setSetting(ctx, 'gemini_model', 'gemini-3.5-flash-lite')

      createTask(ctx, {
        title: 'Xuất JSON kiểm tra bảo mật',
        description: '',
        dueDate: '2026-12-10',
        dueTime: null,
        durationMinutes: null,
        priority: 'medium',
        status: 'todo',
        tags: ['export'],
        subtasks: [],
        needsReview: false,
        reviewReason: null,
        confidence: null,
        sourceCaptureId: null
      })

      const exported = writeSafeJsonExportToFile(ctx, exportFile, '0.1.0')
      expect(existsSync(exportFile)).toBe(true)
      expect(exported.data.tasks).toHaveLength(1)
      expect(exported.data.workspaces).toHaveLength(1)

      const rawJson = readFileSync(exportFile, 'utf-8')
      expect(rawJson).not.toContain(fakeSecretKey)
      expect(rawJson).not.toContain('SHOULD_NEVER_BE_EXPORTED')
      expect(rawJson).toContain('gemini-3.5-flash-lite')
    } finally {
      ctx.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('reads and updates FR-10 settings and masks DPAPI API key hints cleanly', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-settings-'))
    const secretFile = join(tempDir, 'secrets.enc.json')
    const backupDir = join(tempDir, 'backups')
    const ctx = createDatabaseConnection(':memory:')

    try {
      const mockDpapi = {
        isEncryptionAvailable: () => true,
        encryptString: (plain: string) => Buffer.from(plain, 'utf-8'),
        decryptString: (buf: Buffer) => buf.toString('utf-8')
      }
      const secretStore = new DpapiSecretStore(secretFile, mockDpapi)
      secretStore.setSecret('gemini_api_key', 'AQ.Ab8RN6TestSecretKey9876')

      const shortcutSpy = vi.fn()
      const autoLaunchSpy = vi.fn()

      updateAppSettings(
        ctx,
        {
          geminiModel: 'gemini-3.5-flash',
          quickCaptureShortcut: 'Ctrl+Shift+Space',
          confidenceThreshold: 0.75,
          autoLaunchOnLogin: true,
          autoProcessInbox: false,
          timeConventions: {
            morning: '08:30',
            noon: '12:00',
            afternoon: '14:30',
            evening: '20:00',
            endOfDay: '18:00'
          }
        },
        {
          onShortcutChanged: shortcutSpy,
          onAutoLaunchChanged: autoLaunchSpy
        }
      )

      expect(shortcutSpy).toHaveBeenCalledTimes(1)
      expect(autoLaunchSpy).toHaveBeenCalledWith(true)

      const loaded = getAppSettings(ctx, secretStore, backupDir)
      expect(loaded.apiKeySource).toBe('dpapi')
      expect(loaded.apiKeyHint).toBe('AQ.Ab••••••9876')
      expect(loaded.apiKeyHint).not.toContain('TestSecretKey')
      expect(loaded.geminiModel).toBe('gemini-3.5-flash')
      expect(loaded.quickCaptureShortcut).toBe('Ctrl+Shift+Space')
      expect(loaded.confidenceThreshold).toBe(0.75)
      expect(loaded.autoLaunchOnLogin).toBe(true)
      expect(loaded.autoProcessInbox).toBe(false)
      expect(loaded.timeConventions.morning).toBe('08:30')
      expect(loaded.timeConventions.evening).toBe('20:00')
    } finally {
      ctx.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
