import { randomUUID } from 'node:crypto'
import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import { addDaysToFloatingDate } from '@shared/date-format'
import type { CalendarStatusDTO, CalendarSyncRunResultDTO } from '@shared/ipc-schemas'
import type { BriefingCalendarEvent } from '@main/ai/daily-briefing'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting } from '@main/db/repositories/settings-repo'
import { localDateTimeToEpochMs } from '@main/reminders/reminder-service'
import type { DpapiSecretStore } from '@main/secrets/secret-store'
import { getValidGoogleAccessToken, readStoredGoogleTokens } from './google-oauth'

declare const __BUILTIN_GOOGLE_CLIENT_ID__: string | undefined
declare const __BUILTIN_GOOGLE_CLIENT_SECRET__: string | undefined

const CALENDAR_EVENTS_BASE_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

export function getBuiltinGoogleOAuthClient(): {
  clientId: string
  clientSecret: string | null
} {
  const buildId =
    typeof __BUILTIN_GOOGLE_CLIENT_ID__ === 'string' ? __BUILTIN_GOOGLE_CLIENT_ID__.trim() : ''
  const buildSecret =
    typeof __BUILTIN_GOOGLE_CLIENT_SECRET__ === 'string'
      ? __BUILTIN_GOOGLE_CLIENT_SECRET__.trim()
      : ''

  const envId = process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim() ?? ''
  const envSecret = process.env['GOOGLE_OAUTH_CLIENT_SECRET']?.trim() ?? ''

  const clientId = buildId || envId
  const clientSecret = buildSecret || envSecret || null
  return { clientId, clientSecret }
}

export function resolveEffectiveGoogleOAuthClient(
  ctx: DatabaseContext,
  secretStore: DpapiSecretStore
): {
  clientId: string
  clientSecret: string | null
  usingCustomClient: boolean
  hasBuiltinOAuthClient: boolean
} {
  const customId = getSetting(ctx, SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID)?.trim() ?? ''
  const customSecret = secretStore.getSecret('google_oauth_client_secret')?.trim() || null
  const builtin = getBuiltinGoogleOAuthClient()
  const hasBuiltinOAuthClient = Boolean(builtin.clientId)

  if (customId) {
    return {
      clientId: customId,
      clientSecret: customSecret,
      usingCustomClient: true,
      hasBuiltinOAuthClient
    }
  }

  return {
    clientId: builtin.clientId,
    clientSecret: builtin.clientSecret,
    usingCustomClient: false,
    hasBuiltinOAuthClient
  }
}

interface SyncQueueRow {
  id: string
  task_id: string
  op: 'upsert' | 'delete'
  attempts: number
  next_retry_at: string | null
  last_error: string | null
  created_at: string
}

interface RawCalendarTaskRow {
  id: string
  title: string
  description: string
  due_date: string | null
  due_time: string | null
  duration_minutes: number | null
  status: string
  google_event_id: string | null
  sync_to_calendar: number
  deleted_at: string | null
}

export function getCalendarStatus(
  ctx: DatabaseContext,
  secretStore: DpapiSecretStore
): CalendarStatusDTO {
  const resolved = resolveEffectiveGoogleOAuthClient(ctx, secretStore)
  const tokens = readStoredGoogleTokens(secretStore)
  const connected = Boolean(tokens && tokens.accessToken)
  const calendarSyncEnabled =
    (getSetting(ctx, SETTING_KEYS.CALENDAR_SYNC_ENABLED) ?? 'true') !== 'false'
  const calendarReadForBriefing =
    (getSetting(ctx, SETTING_KEYS.CALENDAR_READ_FOR_BRIEFING) ?? 'true') !== 'false'

  const countRow = ctx.sqlite
    .prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM sync_queue')
    .get()
  const errRow = ctx.sqlite
    .prepare<[], { last_error: string | null }>(
      'SELECT last_error FROM sync_queue WHERE last_error IS NOT NULL ORDER BY created_at DESC LIMIT 1'
    )
    .get()

  return {
    clientId: resolved.usingCustomClient ? resolved.clientId : '',
    hasClientSecret: Boolean(resolved.clientSecret),
    hasBuiltinOAuthClient: resolved.hasBuiltinOAuthClient,
    usingCustomClient: resolved.usingCustomClient,
    connected,
    calendarSyncEnabled,
    calendarReadForBriefing,
    pendingQueueCount: countRow?.total ?? 0,
    lastSyncError: errRow?.last_error ?? null
  }
}

/**
 * Inspects a task after create/update/toggle/soft-delete/restore and enqueues
 * a deduplicated `upsert` or `delete` job in `sync_queue` when needed.
 */
export function reconcileTaskCalendarSync(
  ctx: DatabaseContext,
  taskId: string,
  now: Date = new Date()
): void {
  const row = ctx.sqlite
    .prepare<[string], RawCalendarTaskRow>(
      `SELECT id, title, description, due_date, due_time, duration_minutes, status,
              google_event_id, sync_to_calendar, deleted_at
       FROM tasks
       WHERE id = ?`
    )
    .get(taskId)

  const existingQueue = ctx.sqlite
    .prepare<[string], SyncQueueRow>(
      'SELECT * FROM sync_queue WHERE task_id = ? LIMIT 1'
    )
    .get(taskId)

  if (!row) {
    if (existingQueue) {
      ctx.sqlite.prepare('DELETE FROM sync_queue WHERE id = ?').run(existingQueue.id)
    }
    return
  }

  const shouldUpsert =
    row.deleted_at === null &&
    row.sync_to_calendar === 1 &&
    Boolean(row.due_date && row.due_time)

  const nowIso = now.toISOString()

  if (shouldUpsert) {
    if (existingQueue) {
      ctx.sqlite
        .prepare(
          `UPDATE sync_queue
           SET op = 'upsert', attempts = 0, next_retry_at = NULL, last_error = NULL
           WHERE id = ?`
        )
        .run(existingQueue.id)
    } else {
      ctx.sqlite
        .prepare(
          `INSERT INTO sync_queue (id, task_id, op, attempts, next_retry_at, last_error, created_at)
           VALUES (?, ?, 'upsert', 0, NULL, NULL, ?)`
        )
        .run(randomUUID(), row.id, nowIso)
    }
    return
  }

  if (row.google_event_id) {
    if (existingQueue) {
      ctx.sqlite
        .prepare(
          `UPDATE sync_queue
           SET op = 'delete', attempts = 0, next_retry_at = NULL, last_error = NULL
           WHERE id = ?`
        )
        .run(existingQueue.id)
    } else {
      ctx.sqlite
        .prepare(
          `INSERT INTO sync_queue (id, task_id, op, attempts, next_retry_at, last_error, created_at)
           VALUES (?, ?, 'delete', 0, NULL, NULL, ?)`
        )
        .run(randomUUID(), row.id, nowIso)
    }
    return
  }

  // Task neither wants sync nor has an existing remote event: clean up any pending upsert
  if (existingQueue) {
    ctx.sqlite.prepare('DELETE FROM sync_queue WHERE id = ?').run(existingQueue.id)
  }
}

export interface ProcessSyncQueueOptions {
  secretStore: DpapiSecretStore
  fetchFn?: typeof fetch
  now?: Date
  ignoreRetrySchedule?: boolean
}

export async function processCalendarSyncQueue(
  ctx: DatabaseContext,
  options: ProcessSyncQueueOptions
): Promise<CalendarSyncRunResultDTO> {
  const syncEnabled =
    (getSetting(ctx, SETTING_KEYS.CALENDAR_SYNC_ENABLED) ?? 'true') !== 'false'
  if (!syncEnabled) {
    return { processed: 0, succeeded: 0, failed: 0 }
  }

  const resolvedClient = resolveEffectiveGoogleOAuthClient(ctx, options.secretStore)
  const fetchImpl = options.fetchFn ?? fetch
  const now = options.now ?? new Date()
  const nowIso = now.toISOString()

  let accessToken: string | null = null
  try {
    accessToken = await getValidGoogleAccessToken({
      secretStore: options.secretStore,
      clientId: resolvedClient.clientId,
      clientSecret: resolvedClient.clientSecret,
      fetchFn: fetchImpl,
      nowMs: now.getTime()
    })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    ctx.sqlite.prepare('UPDATE sync_queue SET last_error = ?').run(errMsg)
    return { processed: 0, succeeded: 0, failed: 0 }
  }

  if (!accessToken) {
    return { processed: 0, succeeded: 0, failed: 0 }
  }

  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const queueRows = options.ignoreRetrySchedule
    ? ctx.sqlite
        .prepare<[], SyncQueueRow>('SELECT * FROM sync_queue ORDER BY created_at ASC')
        .all()
    : ctx.sqlite
        .prepare<[string], SyncQueueRow>(
          `SELECT * FROM sync_queue
           WHERE next_retry_at IS NULL OR next_retry_at <= ?
           ORDER BY created_at ASC`
        )
        .all(nowIso)

  let processed = 0
  let succeeded = 0
  let failed = 0

  for (const job of queueRows) {
    processed += 1
    try {
      if (job.op === 'upsert') {
        const task = ctx.sqlite
          .prepare<[string], RawCalendarTaskRow>('SELECT * FROM tasks WHERE id = ?')
          .get(job.task_id)

        if (
          !task ||
          task.deleted_at !== null ||
          task.sync_to_calendar !== 1 ||
          !task.due_date ||
          !task.due_time
        ) {
          ctx.sqlite.prepare('DELETE FROM sync_queue WHERE id = ?').run(job.id)
          succeeded += 1
          continue
        }

        const startMs = localDateTimeToEpochMs(task.due_date, task.due_time, timeZone)
        const durationMin =
          task.duration_minutes && task.duration_minutes > 0 ? task.duration_minutes : 60
        const endMs = startMs + durationMin * 60_000

        const eventBody = {
          summary: task.status === 'done' ? `✓ ${task.title}` : task.title,
          description: task.description || '',
          start: {
            dateTime: new Date(startMs).toISOString(),
            timeZone
          },
          end: {
            dateTime: new Date(endMs).toISOString(),
            timeZone
          }
        }

        let remoteEventId: string | null = null

        if (task.google_event_id) {
          const patchResp = await fetchImpl(
            `${CALENDAR_EVENTS_BASE_URL}/${encodeURIComponent(task.google_event_id)}`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(eventBody)
            }
          )

          if (patchResp.ok) {
            const patched = (await patchResp.json()) as { id: string }
            remoteEventId = patched.id || task.google_event_id
          } else if (patchResp.status !== 404 && patchResp.status !== 410) {
            const errText = await patchResp.text()
            throw new Error(`Calendar PATCH HTTP ${patchResp.status}: ${errText}`)
          }
        }

        if (!remoteEventId) {
          const postResp = await fetchImpl(CALENDAR_EVENTS_BASE_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(eventBody)
          })

          if (!postResp.ok) {
            const errText = await postResp.text()
            throw new Error(`Calendar POST HTTP ${postResp.status}: ${errText}`)
          }

          const created = (await postResp.json()) as { id: string }
          remoteEventId = created.id
        }

        ctx.sqlite
          .prepare('UPDATE tasks SET google_event_id = ? WHERE id = ?')
          .run(remoteEventId, task.id)
        ctx.sqlite.prepare('DELETE FROM sync_queue WHERE id = ?').run(job.id)
        succeeded += 1
      } else {
        // op === 'delete'
        const task = ctx.sqlite
          .prepare<[string], { google_event_id: string | null }>(
            'SELECT google_event_id FROM tasks WHERE id = ?'
          )
          .get(job.task_id)
        const googleEventId = task?.google_event_id ?? null

        if (googleEventId) {
          const delResp = await fetchImpl(
            `${CALENDAR_EVENTS_BASE_URL}/${encodeURIComponent(googleEventId)}`,
            {
              method: 'DELETE',
              headers: {
                Authorization: `Bearer ${accessToken}`
              }
            }
          )

          if (
            !delResp.ok &&
            delResp.status !== 404 &&
            delResp.status !== 410 &&
            delResp.status !== 204
          ) {
            const errText = await delResp.text()
            throw new Error(`Calendar DELETE HTTP ${delResp.status}: ${errText}`)
          }
        }

        ctx.sqlite
          .prepare('UPDATE tasks SET google_event_id = NULL WHERE id = ?')
          .run(job.task_id)
        ctx.sqlite.prepare('DELETE FROM sync_queue WHERE id = ?').run(job.id)
        succeeded += 1
      }
    } catch (err) {
      failed += 1
      const nextAttempts = job.attempts + 1
      const backoffMs = Math.min(30 * 60_000, 15_000 * Math.pow(2, nextAttempts - 1))
      const nextRetryIso = new Date(now.getTime() + backoffMs).toISOString()
      const errMsg = err instanceof Error ? err.message : String(err)

      ctx.sqlite
        .prepare(
          `UPDATE sync_queue
           SET attempts = ?, next_retry_at = ?, last_error = ?
           WHERE id = ?`
        )
        .run(nextAttempts, nextRetryIso, errMsg.slice(0, 500), job.id)
    }
  }

  return { processed, succeeded, failed }
}

/**
 * Optional read-only fetch of today's primary Google Calendar events for FR-13 Daily Briefing.
 */
export async function fetchTodayGoogleCalendarEvents(params: {
  ctx: DatabaseContext
  secretStore: DpapiSecretStore
  todayDate: string
  timeZone?: string
  fetchFn?: typeof fetch
}): Promise<BriefingCalendarEvent[]> {
  const timeZone = params.timeZone ?? DEFAULT_TIMEZONE
  const resolvedClient = resolveEffectiveGoogleOAuthClient(params.ctx, params.secretStore)
  const fetchImpl = params.fetchFn ?? fetch

  const accessToken = await getValidGoogleAccessToken({
    secretStore: params.secretStore,
    clientId: resolvedClient.clientId,
    clientSecret: resolvedClient.clientSecret,
    fetchFn: fetchImpl
  })
  if (!accessToken) return []

  const startMs = localDateTimeToEpochMs(params.todayDate, '00:00', timeZone)
  const tomorrowDate = addDaysToFloatingDate(params.todayDate, 1)
  const endMs = localDateTimeToEpochMs(tomorrowDate, '00:00', timeZone)

  const url = new URL(CALENDAR_EVENTS_BASE_URL)
  url.searchParams.set('timeMin', new Date(startMs).toISOString())
  url.searchParams.set('timeMax', new Date(endMs).toISOString())
  url.searchParams.set('singleEvents', 'true')
  url.searchParams.set('orderBy', 'startTime')
  url.searchParams.set('maxResults', '10')

  const resp = await fetchImpl(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  })

  if (!resp.ok) return []

  const json = (await resp.json()) as {
    items?: Array<{
      summary?: string
      status?: string
      start?: { dateTime?: string; date?: string }
    }>
  }

  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })

  const events: BriefingCalendarEvent[] = []
  for (const item of json.items ?? []) {
    if (item.status === 'cancelled') continue
    const title = item.summary?.trim()
    if (!title) continue

    let startTime: string | null = null
    if (item.start?.dateTime) {
      const dt = new Date(item.start.dateTime)
      if (!Number.isNaN(dt.getTime())) {
        startTime = timeFormatter.format(dt)
      }
    }
    events.push({ title, startTime })
  }

  return events
}

export class CalendarSyncWorker {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly ctx: DatabaseContext,
    private readonly secretStore: DpapiSecretStore,
    private readonly onSynced?: () => void
  ) {}

  public start(intervalMs: number = 45_000): void {
    this.stop()
    void this.triggerNow()
    this.timer = setInterval(() => {
      void this.triggerNow()
    }, intervalMs)
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  public async triggerNow(ignoreRetrySchedule = false): Promise<CalendarSyncRunResultDTO> {
    if (this.running) {
      return { processed: 0, succeeded: 0, failed: 0 }
    }
    this.running = true
    try {
      const res = await processCalendarSyncQueue(this.ctx, {
        secretStore: this.secretStore,
        ignoreRetrySchedule
      })
      if (res.succeeded > 0 || res.failed > 0) {
        this.onSynced?.()
      }
      return res
    } finally {
      this.running = false
    }
  }
}
