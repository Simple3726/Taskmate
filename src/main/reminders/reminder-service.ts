import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import { addDaysToFloatingDate, getTodayFloatingDate } from '@shared/date-format'
import type { DueReminderDTO, ReminderSnoozePreset, TaskPriority } from '@shared/ipc-schemas'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting } from '@main/db/repositories/settings-repo'
import { updateTask } from '@main/db/repositories/task-repo'

const MAX_LOOKBACK_WINDOW_MS = 24 * 60 * 60 * 1000 // Catch tasks missed during PC sleep up to 24h

interface CandidateReminderRow {
  id: string
  title: string
  workspace_name: string
  due_date: string
  due_time: string | null
  priority: TaskPriority
  snoozed_until: string | null
  fired_for_key: string | null
  dismissed: number | null
}

/**
 * Converts a floating local date (YYYY-MM-DD) and local 24h time (HH:mm)
 * in a target IANA timezone into an exact UTC epoch timestamp in milliseconds.
 */
export function localDateTimeToEpochMs(
  floatingDate: string,
  localTime: string,
  timeZone: string = DEFAULT_TIMEZONE
): number {
  const [yStr, mStr, dStr] = floatingDate.split('-')
  const [hStr, minStr] = localTime.split(':')
  const year = Number(yStr)
  const month = Number(mStr)
  const day = Number(dStr)
  const hour = Number(hStr)
  const minute = Number(minStr)

  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0)

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
    const parts = formatter.formatToParts(new Date(guessUtc))
    const partMap: Record<string, number> = {}
    for (const part of parts) {
      if (part.type !== 'literal') {
        partMap[part.type] = Number(part.value)
      }
    }

    const tzAsUtc = Date.UTC(
      partMap.year ?? year,
      (partMap.month ?? month) - 1,
      partMap.day ?? day,
      partMap.hour === 24 ? 0 : (partMap.hour ?? hour),
      partMap.minute ?? minute,
      partMap.second ?? 0,
      0
    )
    const offsetMs = tzAsUtc - guessUtc
    return guessUtc - offsetMs
  } catch {
    return guessUtc
  }
}

export function buildReminderScheduleKey(dueDate: string, dueTime: string | null): string {
  return `${dueDate}|${dueTime ?? 'allday'}`
}

export function getReminderConfig(ctx: DatabaseContext): {
  enabled: boolean
  leadMinutes: number
  allDayTime: string
  timeZone: string
} {
  const enabled = (getSetting(ctx, SETTING_KEYS.REMINDERS_ENABLED) ?? 'true') !== 'false'
  const rawLead = getSetting(ctx, SETTING_KEYS.REMINDER_LEAD_MINUTES)
  const parsedLead = rawLead !== null ? Number(rawLead) : 15
  const leadMinutes =
    Number.isInteger(parsedLead) && parsedLead >= 0 && parsedLead <= 240 ? parsedLead : 15
  const allDayTime = getSetting(ctx, SETTING_KEYS.REMINDER_ALL_DAY_TIME) ?? '08:00'
  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE

  return { enabled, leadMinutes, allDayTime, timeZone }
}

/**
 * Evaluates all active tasks with deadlines and returns ordered reminders due at `now`.
 */
export function findDueReminders(ctx: DatabaseContext, now: Date = new Date()): DueReminderDTO[] {
  const cfg = getReminderConfig(ctx)
  if (!cfg.enabled) return []

  const nowMs = now.getTime()
  const rows = ctx.sqlite
    .prepare<[], CandidateReminderRow>(
      `SELECT
         t.id,
         t.title,
         w.name AS workspace_name,
         t.due_date,
         t.due_time,
         t.priority,
         tr.snoozed_until,
         tr.fired_for_key,
         tr.dismissed
       FROM tasks t
       INNER JOIN workspaces w ON w.id = t.workspace_id
       LEFT JOIN task_reminders tr ON tr.task_id = t.id
       WHERE t.deleted_at IS NULL
         AND t.status != 'done'
         AND t.due_date IS NOT NULL
         AND w.archived = 0
       ORDER BY
         t.due_date ASC,
         CASE WHEN t.due_time IS NULL THEN 1 ELSE 0 END ASC,
         t.due_time ASC,
         CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC`
    )
    .all()

  const dueList: DueReminderDTO[] = []

  for (const row of rows) {
    const scheduleKey = buildReminderScheduleKey(row.due_date, row.due_time)

    // Skip if already dismissed for this exact deadline key
    if (row.dismissed === 1 && row.fired_for_key === scheduleKey) {
      continue
    }

    // Active snooze overrides normal trigger calculation
    if (row.snoozed_until && row.fired_for_key === scheduleKey) {
      const snoozeMs = Date.parse(row.snoozed_until)
      if (Number.isFinite(snoozeMs)) {
        if (snoozeMs <= nowMs) {
          dueList.push({
            taskId: row.id,
            title: row.title,
            workspaceName: row.workspace_name,
            dueDate: row.due_date,
            dueTime: row.due_time,
            priority: row.priority,
            firedForKey: scheduleKey,
            isSnoozed: true
          })
        }
        continue
      }
    }

    const triggerMs = row.due_time
      ? localDateTimeToEpochMs(row.due_date, row.due_time, cfg.timeZone) -
        cfg.leadMinutes * 60_000
      : localDateTimeToEpochMs(row.due_date, cfg.allDayTime, cfg.timeZone)

    if (triggerMs <= nowMs && nowMs - triggerMs <= MAX_LOOKBACK_WINDOW_MS) {
      dueList.push({
        taskId: row.id,
        title: row.title,
        workspaceName: row.workspace_name,
        dueDate: row.due_date,
        dueTime: row.due_time,
        priority: row.priority,
        firedForKey: scheduleKey,
        isSnoozed: false
      })
    }
  }

  return dueList
}

function getTaskCurrentScheduleKey(ctx: DatabaseContext, taskId: string): string {
  const row = ctx.sqlite
    .prepare<[string], { due_date: string | null; due_time: string | null }>(
      'SELECT due_date, due_time FROM tasks WHERE id = ?'
    )
    .get(taskId)
  if (!row || !row.due_date) {
    return 'none|allday'
  }
  return buildReminderScheduleKey(row.due_date, row.due_time)
}

export function dismissTaskReminder(
  ctx: DatabaseContext,
  taskId: string,
  now: Date = new Date()
): void {
  const key = getTaskCurrentScheduleKey(ctx, taskId)
  const nowIso = now.toISOString()
  ctx.sqlite
    .prepare(
      `INSERT INTO task_reminders (task_id, snoozed_until, fired_for_key, dismissed, updated_at)
       VALUES (?, NULL, ?, 1, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         snoozed_until = NULL,
         fired_for_key = excluded.fired_for_key,
         dismissed = 1,
         updated_at = excluded.updated_at`
    )
    .run(taskId, key, nowIso)
}

export function completeTaskFromReminder(
  ctx: DatabaseContext,
  taskId: string,
  now: Date = new Date()
): void {
  const tx = ctx.sqlite.transaction(() => {
    dismissTaskReminder(ctx, taskId, now)
    updateTask(ctx, { id: taskId, status: 'done' })
  })
  tx()
}

export function snoozeTaskReminder(
  ctx: DatabaseContext,
  taskId: string,
  preset: ReminderSnoozePreset,
  now: Date = new Date()
): string {
  const cfg = getReminderConfig(ctx)
  const key = getTaskCurrentScheduleKey(ctx, taskId)
  let snoozeTargetMs: number

  if (preset === '10m') {
    snoozeTargetMs = now.getTime() + 10 * 60_000
  } else if (preset === '1h') {
    snoozeTargetMs = now.getTime() + 60 * 60_000
  } else {
    const todayDate = getTodayFloatingDate(now, cfg.timeZone)
    const tomorrowDate = addDaysToFloatingDate(todayDate, 1)
    snoozeTargetMs = localDateTimeToEpochMs(tomorrowDate, cfg.allDayTime, cfg.timeZone)
  }

  const snoozedUntilIso = new Date(snoozeTargetMs).toISOString()
  const nowIso = now.toISOString()

  ctx.sqlite
    .prepare(
      `INSERT INTO task_reminders (task_id, snoozed_until, fired_for_key, dismissed, updated_at)
       VALUES (?, ?, ?, 0, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         snoozed_until = excluded.snoozed_until,
         fired_for_key = excluded.fired_for_key,
         dismissed = 0,
         updated_at = excluded.updated_at`
    )
    .run(taskId, snoozedUntilIso, key, nowIso)

  return snoozedUntilIso
}

export interface ReminderSchedulerOptions {
  dbCtx: DatabaseContext
  onPresentReminder: (reminder: DueReminderDTO) => void
  onClearReminder: () => void
  intervalMs?: number
}

export class ReminderScheduler {
  private timer: NodeJS.Timeout | null = null
  private currentReminder: DueReminderDTO | null = null
  private lastPresentedToken: string | null = null

  constructor(private readonly options: ReminderSchedulerOptions) {}

  public getCurrentReminder(): DueReminderDTO | null {
    return this.currentReminder
  }

  public start(): void {
    this.stop()
    this.recalculateAndCheckNow()
    const interval = this.options.intervalMs ?? 20_000
    this.timer = setInterval(() => {
      this.checkTick()
    }, interval)
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /**
   * Called on app startup, after task edits/reminder actions, and when OS wakes from Sleep.
   * Preserves `lastPresentedToken` check so `onClearReminder()` always closes the popup
   * when the last due reminder is completed, snoozed, or dismissed.
   */
  public recalculateAndCheckNow(now: Date = new Date()): DueReminderDTO | null {
    return this.checkTick(now, true)
  }

  public checkTick(now: Date = new Date(), forceRepush = false): DueReminderDTO | null {
    const due = findDueReminders(this.options.dbCtx, now)
    const next = due[0] ?? null
    this.currentReminder = next

    if (!next) {
      if (this.lastPresentedToken !== null || forceRepush) {
        this.lastPresentedToken = null
        this.options.onClearReminder()
      }
      return null
    }

    const token = `${next.taskId}|${next.firedForKey}|${next.isSnoozed ? 'snooze' : 'base'}`
    if (forceRepush || token !== this.lastPresentedToken) {
      this.lastPresentedToken = token
      this.options.onPresentReminder(next)
    }
    return next
  }
}
