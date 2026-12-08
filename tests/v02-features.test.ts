import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SETTING_KEYS } from '@shared/constants'
import { detectDictionaryReplacementCandidate } from '@shared/dictionary-diff'
import { getOrGenerateDailyBriefing } from '@main/ai/daily-briefing'
import { GeminiTaskParser } from '@main/ai/gemini-parser'
import { VietnameseRuleTaskParser } from '@main/ai/vietnamese-rule-parser'
import {
  applyJsonImportMerge,
  evaluateBackupOverdueWarning,
  previewJsonImportFile,
  pruneBackupsGfs,
  restoreDatabaseFromSnapshot,
  runSqliteBackup,
  writeSafeJsonExportToFile
} from '@main/backup/backup-service'
import {
  fetchTodayGoogleCalendarEvents,
  getCalendarStatus,
  processCalendarSyncQueue,
  reconcileTaskCalendarSync
} from '@main/calendar/calendar-sync'
import {
  generatePkcePair,
  parseGoogleDesktopCredentialsJson,
  runLoopbackGoogleOAuth
} from '@main/calendar/google-oauth'
import { submitQuickCapture } from '@main/capture/capture-service'
import { createDatabaseConnection, type DatabaseContext } from '@main/db/connection'
import { listAiRunsForCapture } from '@main/db/repositories/ai-run-repo'
import {
  getDictionaryEntriesForAiPrompt,
  listDictionaryEntries,
  upsertDictionaryEntry
} from '@main/db/repositories/dictionary-repo'
import { setSetting } from '@main/db/repositories/settings-repo'
import {
  createTask,
  getTaskById,
  softDeleteTask,
  updateTask
} from '@main/db/repositories/task-repo'
import { createWorkspace } from '@main/db/repositories/workspace-repo'
import {
  completeTaskFromReminder,
  findDueReminders,
  ReminderScheduler,
  snoozeTaskReminder
} from '@main/reminders/reminder-service'
import { DpapiSecretStore, type EncryptionBackend } from '@main/secrets/secret-store'

function createMockDpapiBackend(): EncryptionBackend {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`dpapi:${plain}`, 'utf-8'),
    decryptString: (buf) => {
      const str = buf.toString('utf-8')
      if (!str.startsWith('dpapi:')) throw new Error('Invalid mock DPAPI payload')
      return str.slice('dpapi:'.length)
    }
  }
}

describe('Taskmate v0.2 Features (FR-08b, FR-11, FR-12, FR-13, FR-14)', () => {
  let tempDir: string
  let dbPath: string
  let backupDir: string
  let secretStore: DpapiSecretStore
  let ctx: DatabaseContext

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'taskmate-v02-test-'))
    dbPath = join(tempDir, 'taskmate.db')
    backupDir = join(tempDir, 'backups')
    secretStore = new DpapiSecretStore(
      join(tempDir, 'secrets.enc.json'),
      createMockDpapiBackend()
    )
    ctx = createDatabaseConnection(dbPath, { backupDir })
  })

  afterEach(() => {
    try {
      ctx.close()
    } catch {
      // Ignore if already closed during restore test
    }
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('FR-14: detects abbreviation expansion, enforces no_ai privacy gate, and expands terms in capture', async () => {
    const candidate = detectDictionaryReplacementCandidate(
      'Gửi báo giá cho anh M trước chiều mai',
      'Gửi báo giá cho anh Minh khách ABC trước chiều mai'
    )
    expect(candidate).toEqual({
      term: 'anh M',
      meaning: 'anh Minh khách ABC'
    })

    const privateWs = createWorkspace(ctx, {
      name: 'Mật',
      color: '#EF4444',
      icon: 'shield',
      context: '',
      noAi: true
    })

    upsertDictionaryEntry(ctx, {
      term: 'anh M',
      meaning: 'anh Minh khách ABC',
      workspaceId: null
    })
    upsertDictionaryEntry(ctx, {
      term: 'DA-X',
      meaning: 'Dự án Tuyệt Mật X',
      workspaceId: privateWs.id
    })

    expect(listDictionaryEntries(ctx)).toHaveLength(2)

    // Eligible prompt entries MUST exclude `no_ai = 1` workspace dictionary items
    const defaultWsId = ctx.sqlite
      .prepare<[], { id: string }>('SELECT id FROM workspaces WHERE is_default = 1')
      .get()!.id
    const promptSafeEntries = getDictionaryEntriesForAiPrompt(ctx, new Set([defaultWsId]))
    expect(promptSafeEntries).toHaveLength(1)
    expect(promptSafeEntries[0]?.term).toBe('anh M')

    const parser = new VietnameseRuleTaskParser()
    const captured = await submitQuickCapture(
      ctx,
      { rawText: 'Gửi hợp đồng cho anh M chiều mai', selectedWorkspaceId: null },
      { taskParser: parser }
    )
    expect(captured.mode).toBe('ai_parsed')
    expect(captured.createdTasks[0]?.title).toContain('anh Minh khách ABC')
  })

  it('FR-08b: prunes snapshots with GFS (7 daily / 4 weekly / 3 monthly) and warns after >3 days', async () => {
    mkdirSync(backupDir, { recursive: true })
    // Simulate 75 daily snapshots across ~2.5 months
    for (let i = 0; i < 75; i++) {
      const d = new Date(Date.UTC(2026, 8, 1 + i, 9, 0, 0))
      const yyyy = d.getUTCFullYear()
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
      const dd = String(d.getUTCDate()).padStart(2, '0')
      writeFileSync(join(backupDir, `taskmate-${yyyy}${mm}${dd}-090000.db`), 'dummy')
    }

    const pruned = pruneBackupsGfs(backupDir, { daily: 7, weekly: 4, monthly: 3 })
    expect(pruned.length).toBeGreaterThan(55)

    // Remaining files bounded by 7 + 4 + 3 = 14 max
    const remainingCount = 75 - pruned.length
    expect(remainingCount).toBeGreaterThanOrEqual(9)
    expect(remainingCount).toBeLessThanOrEqual(14)

    // Overdue backup warning (> 3 days)
    setSetting(ctx, SETTING_KEYS.LAST_BACKUP_AT, '2026-12-01T08:00:00.000Z')
    const overdueCheck = evaluateBackupOverdueWarning(
      ctx,
      new Date('2026-12-06T08:00:00.000Z')
    )
    expect(overdueCheck.overdueWarning).toBe(true)
    expect(overdueCheck.daysSinceBackup).toBe(5)

    await runSqliteBackup(ctx, {
      backupDir,
      now: new Date('2026-12-06T09:00:00.000Z')
    })
    const freshCheck = evaluateBackupOverdueWarning(ctx, new Date('2026-12-06T10:00:00.000Z'))
    expect(freshCheck.overdueWarning).toBe(false)
  })

  it('FR-08b: restores DB snapshot with automatic pre-restore backup and merges JSON imports', async () => {
    const originalTask = createTask(ctx, {
      title: 'Task trước khi sao lưu',
      dueDate: '2026-12-10'
    })

    const snap = await runSqliteBackup(ctx, {
      backupDir,
      now: new Date('2026-12-08T08:00:00.000Z')
    })

    // Export JSON before modifying local state
    const jsonExportPath = join(tempDir, 'exported.json')
    writeSafeJsonExportToFile(ctx, jsonExportPath, '0.2.0')

    // Mutate local DB after snapshot
    updateTask(ctx, { id: originalTask.id, title: 'Task đã bị sửa trên máy' })
    createTask(ctx, { title: 'Task phát sinh sau snapshot' })

    // Test JSON Import Merge preview & conflict strategies
    const preview = previewJsonImportFile(ctx, jsonExportPath)
    expect(preview.conflictingTasksCount).toBe(1)

    // keep_local preserves current local title
    applyJsonImportMerge(ctx, jsonExportPath, 'keep_local')
    expect(getTaskById(ctx, originalTask.id)?.title).toBe('Task đã bị sửa trên máy')

    // overwrite restores title from JSON file without deleting newer tasks
    const overwriteRes = applyJsonImportMerge(ctx, jsonExportPath, 'overwrite')
    expect(overwriteRes.updatedTasks).toBe(1)
    expect(getTaskById(ctx, originalTask.id)?.title).toBe('Task trước khi sao lưu')

    // Test full SQLite snapshot restore (creates pre-restore backup & closes/replaces DB)
    let restartTriggered = false
    const restoreRes = await restoreDatabaseFromSnapshot(ctx, snap.filePath, {
      backupDir,
      now: new Date('2026-12-08T10:30:00.000Z'),
      onRestart: () => {
        restartTriggered = true
      }
    })
    expect(restartTriggered).toBe(true)
    expect(existsSync(restoreRes.preRestoreBackupPath)).toBe(true)

    // Reopen restored DB and verify exact snapshot state
    ctx = createDatabaseConnection(dbPath, { backupDir })
    const countRow = ctx.sqlite
      .prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM tasks')
      .get()
    expect(countRow?.total).toBe(1)
    expect(getTaskById(ctx, originalTask.id)?.title).toBe('Task trước khi sao lưu')
  })

  it('FR-12: fires timed (-15m) & all-day (08:00) reminders, supports snooze/complete & sleep resume', () => {
    setSetting(ctx, SETTING_KEYS.TIMEZONE, 'Asia/Ho_Chi_Minh')
    setSetting(ctx, SETTING_KEYS.REMINDER_LEAD_MINUTES, '15')
    setSetting(ctx, SETTING_KEYS.REMINDER_ALL_DAY_TIME, '08:00')

    const timedTask = createTask(ctx, {
      title: 'Họp demo khách hàng',
      dueDate: '2026-12-08',
      dueTime: '10:00'
    })
    const allDayTask = createTask(ctx, {
      title: 'Đóng tiền điện tháng 12',
      dueDate: '2026-12-08',
      dueTime: null
    })

    // 07:50 ICT (00:50 UTC) -> neither task is due yet
    expect(findDueReminders(ctx, new Date('2026-12-08T00:50:00.000Z'))).toHaveLength(0)

    // 08:05 ICT (01:05 UTC) -> all-day task is due!
    const atMorning = findDueReminders(ctx, new Date('2026-12-08T01:05:00.000Z'))
    expect(atMorning.map((r) => r.taskId)).toEqual([allDayTask.id])

    // Complete all-day task from reminder popup
    completeTaskFromReminder(ctx, allDayTask.id, new Date('2026-12-08T01:06:00.000Z'))
    expect(getTaskById(ctx, allDayTask.id)?.status).toBe('done')

    // 09:46 ICT (02:46 UTC) -> timed task (10:00 - 15m = 09:45) is due!
    const presented: string[] = []
    let clearedCount = 0
    const scheduler = new ReminderScheduler({
      dbCtx: ctx,
      onPresentReminder: (r) => presented.push(r.taskId),
      onClearReminder: () => {
        clearedCount += 1
      }
    })
    const dueNow = scheduler.recalculateAndCheckNow(new Date('2026-12-08T02:46:00.000Z'))
    expect(dueNow?.taskId).toBe(timedTask.id)
    expect(presented).toEqual([timedTask.id])

    // Snooze +10m + recalculateAndCheckNow MUST invoke onClearReminder() to close popup!
    snoozeTaskReminder(ctx, timedTask.id, '10m', new Date('2026-12-08T02:46:00.000Z'))
    expect(scheduler.recalculateAndCheckNow(new Date('2026-12-08T02:46:05.000Z'))).toBeNull()
    expect(clearedCount).toBe(1)
    expect(findDueReminders(ctx, new Date('2026-12-08T02:51:00.000Z'))).toHaveLength(0)

    const afterSnooze = findDueReminders(ctx, new Date('2026-12-08T02:57:00.000Z'))
    expect(afterSnooze).toHaveLength(1)
    expect(afterSnooze[0]?.isSnoozed).toBe(true)
  })

  it('FR-13: generates Daily Briefing <= 120 words with offline fallback and no_ai privacy gate', async () => {
    setSetting(ctx, SETTING_KEYS.TIMEZONE, 'Asia/Ho_Chi_Minh')
    const privateWs = createWorkspace(ctx, {
      name: 'Kế toán riêng tư',
      color: '#10B981',
      icon: 'shield',
      context: '',
      noAi: true
    })

    createTask(ctx, {
      title: 'Gửi slide chiến lược Q1',
      dueDate: '2026-12-08',
      dueTime: '09:30',
      priority: 'high'
    })
    createTask(ctx, {
      title: 'Bảng lương mật ban giám đốc',
      workspaceId: privateWs.id,
      dueDate: '2026-12-08',
      priority: 'high'
    })

    // 1. Offline fallback (no API key)
    const offlineBriefing = await getOrGenerateDailyBriefing(ctx, {
      now: new Date('2026-12-08T01:00:00.000Z'),
      forceRefresh: true,
      apiKey: null
    })
    expect(offlineBriefing.source).toBe('offline_fallback')
    expect(offlineBriefing.wordCount).toBeLessThanOrEqual(120)
    expect(offlineBriefing.stats.todayCount).toBe(2)

    // 2. AI briefing: verify no_ai task title NEVER appears in prompt & word count <= 120
    let capturedPrompt = ''
    const longMockResponse = Array.from({ length: 165 }, (_, idx) => `từ_${idx}`).join(' ')

    const aiBriefing = await getOrGenerateDailyBriefing(ctx, {
      now: new Date('2026-12-08T01:10:00.000Z'),
      forceRefresh: true,
      apiKey: 'mock-gemini-key',
      fetchCalendarEvents: async () => [{ title: 'Daily Standup Team', startTime: '08:30' }],
      aiSummarizer: async ({ prompt }) => {
        capturedPrompt = prompt
        return longMockResponse
      }
    })

    expect(capturedPrompt).toContain('Gửi slide chiến lược Q1')
    expect(capturedPrompt).toContain('Daily Standup Team')
    expect(capturedPrompt).not.toContain('Bảng lương mật ban giám đốc')
    expect(aiBriefing.source).toBe('ai')
    expect(aiBriefing.wordCount).toBeLessThanOrEqual(120)
  })

  it('FR-11: completes Loopback OAuth PKCE into DPAPI and processes one-way Calendar sync_queue with offline retry', async () => {
    const parsedCreds = parseGoogleDesktopCredentialsJson(
      JSON.stringify({
        installed: {
          client_id: '12345-abc.apps.googleusercontent.com',
          client_secret: 'GOCSPX-secret123'
        }
      })
    )
    expect(parsedCreds).toEqual({
      clientId: '12345-abc.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-secret123'
    })
    expect(() =>
      parseGoogleDesktopCredentialsJson(JSON.stringify({ web: { client_id: 'wrong-type' } }))
    ).toThrow(/Desktop app/)

    const pkce = generatePkcePair()
    const expectedChallenge = createHash('sha256')
      .update(pkce.codeVerifier, 'ascii')
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '')
    expect(pkce.codeChallenge).toBe(expectedChallenge)

    setSetting(ctx, SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID, 'test-desktop-client-id')

    // Simulate full loopback redirect callback + token exchange
    const tokens = await runLoopbackGoogleOAuth({
      clientId: 'test-desktop-client-id',
      secretStore,
      openExternalUrl: async (authUrlStr, simulateCallback) => {
        const authUrl = new URL(authUrlStr)
        expect(authUrl.searchParams.get('redirect_uri')).toMatch(
          /^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/
        )
        expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
        const state = authUrl.searchParams.get('state')!
        await simulateCallback?.(`/oauth2callback?code=mock_auth_code&state=${encodeURIComponent(state)}`)
      },
      fetchFn: async (input) => {
        const url = String(input)
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.mock_access_token',
              refresh_token: '1//mock_refresh_token',
              expires_in: 3600
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        throw new Error(`Unexpected URL: ${url}`)
      }
    })

    expect(tokens.accessToken).toBe('ya29.mock_access_token')
    expect(getCalendarStatus(ctx, secretStore).connected).toBe(true)

    // Verify OAuth tokens NEVER leak into JSON exports
    const exportPath = join(tempDir, 'safe-export.json')
    const exported = writeSafeJsonExportToFile(ctx, exportPath, '0.2.0')
    expect(JSON.stringify(exported)).not.toContain('ya29.mock_access_token')
    expect(JSON.stringify(exported)).not.toContain('1//mock_refresh_token')

    // Create synced timed task -> enqueue upsert
    const syncedTask = createTask(ctx, {
      title: 'Demo kiến trúc v0.2',
      dueDate: '2026-12-09',
      dueTime: '14:00',
      durationMinutes: 45,
      syncToCalendar: true
    })
    reconcileTaskCalendarSync(ctx, syncedTask.id)
    expect(getCalendarStatus(ctx, secretStore).pendingQueueCount).toBe(1)

    // 1st attempt offline -> stays in sync_queue with attempts = 1 & next_retry_at
    const offlineRun = await processCalendarSyncQueue(ctx, {
      secretStore,
      now: new Date('2026-12-08T03:00:00.000Z'),
      fetchFn: async () => {
        throw new Error('fetch failed: ECONNREFUSED')
      }
    })
    expect(offlineRun.failed).toBe(1)
    expect(getCalendarStatus(ctx, secretStore).pendingQueueCount).toBe(1)
    expect(getCalendarStatus(ctx, secretStore).lastSyncError).toContain('ECONNREFUSED')

    // 2nd attempt online -> POST creates Google Calendar event and stores google_event_id
    const methodsCalled: string[] = []
    const onlineRun = await processCalendarSyncQueue(ctx, {
      secretStore,
      ignoreRetrySchedule: true,
      fetchFn: async (_url, init) => {
        methodsCalled.push(init?.method ?? 'GET')
        return new Response(JSON.stringify({ id: 'gcal_evt_12345' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })
    expect(onlineRun.succeeded).toBe(1)
    expect(methodsCalled).toEqual(['POST'])
    expect(getTaskById(ctx, syncedTask.id)?.googleEventId).toBe('gcal_evt_12345')
    expect(getCalendarStatus(ctx, secretStore).pendingQueueCount).toBe(0)

    // Soft-delete synced task -> enqueues DELETE and removes remote event
    softDeleteTask(ctx, syncedTask.id)
    reconcileTaskCalendarSync(ctx, syncedTask.id)
    const deleteRun = await processCalendarSyncQueue(ctx, {
      secretStore,
      ignoreRetrySchedule: true,
      fetchFn: async (_url, init) => {
        methodsCalled.push(init?.method ?? 'GET')
        return new Response(null, { status: 204 })
      }
    })
    expect(deleteRun.succeeded).toBe(1)
    expect(methodsCalled).toEqual(['POST', 'DELETE'])

    // Verify optional read of today's events for Daily Briefing
    const todayEvents = await fetchTodayGoogleCalendarEvents({
      ctx,
      secretStore,
      todayDate: '2026-12-08',
      timeZone: 'Asia/Ho_Chi_Minh',
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                summary: 'Review Sprint v0.2',
                status: 'confirmed',
                start: { dateTime: '2026-12-08T07:30:00.000Z' } // 14:30 ICT
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    })
    expect(todayEvents).toEqual([{ title: 'Review Sprint v0.2', startTime: '14:30' }])
  })

  it('automatically rotates Gemini models on 503 High Demand / 429 overload and cools down overloaded models', async () => {
    const modelsTried: string[] = []
    const parser = new GeminiTaskParser({
      dbCtx: ctx,
      getApiKey: () => 'mock-api-key',
      getModel: () => 'gemini-3.5-flash-lite',
      baseBackoffMs: 5,
      sleepFn: async () => {},
      transportFn: async ({ model }) => {
        modelsTried.push(model)
        if (model === 'gemini-3.5-flash-lite') {
          const err = new Error(
            'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'
          ) as Error & { status?: number }
          err.status = 503
          throw err
        }
        if (model === 'gemini-3.5-flash') {
          const err = new Error('RESOURCE_EXHAUSTED: quota / rate limit') as Error & {
            status?: number
          }
          err.status = 429
          throw err
        }
        return JSON.stringify({
          tasks: [
            {
              title: 'Gửi báo cáo tuần',
              description: '',
              due_date: '2026-12-09',
              due_time: '09:00',
              duration_minutes: null,
              priority: 'medium',
              workspace_id: null,
              tags: [],
              subtasks: [],
              is_event: false,
              confidence: 0.95,
              review_reason: null
            }
          ],
          questions: []
        })
      }
    })

    // 1st capture: lite (503 high demand) -> 3.5-flash (429) -> 3.8-flash (200 OK!)
    const firstRes = await submitQuickCapture(
      ctx,
      { rawText: 'sáng mai gửi báo cáo tuần', selectedWorkspaceId: null },
      { taskParser: parser }
    )
    expect(firstRes.mode).toBe('ai_parsed')
    expect(firstRes.createdTasks[0]?.title).toBe('Gửi báo cáo tuần')
    expect(modelsTried).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-3.8-flash'
    ])

    const runs = listAiRunsForCapture(ctx, firstRes.capture.id)
    expect(runs).toHaveLength(3)

    // 2nd capture within 45s cooldown: skips overloaded models and hits healthy 3.8-flash immediately!
    modelsTried.length = 0
    const secondRes = await submitQuickCapture(
      ctx,
      { rawText: 'sáng mai gửi báo cáo tuần 2', selectedWorkspaceId: null },
      { taskParser: parser }
    )
    expect(secondRes.mode).toBe('ai_parsed')
    expect(modelsTried).toEqual(['gemini-3.8-flash'])
  })
})
