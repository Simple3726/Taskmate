import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { SOFT_DELETE_RETENTION_DAYS } from '@shared/constants'
import { addDaysToFloatingDate, getTodayFloatingDate } from '@shared/date-format'
import type {
  SubtaskCreatePayload,
  SubtaskDTO,
  SubtaskUpdatePayload,
  TaskCreatePayload,
  TaskDTO,
  TaskListQuery,
  TaskPriority,
  TaskStatus,
  TaskUpdatePayload,
  ViewCountsDTO
} from '@shared/ipc-schemas'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'
import { getDefaultWorkspace, getWorkspaceById } from './workspace-repo'

interface RawTaskRow {
  id: string
  workspace_id: string
  title: string
  description: string
  due_date: string | null
  due_time: string | null
  duration_minutes: number | null
  priority: TaskPriority
  status: TaskStatus
  needs_review: number
  review_reason: string | null
  confidence: number | null
  source_capture_id: string | null
  google_event_id: string | null
  sync_to_calendar: number
  completed_at: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

interface RawSubtaskRow {
  id: string
  task_id: string
  title: string
  done: number
  sort_order: number
  created_at: string
  updated_at: string
}

function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function normalizeTagNames(tags: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags) {
    const trimmed = raw.trim().normalize('NFC')
    if (!trimmed) continue
    const key = trimmed.toLocaleLowerCase('vi-VN')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(trimmed)
    }
  }
  return result
}

function mapSubtaskRow(row: RawSubtaskRow): SubtaskDTO {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    done: row.done === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function hydrateTaskRows(ctx: DatabaseContext, rows: RawTaskRow[]): TaskDTO[] {
  if (rows.length === 0) return []

  const subtasksByTask = new Map<string, SubtaskDTO[]>()
  const tagsByTask = new Map<string, string[]>()

  if (rows.length <= 450) {
    const placeholders = rows.map(() => '?').join(', ')
    const ids = rows.map((r) => r.id)

    const subtaskRows = ctx.sqlite
      .prepare<string[], RawSubtaskRow>(
        `SELECT id, task_id, title, done, sort_order, created_at, updated_at
         FROM subtasks
         WHERE task_id IN (${placeholders})
         ORDER BY sort_order ASC, created_at ASC`
      )
      .all(...ids)

    for (const st of subtaskRows) {
      const list = subtasksByTask.get(st.task_id) ?? []
      list.push(mapSubtaskRow(st))
      subtasksByTask.set(st.task_id, list)
    }

    const tagRows = ctx.sqlite
      .prepare<string[], { task_id: string; name: string }>(
        `SELECT tt.task_id, tg.name
         FROM task_tags tt
         INNER JOIN tags tg ON tg.id = tt.tag_id
         WHERE tt.task_id IN (${placeholders})
         ORDER BY tg.name ASC`
      )
      .all(...ids)

    for (const tg of tagRows) {
      const list = tagsByTask.get(tg.task_id) ?? []
      list.push(tg.name)
      tagsByTask.set(tg.task_id, list)
    }
  } else {
    // High-volume path (e.g. 10,000+ tasks): avoid SQLITE_MAX_VARIABLE_NUMBER with 2 flat joins
    const subtaskRows = ctx.sqlite
      .prepare<[], RawSubtaskRow>(
        `SELECT st.id, st.task_id, st.title, st.done, st.sort_order, st.created_at, st.updated_at
         FROM subtasks st
         INNER JOIN tasks t ON t.id = st.task_id
         WHERE t.deleted_at IS NULL
         ORDER BY st.sort_order ASC, st.created_at ASC`
      )
      .all()

    for (const st of subtaskRows) {
      const list = subtasksByTask.get(st.task_id) ?? []
      list.push(mapSubtaskRow(st))
      subtasksByTask.set(st.task_id, list)
    }

    const tagRows = ctx.sqlite
      .prepare<[], { task_id: string; name: string }>(
        `SELECT tt.task_id, tg.name
         FROM task_tags tt
         INNER JOIN tags tg ON tg.id = tt.tag_id
         INNER JOIN tasks t ON t.id = tt.task_id
         WHERE t.deleted_at IS NULL
         ORDER BY tg.name ASC`
      )
      .all()

    for (const tg of tagRows) {
      const list = tagsByTask.get(tg.task_id) ?? []
      list.push(tg.name)
      tagsByTask.set(tg.task_id, list)
    }
  }

  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    description: row.description,
    dueDate: row.due_date,
    dueTime: row.due_time,
    durationMinutes: row.duration_minutes,
    priority: row.priority,
    status: row.status,
    needsReview: row.needs_review === 1,
    reviewReason: row.review_reason,
    confidence: row.confidence,
    sourceCaptureId: row.source_capture_id,
    googleEventId: row.google_event_id ?? null,
    syncToCalendar: row.sync_to_calendar === 1,
    completedAt: row.completed_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags: tagsByTask.get(row.id) ?? [],
    subtasks: subtasksByTask.get(row.id) ?? []
  }))
}

function syncTaskTags(ctx: DatabaseContext, taskId: string, rawTags: string[]): void {
  const normalized = normalizeTagNames(rawTags)
  ctx.sqlite.prepare('DELETE FROM task_tags WHERE task_id = ?').run(taskId)

  if (normalized.length === 0) return

  const insertTagStmt = ctx.sqlite.prepare(
    'INSERT INTO tags (id, name) VALUES (?, ?) ON CONFLICT(name) DO NOTHING'
  )
  const selectTagStmt = ctx.sqlite.prepare<[string], { id: string }>(
    'SELECT id FROM tags WHERE name = ?'
  )
  const linkTagStmt = ctx.sqlite.prepare(
    'INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)'
  )

  for (const tagName of normalized) {
    insertTagStmt.run(randomUUID(), tagName)
    const tagRow = selectTagStmt.get(tagName)
    if (tagRow) {
      linkTagStmt.run(taskId, tagRow.id)
    }
  }
}

export function getTaskById(
  ctx: DatabaseContext,
  id: string,
  options: { includeDeleted?: boolean } = {}
): TaskDTO | null {
  const sql = options.includeDeleted
    ? 'SELECT * FROM tasks WHERE id = ?'
    : 'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL'
  const row = ctx.sqlite.prepare<[string], RawTaskRow>(sql).get(id)
  if (!row) return null
  const [hydrated] = hydrateTaskRows(ctx, [row])
  return hydrated ?? null
}

export function listTasks(ctx: DatabaseContext, query: TaskListQuery): TaskDTO[] {
  const todayDate = query.todayDate ?? getTodayFloatingDate()
  const upcomingEndDate = addDaysToFloatingDate(todayDate, 7)

  const whereClauses: string[] = ['t.deleted_at IS NULL']
  const params: Record<string, unknown> = {}

  if (query.view === 'workspace') {
    if (query.workspaceId) {
      whereClauses.push('t.workspace_id = @workspaceId')
      params.workspaceId = query.workspaceId
    }
  } else {
    whereClauses.push('w.archived = 0')
    if (query.workspaceId) {
      whereClauses.push('t.workspace_id = @workspaceId')
      params.workspaceId = query.workspaceId
    }
  }

  switch (query.view) {
    case 'today':
      whereClauses.push('t.due_date = @todayDate')
      params.todayDate = todayDate
      break
    case 'upcoming':
      whereClauses.push('t.due_date >= @todayDate AND t.due_date <= @upcomingEndDate')
      params.todayDate = todayDate
      params.upcomingEndDate = upcomingEndDate
      break
    case 'overdue':
      whereClauses.push("t.due_date IS NOT NULL AND t.due_date < @todayDate AND t.status != 'done'")
      params.todayDate = todayDate
      break
    case 'inbox':
    case 'all':
    case 'weekly_review':
    case 'workspace':
    case 'settings':
      break
  }

  if (query.priority) {
    whereClauses.push('t.priority = @priority')
    params.priority = query.priority
  }

  if (query.status) {
    whereClauses.push('t.status = @status')
    params.status = query.status
  } else if (!query.includeDone && query.view !== 'overdue') {
    whereClauses.push("t.status != 'done'")
  }

  if (query.tag && query.tag.trim().length > 0) {
    whereClauses.push(
      `EXISTS (
        SELECT 1 FROM task_tags tt
        INNER JOIN tags tg ON tg.id = tt.tag_id
        WHERE tt.task_id = t.id AND vi_norm(tg.name) = @normalizedTag
      )`
    )
    params.normalizedTag = query.tag.trim().normalize('NFC').toLocaleLowerCase('vi-VN')
  }

  if (query.search && query.search.trim().length > 0) {
    const normalizedKeyword = query.search.trim().normalize('NFC').toLocaleLowerCase('vi-VN')
    params.searchPattern = `%${escapeLikePattern(normalizedKeyword)}%`
    whereClauses.push(
      `(
        vi_norm(t.title) LIKE @searchPattern ESCAPE '\\'
        OR vi_norm(t.description) LIKE @searchPattern ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM task_tags tt
          INNER JOIN tags tg ON tg.id = tt.tag_id
          WHERE tt.task_id = t.id AND vi_norm(tg.name) LIKE @searchPattern ESCAPE '\\'
        )
      )`
    )
  }

  const orderBySql =
    query.sortBy === 'priority'
      ? `
        CASE WHEN t.status = 'done' THEN 1 ELSE 0 END ASC,
        CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
        CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
        t.due_date ASC,
        CASE WHEN t.due_time IS NULL THEN 1 ELSE 0 END ASC,
        t.due_time ASC,
        t.created_at DESC
      `
      : `
        CASE WHEN t.status = 'done' THEN 1 ELSE 0 END ASC,
        CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
        t.due_date ASC,
        CASE WHEN t.due_time IS NULL THEN 1 ELSE 0 END ASC,
        t.due_time ASC,
        CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
        t.created_at DESC
      `

  const sql = `
    SELECT t.*
    FROM tasks t
    INNER JOIN workspaces w ON w.id = t.workspace_id
    WHERE ${whereClauses.join(' AND ')}
    ORDER BY ${orderBySql}
  `

  const rows = ctx.sqlite.prepare<Record<string, unknown>, RawTaskRow>(sql).all(params)
  return hydrateTaskRows(ctx, rows)
}

export type TaskCreateInput = Partial<TaskCreatePayload> & { title: string }

export function createTasksBatch(
  ctx: DatabaseContext,
  payloads: TaskCreateInput[]
): TaskDTO[] {
  if (payloads.length === 0) return []

  const defaultWs = getDefaultWorkspace(ctx)
  const createdIds: string[] = []

  const insertTx = ctx.sqlite.transaction(() => {
    const now = new Date().toISOString()
    const insertSubtaskStmt = ctx.sqlite.prepare(
      `INSERT INTO subtasks (id, task_id, title, done, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)`
    )

    for (const item of payloads) {
      const targetWorkspaceId =
        item.workspaceId && getWorkspaceById(ctx, item.workspaceId)
          ? item.workspaceId
          : defaultWs.id

      const dueDate = item.dueDate ?? null
      const dueTime = dueDate ? (item.dueTime ?? null) : null
      const status: TaskStatus = item.status ?? 'todo'
      const completedAt = status === 'done' ? now : null
      const taskId = randomUUID()

      ctx.db
        .insert(schema.tasks)
        .values({
          id: taskId,
          workspaceId: targetWorkspaceId,
          title: item.title.trim(),
          description: item.description ?? '',
          dueDate,
          dueTime,
          durationMinutes: item.durationMinutes ?? null,
          priority: item.priority ?? 'medium',
          status,
          needsReview: item.needsReview ? 1 : 0,
          reviewReason: item.needsReview ? (item.reviewReason ?? null) : null,
          confidence: item.confidence ?? null,
          sourceCaptureId: item.sourceCaptureId ?? null,
          googleEventId: null,
          syncToCalendar: item.syncToCalendar && dueDate && dueTime ? 1 : 0,
          completedAt,
          deletedAt: null,
          createdAt: now,
          updatedAt: now
        })
        .run()

      if (item.tags && item.tags.length > 0) {
        syncTaskTags(ctx, taskId, item.tags)
      }

      if (item.subtasks && item.subtasks.length > 0) {
        item.subtasks.forEach((subTitle, idx) => {
          const cleanTitle = subTitle.trim()
          if (cleanTitle) {
            insertSubtaskStmt.run(randomUUID(), taskId, cleanTitle, idx, now, now)
          }
        })
      }

      createdIds.push(taskId)
    }
  })

  insertTx()

  return createdIds
    .map((id) => getTaskById(ctx, id))
    .filter((task): task is TaskDTO => task !== null)
}

export function createTask(ctx: DatabaseContext, payload: TaskCreateInput): TaskDTO {
  const [created] = createTasksBatch(ctx, [payload])
  if (!created) {
    throw new Error('Failed to create task')
  }
  return created
}

export function updateTask(ctx: DatabaseContext, payload: TaskUpdatePayload): TaskDTO {
  const updateTx = ctx.sqlite.transaction(() => {
    const existing = ctx.sqlite
      .prepare<[string], RawTaskRow>('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
      .get(payload.id)

    if (!existing) {
      throw new Error(`Task not found: ${payload.id}`)
    }

    if (payload.workspaceId !== undefined && !getWorkspaceById(ctx, payload.workspaceId)) {
      throw new Error(`Target workspace not found: ${payload.workspaceId}`)
    }

    const now = new Date().toISOString()
    const nextDueDate = payload.dueDate !== undefined ? payload.dueDate : existing.due_date
    const rawNextDueTime = payload.dueTime !== undefined ? payload.dueTime : existing.due_time
    const nextDueTime = nextDueDate ? rawNextDueTime : null

    const nextStatus = payload.status ?? existing.status
    let nextCompletedAt = existing.completed_at
    if (nextStatus === 'done' && existing.status !== 'done') {
      nextCompletedAt = now
    } else if (nextStatus !== 'done') {
      nextCompletedAt = null
    }

    const nextNeedsReview =
      payload.needsReview !== undefined ? (payload.needsReview ? 1 : 0) : existing.needs_review
    const nextReviewReason =
      nextNeedsReview === 0
        ? null
        : payload.reviewReason !== undefined
          ? payload.reviewReason
          : existing.review_reason
    const rawSyncToCalendar =
      payload.syncToCalendar !== undefined
        ? payload.syncToCalendar
          ? 1
          : 0
        : existing.sync_to_calendar
    const nextSyncToCalendar = nextDueDate && nextDueTime ? rawSyncToCalendar : 0

    ctx.db
      .update(schema.tasks)
      .set({
        title: payload.title !== undefined ? payload.title.trim() : existing.title,
        description: payload.description !== undefined ? payload.description : existing.description,
        workspaceId: payload.workspaceId ?? existing.workspace_id,
        dueDate: nextDueDate,
        dueTime: nextDueTime,
        durationMinutes:
          payload.durationMinutes !== undefined
            ? payload.durationMinutes
            : existing.duration_minutes,
        priority: payload.priority ?? existing.priority,
        status: nextStatus,
        needsReview: nextNeedsReview,
        reviewReason: nextReviewReason,
        syncToCalendar: nextSyncToCalendar,
        completedAt: nextCompletedAt,
        updatedAt: now
      })
      .where(eq(schema.tasks.id, payload.id))
      .run()

    if (payload.tags !== undefined) {
      syncTaskTags(ctx, payload.id, payload.tags)
    }
  })

  updateTx()

  const updated = getTaskById(ctx, payload.id)
  if (!updated) {
    throw new Error('Failed to reload updated task')
  }
  return updated
}

export function toggleTaskDone(ctx: DatabaseContext, id: string): TaskDTO {
  const existing = ctx.sqlite
    .prepare<[string], { status: TaskStatus }>(
      'SELECT status FROM tasks WHERE id = ? AND deleted_at IS NULL'
    )
    .get(id)

  if (!existing) {
    throw new Error(`Task not found: ${id}`)
  }

  const nextStatus: TaskStatus = existing.status === 'done' ? 'todo' : 'done'
  return updateTask(ctx, { id, status: nextStatus })
}

export function dismissTaskReview(ctx: DatabaseContext, id: string): TaskDTO {
  return updateTask(ctx, {
    id,
    needsReview: false,
    reviewReason: null
  })
}

export function softDeleteTask(ctx: DatabaseContext, id: string): void {
  const now = new Date().toISOString()
  ctx.sqlite
    .prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(now, now, id)
}

export function restoreTask(ctx: DatabaseContext, id: string): TaskDTO {
  const now = new Date().toISOString()
  ctx.sqlite
    .prepare('UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ?')
    .run(now, id)

  const restored = getTaskById(ctx, id)
  if (!restored) {
    throw new Error(`Task not found to restore: ${id}`)
  }
  return restored
}

/**
 * Atomically reverts all tasks created from a single Quick-capture transaction (10s Undo).
 */
export function undoCaptureTasks(ctx: DatabaseContext, captureId: string): number {
  const undoTx = ctx.sqlite.transaction(() => {
    const info = ctx.sqlite
      .prepare('DELETE FROM tasks WHERE source_capture_id = ?')
      .run(captureId)

    ctx.sqlite.prepare('DELETE FROM captures WHERE id = ?').run(captureId)

    ctx.sqlite
      .prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM task_tags)')
      .run()

    return info.changes
  })

  return undoTx()
}

export function purgeExpiredDeletedTasks(
  ctx: DatabaseContext,
  retentionDays: number = SOFT_DELETE_RETENTION_DAYS,
  now: Date = new Date()
): number {
  const cutoffIso = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString()
  const purgeTx = ctx.sqlite.transaction(() => {
    const info = ctx.sqlite
      .prepare('DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at < ?')
      .run(cutoffIso)

    ctx.sqlite
      .prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM task_tags)')
      .run()

    return info.changes
  })

  return purgeTx()
}

export function listAllTags(ctx: DatabaseContext): string[] {
  const rows = ctx.sqlite
    .prepare<[], { name: string }>(
      `SELECT DISTINCT tg.name
       FROM tags tg
       INNER JOIN task_tags tt ON tt.tag_id = tg.id
       INNER JOIN tasks t ON t.id = tt.task_id
       WHERE t.deleted_at IS NULL
       ORDER BY tg.name ASC`
    )
    .all()

  return rows.map((r) => r.name)
}

export function getViewCounts(
  ctx: DatabaseContext,
  todayDate: string = getTodayFloatingDate()
): ViewCountsDTO {
  const upcomingEndDate = addDaysToFloatingDate(todayDate, 7)

  const summary = ctx.sqlite
    .prepare<
      { todayDate: string; upcomingEndDate: string },
      {
        todayCount: number | null
        upcomingCount: number | null
        overdueCount: number | null
        allCount: number | null
      }
    >(
      `SELECT
        SUM(CASE WHEN t.due_date = @todayDate AND t.status != 'done' THEN 1 ELSE 0 END) AS todayCount,
        SUM(CASE WHEN t.due_date >= @todayDate AND t.due_date <= @upcomingEndDate AND t.status != 'done' THEN 1 ELSE 0 END) AS upcomingCount,
        SUM(CASE WHEN t.due_date IS NOT NULL AND t.due_date < @todayDate AND t.status != 'done' THEN 1 ELSE 0 END) AS overdueCount,
        SUM(CASE WHEN t.status != 'done' THEN 1 ELSE 0 END) AS allCount
       FROM tasks t
       INNER JOIN workspaces w ON w.id = t.workspace_id
       WHERE t.deleted_at IS NULL AND w.archived = 0`
    )
    .get({ todayDate, upcomingEndDate })

  const workspaceRows = ctx.sqlite
    .prepare<[], { workspace_id: string; total: number }>(
      `SELECT workspace_id, COUNT(*) AS total
       FROM tasks
       WHERE deleted_at IS NULL AND status != 'done'
       GROUP BY workspace_id`
    )
    .all()

  const inboxRow = ctx.sqlite
    .prepare<[], { total: number }>(
      `SELECT COUNT(*) AS total
       FROM captures
       WHERE status IN ('pending', 'failed', 'needs_answer', 'skipped')`
    )
    .get()

  const byWorkspace: Record<string, number> = {}
  for (const row of workspaceRows) {
    byWorkspace[row.workspace_id] = row.total
  }

  return {
    today: summary?.todayCount ?? 0,
    upcoming: summary?.upcomingCount ?? 0,
    overdue: summary?.overdueCount ?? 0,
    inbox: inboxRow?.total ?? 0,
    all: summary?.allCount ?? 0,
    byWorkspace
  }
}

// ---------------- SUBTASK REPOSITORY METHODS ----------------

export function createSubtask(ctx: DatabaseContext, payload: SubtaskCreatePayload): TaskDTO {
  const parent = ctx.sqlite
    .prepare<[string], { id: string }>('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL')
    .get(payload.taskId)

  if (!parent) {
    throw new Error(`Parent task not found: ${payload.taskId}`)
  }

  const maxOrderRow = ctx.sqlite
    .prepare<[string], { maxOrder: number | null }>(
      'SELECT MAX(sort_order) AS maxOrder FROM subtasks WHERE task_id = ?'
    )
    .get(payload.taskId)

  const nextOrder = (maxOrderRow?.maxOrder ?? -1) + 1
  const now = new Date().toISOString()

  const tx = ctx.sqlite.transaction(() => {
    ctx.db
      .insert(schema.subtasks)
      .values({
        id: randomUUID(),
        taskId: payload.taskId,
        title: payload.title.trim(),
        done: 0,
        sortOrder: nextOrder,
        createdAt: now,
        updatedAt: now
      })
      .run()

    ctx.sqlite.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, payload.taskId)
  })

  tx()

  const updated = getTaskById(ctx, payload.taskId)
  if (!updated) {
    throw new Error('Failed to reload task after creating subtask')
  }
  return updated
}

export function updateSubtask(ctx: DatabaseContext, payload: SubtaskUpdatePayload): TaskDTO {
  const existing = ctx.sqlite
    .prepare<[string], RawSubtaskRow>('SELECT * FROM subtasks WHERE id = ?')
    .get(payload.id)

  if (!existing) {
    throw new Error(`Subtask not found: ${payload.id}`)
  }

  const now = new Date().toISOString()
  const tx = ctx.sqlite.transaction(() => {
    ctx.db
      .update(schema.subtasks)
      .set({
        title: payload.title !== undefined ? payload.title.trim() : existing.title,
        done: payload.done !== undefined ? (payload.done ? 1 : 0) : existing.done,
        sortOrder: payload.sortOrder ?? existing.sort_order,
        updatedAt: now
      })
      .where(eq(schema.subtasks.id, payload.id))
      .run()

    ctx.sqlite.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, existing.task_id)
  })

  tx()

  const updated = getTaskById(ctx, existing.task_id)
  if (!updated) {
    throw new Error('Failed to reload task after updating subtask')
  }
  return updated
}

export function deleteSubtask(ctx: DatabaseContext, id: string): TaskDTO {
  const existing = ctx.sqlite
    .prepare<[string], { task_id: string }>('SELECT task_id FROM subtasks WHERE id = ?')
    .get(id)

  if (!existing) {
    throw new Error(`Subtask not found: ${id}`)
  }

  const now = new Date().toISOString()
  const tx = ctx.sqlite.transaction(() => {
    ctx.db.delete(schema.subtasks).where(eq(schema.subtasks.id, id)).run()
    ctx.sqlite.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, existing.task_id)
  })

  tx()

  const updated = getTaskById(ctx, existing.task_id)
  if (!updated) {
    throw new Error('Failed to reload task after deleting subtask')
  }
  return updated
}
