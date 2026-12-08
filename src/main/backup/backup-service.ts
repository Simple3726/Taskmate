import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { APP_NAME, SETTING_KEYS } from '@shared/constants'
import { getTodayFloatingDate } from '@shared/date-format'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting, setSetting } from '@main/db/repositories/settings-repo'
import { getDefaultWorkspace } from '@main/db/repositories/workspace-repo'

export const DEFAULT_BACKUP_RETENTION_COUNT = 7
const DAILY_BACKUP_FILENAME_REGEX = /^taskmate-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/
const ALL_BACKUP_FILENAME_REGEX =
  /^taskmate-(?:pre-restore-|pre-migration-)?(\d{8})-(\d{6})\.db$/

export type ImportConflictStrategy = 'keep_newer' | 'overwrite' | 'keep_local'

export interface BackupRunResult {
  filePath: string
  fileName: string
  createdAt: string
  prunedFiles: string[]
}

export interface BackupSnapshotInfo {
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: string
  kind: 'scheduled' | 'pre-restore' | 'pre-migration'
}

export interface BackupStatusSummary {
  backupDir: string
  lastBackupAt: string | null
  backupCount: number
  overdueWarning: boolean
  daysSinceBackup: number | null
}

export interface JsonImportPreviewSummary {
  filePath: string
  exportedAt: string
  totalWorkspaces: number
  totalTasks: number
  totalDictionaryEntries: number
  conflictingWorkspacesCount: number
  conflictingTasksCount: number
}

export interface JsonImportApplyResult {
  importedWorkspaces: number
  importedTasks: number
  updatedTasks: number
  skippedTasks: number
  importedDictionary: number
}

export interface TaskmateJsonExportPayload {
  schemaVersion: 1
  appName: string
  appVersion: string
  exportedAt: string
  data: {
    workspaces: Record<string, unknown>[]
    tasks: Record<string, unknown>[]
    subtasks: Record<string, unknown>[]
    tags: Record<string, unknown>[]
    task_tags: Record<string, unknown>[]
    captures: Record<string, unknown>[]
    dictionary: Record<string, unknown>[]
    settings: Record<string, unknown>[]
  }
}

function formatLocalTimestampForFilename(date: Date): string {
  const yyyy = String(date.getFullYear()).padStart(4, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${yyyy}${mm}${dd}-${hh}${mi}${ss}`
}

function getIsoWeekBucket(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

export function resolveBackupDirectory(ctx: DatabaseContext, defaultBackupDir: string): string {
  const configured = getSetting(ctx, SETTING_KEYS.BACKUP_DIR)?.trim()
  return configured && configured.length > 0 ? configured : defaultBackupDir
}

/**
 * Simple N-newest retention helper (used when an explicit `retainCount` is specified).
 */
export function pruneOldDailyBackups(
  backupDir: string,
  retainCount: number = DEFAULT_BACKUP_RETENTION_COUNT
): string[] {
  if (!existsSync(backupDir)) return []

  const entries = readdirSync(backupDir)
    .filter((name) => DAILY_BACKUP_FILENAME_REGEX.test(name))
    .map((name) => {
      const fullPath = join(backupDir, name)
      const stat = statSync(fullPath)
      return { name, fullPath, mtimeMs: stat.mtimeMs }
    })
    .sort((a, b) => {
      const byName = b.name.localeCompare(a.name)
      return byName !== 0 ? byName : b.mtimeMs - a.mtimeMs
    })

  const toDelete = entries.slice(Math.max(0, retainCount))
  const deletedNames: string[] = []

  for (const item of toDelete) {
    try {
      unlinkSync(item.fullPath)
      deletedNames.push(item.name)
    } catch {
      // Ignore locked file errors
    }
  }

  return deletedNames
}

/**
 * FR-08b: Grandfather-Father-Son (GFS) retention policy:
 * Keeps up to 7 daily snapshots, 4 weekly snapshots, and 3 monthly snapshots.
 */
export function pruneBackupsGfs(
  backupDir: string,
  policy: { daily?: number; weekly?: number; monthly?: number } = {}
): string[] {
  if (!existsSync(backupDir)) return []

  const maxDaily = policy.daily ?? 7
  const maxWeekly = policy.weekly ?? 4
  const maxMonthly = policy.monthly ?? 3

  const parsedEntries = readdirSync(backupDir)
    .map((name) => {
      const match = name.match(DAILY_BACKUP_FILENAME_REGEX)
      if (!match) return null
      const year = Number(match[1])
      const month = Number(match[2])
      const day = Number(match[3])
      return {
        name,
        fullPath: join(backupDir, name),
        dayKey: `${match[1]}-${match[2]}-${match[3]}`,
        weekKey: getIsoWeekBucket(year, month, day),
        monthKey: `${match[1]}-${match[2]}`
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.name.localeCompare(a.name)) // Newest first

  const dailyBuckets = new Set<string>()
  const weeklyBuckets = new Set<string>()
  const monthlyBuckets = new Set<string>()
  const keepNames = new Set<string>()

  for (const entry of parsedEntries) {
    let keep = false
    if (!dailyBuckets.has(entry.dayKey) && dailyBuckets.size < maxDaily) {
      dailyBuckets.add(entry.dayKey)
      keep = true
    }
    if (!weeklyBuckets.has(entry.weekKey) && weeklyBuckets.size < maxWeekly) {
      weeklyBuckets.add(entry.weekKey)
      keep = true
    }
    if (!monthlyBuckets.has(entry.monthKey) && monthlyBuckets.size < maxMonthly) {
      monthlyBuckets.add(entry.monthKey)
      keep = true
    }
    if (keep) {
      keepNames.add(entry.name)
    }
  }

  const deletedNames: string[] = []
  for (const entry of parsedEntries) {
    if (!keepNames.has(entry.name)) {
      try {
        unlinkSync(entry.fullPath)
        deletedNames.push(entry.name)
      } catch {
        // Ignore locked file errors
      }
    }
  }

  return deletedNames
}

export async function runSqliteBackup(
  ctx: DatabaseContext,
  options: {
    backupDir: string
    prefix?: 'taskmate' | 'taskmate-pre-migration' | 'taskmate-pre-restore'
    retainCount?: number
    now?: Date
  }
): Promise<BackupRunResult> {
  const now = options.now ?? new Date()
  const prefix = options.prefix ?? 'taskmate'
  mkdirSync(options.backupDir, { recursive: true })

  const stamp = formatLocalTimestampForFilename(now)
  const fileName = `${prefix}-${stamp}.db`
  const filePath = join(options.backupDir, fileName)

  await ctx.sqlite.backup(filePath)

  const createdAt = now.toISOString()
  let prunedFiles: string[] = []

  if (prefix === 'taskmate') {
    setSetting(ctx, SETTING_KEYS.LAST_BACKUP_AT, createdAt)
    prunedFiles =
      options.retainCount !== undefined
        ? pruneOldDailyBackups(options.backupDir, options.retainCount)
        : pruneBackupsGfs(options.backupDir)
  }

  return {
    filePath,
    fileName,
    createdAt,
    prunedFiles
  }
}

export function isDailyBackupDue(
  ctx: DatabaseContext,
  now: Date = new Date(),
  timeZone?: string
): boolean {
  const lastBackupAt = getSetting(ctx, SETTING_KEYS.LAST_BACKUP_AT)
  if (!lastBackupAt) return true

  const lastDate = new Date(lastBackupAt)
  if (Number.isNaN(lastDate.getTime())) return true

  const elapsedMs = now.getTime() - lastDate.getTime()
  if (elapsedMs >= 24 * 60 * 60 * 1000) return true

  const lastDay = getTodayFloatingDate(lastDate, timeZone)
  const today = getTodayFloatingDate(now, timeZone)
  return lastDay < today
}

/**
 * FR-08b: Checks if > 3 days (72 hours) have elapsed without a backup.
 */
export function evaluateBackupOverdueWarning(
  ctx: DatabaseContext,
  now: Date = new Date()
): { overdueWarning: boolean; daysSinceBackup: number | null } {
  const lastBackupAt = getSetting(ctx, SETTING_KEYS.LAST_BACKUP_AT)
  if (lastBackupAt) {
    const parsed = new Date(lastBackupAt)
    if (!Number.isNaN(parsed.getTime())) {
      const diffDays = (now.getTime() - parsed.getTime()) / (24 * 60 * 60 * 1000)
      return {
        overdueWarning: diffDays > 3,
        daysSinceBackup: Math.floor(diffDays)
      }
    }
  }

  // If never backed up, check how long ago default workspace was seeded
  const wsRow = ctx.sqlite
    .prepare<[], { created_at: string }>(
      'SELECT created_at FROM workspaces ORDER BY created_at ASC LIMIT 1'
    )
    .get()
  if (wsRow?.created_at) {
    const created = new Date(wsRow.created_at)
    if (!Number.isNaN(created.getTime())) {
      const diffDays = (now.getTime() - created.getTime()) / (24 * 60 * 60 * 1000)
      return {
        overdueWarning: diffDays > 3,
        daysSinceBackup: null
      }
    }
  }

  return { overdueWarning: false, daysSinceBackup: null }
}

export function listBackupSnapshots(backupDir: string): BackupSnapshotInfo[] {
  if (!existsSync(backupDir)) return []

  return readdirSync(backupDir)
    .filter((name) => ALL_BACKUP_FILENAME_REGEX.test(name))
    .map((name) => {
      const filePath = join(backupDir, name)
      const stat = statSync(filePath)
      const kind: BackupSnapshotInfo['kind'] = name.startsWith('taskmate-pre-restore-')
        ? 'pre-restore'
        : name.startsWith('taskmate-pre-migration-')
          ? 'pre-migration'
          : 'scheduled'

      return {
        fileName: name,
        filePath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        kind
      }
    })
    .sort((a, b) => b.fileName.localeCompare(a.fileName))
}

export function getBackupStatus(
  ctx: DatabaseContext,
  defaultBackupDir: string,
  now: Date = new Date()
): BackupStatusSummary {
  const backupDir = resolveBackupDirectory(ctx, defaultBackupDir)
  const lastBackupAt = getSetting(ctx, SETTING_KEYS.LAST_BACKUP_AT)
  let backupCount = 0

  if (existsSync(backupDir)) {
    backupCount = readdirSync(backupDir).filter((name) =>
      ALL_BACKUP_FILENAME_REGEX.test(name)
    ).length
  }

  const { overdueWarning, daysSinceBackup } = evaluateBackupOverdueWarning(ctx, now)

  return {
    backupDir,
    lastBackupAt,
    backupCount,
    overdueWarning,
    daysSinceBackup
  }
}

/**
 * FR-08b Restore UI Backend:
 * 1. Validates target snapshot integrity.
 * 2. Automatically creates a `taskmate-pre-restore-YYYYMMDD-HHmmss.db` backup of current DB.
 * 3. Closes current WAL DB, cleans WAL/SHM files, replaces DB file, and triggers app restart.
 */
export async function restoreDatabaseFromSnapshot(
  ctx: DatabaseContext,
  snapshotFilePath: string,
  options: {
    backupDir: string
    now?: Date
    onRestart?: () => void
  }
): Promise<{ preRestoreBackupPath: string }> {
  if (ctx.dbPath === ':memory:') {
    throw new Error('Không thể khôi phục trực tiếp trên cơ sở dữ liệu bộ nhớ tạm (:memory:)')
  }
  if (!existsSync(snapshotFilePath)) {
    throw new Error(`Không tìm thấy file sao lưu: ${snapshotFilePath}`)
  }

  // Step 1: Verify target snapshot is a healthy Taskmate SQLite file
  const checkDb = new Database(snapshotFilePath, { readonly: true })
  try {
    const check = String(checkDb.pragma('quick_check', { simple: true }) ?? '')
    if (check.toLowerCase() !== 'ok') {
      throw new Error('File sao lưu bị hỏng (SQLite quick_check thất bại)')
    }
    const tables = checkDb
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workspaces', 'tasks')"
      )
      .all()
    if (tables.length < 2) {
      throw new Error('File sao lưu không đúng cấu trúc dữ liệu Taskmate')
    }
  } finally {
    checkDb.close()
  }

  // Step 2: Create pre-restore safety snapshot of current live database
  const preRestore = await runSqliteBackup(ctx, {
    backupDir: options.backupDir,
    prefix: 'taskmate-pre-restore',
    now: options.now
  })

  // Step 3: Close live WAL connection, remove stale -wal / -shm, replace DB file
  const targetDbPath = ctx.dbPath
  ctx.close()

  rmSync(`${targetDbPath}-wal`, { force: true })
  rmSync(`${targetDbPath}-shm`, { force: true })
  copyFileSync(snapshotFilePath, targetDbPath)

  // Step 4: Restart app (or invoke test callback)
  options.onRestart?.()

  return {
    preRestoreBackupPath: preRestore.filePath
  }
}

// ---------------- EXPORT & IMPORT JSON MERGE (FR-08 & FR-08b) ----------------

export function buildSafeJsonExportPayload(
  ctx: DatabaseContext,
  appVersion: string = '0.2.0',
  now: Date = new Date()
): TaskmateJsonExportPayload {
  const workspaces = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM workspaces ORDER BY sort_order ASC')
    .all()
  const tasks = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM tasks ORDER BY created_at ASC')
    .all()
  const subtasks = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM subtasks ORDER BY sort_order ASC')
    .all()
  const tags = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM tags ORDER BY name ASC')
    .all()
  const taskTags = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM task_tags')
    .all()
  const captures = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM captures ORDER BY created_at ASC')
    .all()
  const dictionary = ctx.sqlite
    .prepare<[], Record<string, unknown>>('SELECT * FROM dictionary ORDER BY term ASC')
    .all()

  const rawSettings = ctx.sqlite
    .prepare<[], { key: string; value: string; updated_at: string }>(
      'SELECT key, value, updated_at FROM settings ORDER BY key ASC'
    )
    .all()

  const safeSettings = rawSettings.filter(
    (row) => !/(api_?key|secret|token|password|oauth)/i.test(row.key)
  )

  return {
    schemaVersion: 1,
    appName: APP_NAME,
    appVersion,
    exportedAt: now.toISOString(),
    data: {
      workspaces,
      tasks,
      subtasks,
      tags,
      task_tags: taskTags,
      captures,
      dictionary,
      settings: safeSettings
    }
  }
}

export function writeSafeJsonExportToFile(
  ctx: DatabaseContext,
  destFilePath: string,
  appVersion: string = '0.2.0',
  now: Date = new Date()
): TaskmateJsonExportPayload {
  const payload = buildSafeJsonExportPayload(ctx, appVersion, now)
  writeFileSync(destFilePath, JSON.stringify(payload, null, 2), 'utf-8')
  return payload
}

function readAndValidateJsonExportFile(filePath: string): TaskmateJsonExportPayload {
  if (!existsSync(filePath)) {
    throw new Error(`Không tìm thấy file JSON: ${filePath}`)
  }
  const rawText = readFileSync(filePath, 'utf-8')
  const parsed = JSON.parse(rawText) as Partial<TaskmateJsonExportPayload>
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('File JSON không đúng định dạng xuất dữ liệu của Taskmate (schemaVersion=1)')
  }
  if (!Array.isArray(parsed.data.workspaces) || !Array.isArray(parsed.data.tasks)) {
    throw new Error('File JSON thiếu bảng workspaces hoặc tasks')
  }
  return parsed as TaskmateJsonExportPayload
}

export function previewJsonImportFile(
  ctx: DatabaseContext,
  filePath: string
): JsonImportPreviewSummary {
  const payload = readAndValidateJsonExportFile(filePath)
  const localWsIds = new Set(
    ctx.sqlite
      .prepare<[], { id: string }>('SELECT id FROM workspaces')
      .all()
      .map((r) => r.id)
  )
  const localTaskIds = new Set(
    ctx.sqlite
      .prepare<[], { id: string }>('SELECT id FROM tasks')
      .all()
      .map((r) => r.id)
  )

  let conflictingWorkspacesCount = 0
  for (const ws of payload.data.workspaces) {
    const id = typeof ws.id === 'string' ? ws.id : ''
    const isDefault = Number(ws.is_default ?? 0) === 1
    if (id && !isDefault && localWsIds.has(id)) {
      conflictingWorkspacesCount++
    }
  }

  let conflictingTasksCount = 0
  for (const t of payload.data.tasks) {
    const id = typeof t.id === 'string' ? t.id : ''
    if (id && localTaskIds.has(id)) {
      conflictingTasksCount++
    }
  }

  return {
    filePath,
    exportedAt: payload.exportedAt ?? '',
    totalWorkspaces: payload.data.workspaces.length,
    totalTasks: payload.data.tasks.length,
    totalDictionaryEntries: Array.isArray(payload.data.dictionary)
      ? payload.data.dictionary.length
      : 0,
    conflictingWorkspacesCount,
    conflictingTasksCount
  }
}

/**
 * FR-08b: Merges a Taskmate JSON export into the local SQLite database inside 1 atomic transaction,
 * resolving duplicate IDs according to the user's chosen `ImportConflictStrategy`.
 */
export function applyJsonImportMerge(
  ctx: DatabaseContext,
  filePath: string,
  strategy: ImportConflictStrategy = 'keep_newer'
): JsonImportApplyResult {
  const payload = readAndValidateJsonExportFile(filePath)
  const localDefaultWs = getDefaultWorkspace(ctx)
  const workspaceIdRemap = new Map<string, string>()

  let importedWorkspaces = 0
  let importedTasks = 0
  let updatedTasks = 0
  let skippedTasks = 0
  let importedDictionary = 0

  const mergeTx = ctx.sqlite.transaction(() => {
    const now = new Date().toISOString()

    // 1. Merge Workspaces (map incoming default workspace to local default workspace to keep single is_default=1)
    const selectWsStmt = ctx.sqlite.prepare<[string], { id: string; updated_at: string }>(
      'SELECT id, updated_at FROM workspaces WHERE id = ?'
    )
    const upsertWsStmt = ctx.sqlite.prepare(
      `INSERT INTO workspaces (
        id, name, color, icon, context, no_ai, is_default, archived, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        color = excluded.color,
        icon = excluded.icon,
        context = excluded.context,
        no_ai = excluded.no_ai,
        archived = excluded.archived,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at`
    )

    for (const ws of payload.data.workspaces) {
      const incomingId = String(ws.id ?? '')
      if (!incomingId) continue

      const incomingIsDefault = Number(ws.is_default ?? 0) === 1
      if (incomingIsDefault && incomingId !== localDefaultWs.id) {
        workspaceIdRemap.set(incomingId, localDefaultWs.id)
        continue
      }

      const existing = selectWsStmt.get(incomingId)
      const incomingUpdatedAt = String(ws.updated_at ?? ws.created_at ?? now)

      if (existing) {
        if (strategy === 'keep_local') continue
        if (strategy === 'keep_newer' && existing.updated_at >= incomingUpdatedAt) continue
      }

      upsertWsStmt.run(
        incomingId,
        String(ws.name ?? 'Workspace'),
        String(ws.color ?? '#007AFF'),
        String(ws.icon ?? 'folder'),
        String(ws.context ?? ''),
        Number(ws.no_ai ?? 0) ? 1 : 0,
        Number(ws.archived ?? 0) ? 1 : 0,
        Number(ws.sort_order ?? 0),
        String(ws.created_at ?? now),
        incomingUpdatedAt
      )
      if (!existing) importedWorkspaces++
    }

    // 2. Merge Captures
    if (Array.isArray(payload.data.captures)) {
      const insertCaptureStmt = ctx.sqlite.prepare(
        `INSERT OR IGNORE INTO captures (
          id, raw_text, workspace_hint_id, status, draft_payload, created_at, parsed_at, error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const cap of payload.data.captures) {
        const capId = String(cap.id ?? '')
        if (!capId) continue
        const rawHint = typeof cap.workspace_hint_id === 'string' ? cap.workspace_hint_id : null
        const mappedHint = rawHint ? (workspaceIdRemap.get(rawHint) ?? rawHint) : null
        insertCaptureStmt.run(
          capId,
          String(cap.raw_text ?? ''),
          mappedHint,
          String(cap.status ?? 'parsed'),
          typeof cap.draft_payload === 'string' ? cap.draft_payload : null,
          String(cap.created_at ?? now),
          typeof cap.parsed_at === 'string' ? cap.parsed_at : null,
          typeof cap.error === 'string' ? cap.error : null
        )
      }
    }

    // 3. Merge Tasks
    const selectTaskStmt = ctx.sqlite.prepare<[string], { id: string; updated_at: string }>(
      'SELECT id, updated_at FROM tasks WHERE id = ?'
    )
    const upsertTaskStmt = ctx.sqlite.prepare(
      `INSERT INTO tasks (
        id, workspace_id, title, description, due_date, due_time, duration_minutes,
        priority, status, needs_review, review_reason, confidence, source_capture_id,
        google_event_id, sync_to_calendar, completed_at, deleted_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        title = excluded.title,
        description = excluded.description,
        due_date = excluded.due_date,
        due_time = excluded.due_time,
        duration_minutes = excluded.duration_minutes,
        priority = excluded.priority,
        status = excluded.status,
        needs_review = excluded.needs_review,
        review_reason = excluded.review_reason,
        confidence = excluded.confidence,
        completed_at = excluded.completed_at,
        deleted_at = excluded.deleted_at,
        updated_at = excluded.updated_at`
    )

    const touchedTaskIds = new Set<string>()

    for (const t of payload.data.tasks) {
      const taskId = String(t.id ?? '')
      if (!taskId) continue

      const existing = selectTaskStmt.get(taskId)
      const incomingUpdatedAt = String(t.updated_at ?? t.created_at ?? now)

      if (existing) {
        if (strategy === 'keep_local') {
          skippedTasks++
          continue
        }
        if (strategy === 'keep_newer' && existing.updated_at >= incomingUpdatedAt) {
          skippedTasks++
          continue
        }
      }

      const rawWsId = String(t.workspace_id ?? localDefaultWs.id)
      const mappedWsId = workspaceIdRemap.get(rawWsId) ?? rawWsId
      const wsExists = selectWsStmt.get(mappedWsId)
      const finalWsId = wsExists ? mappedWsId : localDefaultWs.id

      upsertTaskStmt.run(
        taskId,
        finalWsId,
        String(t.title ?? 'Công việc'),
        String(t.description ?? ''),
        typeof t.due_date === 'string' ? t.due_date : null,
        typeof t.due_time === 'string' ? t.due_time : null,
        typeof t.duration_minutes === 'number' ? t.duration_minutes : null,
        String(t.priority ?? 'medium'),
        String(t.status ?? 'todo'),
        Number(t.needs_review ?? 0) ? 1 : 0,
        typeof t.review_reason === 'string' ? t.review_reason : null,
        typeof t.confidence === 'number' ? t.confidence : null,
        typeof t.source_capture_id === 'string' ? t.source_capture_id : null,
        typeof t.google_event_id === 'string' ? t.google_event_id : null,
        Number(t.sync_to_calendar ?? 0) ? 1 : 0,
        typeof t.completed_at === 'string' ? t.completed_at : null,
        typeof t.deleted_at === 'string' ? t.deleted_at : null,
        String(t.created_at ?? now),
        incomingUpdatedAt
      )

      touchedTaskIds.add(taskId)
      if (existing) updatedTasks++
      else importedTasks++
    }

    // 4. Merge Subtasks for touched tasks
    if (Array.isArray(payload.data.subtasks)) {
      const upsertSubStmt = ctx.sqlite.prepare(
        `INSERT INTO subtasks (id, task_id, title, done, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           done = excluded.done,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at`
      )
      for (const st of payload.data.subtasks) {
        const subId = String(st.id ?? '')
        const parentId = String(st.task_id ?? '')
        if (!subId || !touchedTaskIds.has(parentId)) continue
        upsertSubStmt.run(
          subId,
          parentId,
          String(st.title ?? ''),
          Number(st.done ?? 0) ? 1 : 0,
          Number(st.sort_order ?? 0),
          String(st.created_at ?? now),
          String(st.updated_at ?? now)
        )
      }
    }

    // 5. Merge Tags & TaskTags for touched tasks
    const tagIdRemap = new Map<string, string>()
    if (Array.isArray(payload.data.tags)) {
      const insertTag = ctx.sqlite.prepare(
        'INSERT INTO tags (id, name) VALUES (?, ?) ON CONFLICT(name) DO NOTHING'
      )
      const findTagByName = ctx.sqlite.prepare<[string], { id: string }>(
        'SELECT id FROM tags WHERE name = ?'
      )
      for (const tg of payload.data.tags) {
        const incomingTagId = String(tg.id ?? '')
        const tagName = String(tg.name ?? '').trim()
        if (!incomingTagId || !tagName) continue
        insertTag.run(incomingTagId, tagName)
        const actual = findTagByName.get(tagName)
        if (actual) {
          tagIdRemap.set(incomingTagId, actual.id)
        }
      }
    }

    if (Array.isArray(payload.data.task_tags)) {
      const linkTag = ctx.sqlite.prepare(
        'INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)'
      )
      for (const tt of payload.data.task_tags) {
        const taskId = String(tt.task_id ?? '')
        const rawTagId = String(tt.tag_id ?? '')
        if (!touchedTaskIds.has(taskId)) continue
        const actualTagId = tagIdRemap.get(rawTagId) ?? rawTagId
        linkTag.run(taskId, actualTagId)
      }
    }

    // 6. Merge Dictionary
    if (Array.isArray(payload.data.dictionary)) {
      const insertDict = ctx.sqlite.prepare(
        `INSERT INTO dictionary (id, term, meaning, workspace_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           term = excluded.term,
           meaning = excluded.meaning,
           updated_at = excluded.updated_at`
      )
      for (const d of payload.data.dictionary) {
        const dictId = String(d.id ?? '')
        const term = String(d.term ?? '').trim()
        const meaning = String(d.meaning ?? '').trim()
        if (!dictId || !term || !meaning) continue
        const rawWs = typeof d.workspace_id === 'string' ? d.workspace_id : null
        const mappedWs = rawWs ? (workspaceIdRemap.get(rawWs) ?? rawWs) : null
        insertDict.run(
          dictId,
          term,
          meaning,
          mappedWs,
          String(d.created_at ?? now),
          String(d.updated_at ?? now)
        )
        importedDictionary++
      }
    }
  })

  mergeTx()

  return {
    importedWorkspaces,
    importedTasks,
    updatedTasks,
    skippedTasks,
    importedDictionary
  }
}

export class DailyBackupScheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight = false

  constructor(
    private readonly ctx: DatabaseContext,
    private readonly defaultBackupDir: string,
    private readonly onBackupDone?: (result: BackupRunResult) => void
  ) {}

  public async checkAndRunIfDue(now: Date = new Date()): Promise<BackupRunResult | null> {
    if (this.inFlight) return null
    const tz = getSetting(this.ctx, SETTING_KEYS.TIMEZONE) ?? undefined
    if (!isDailyBackupDue(this.ctx, now, tz)) return null

    this.inFlight = true
    try {
      const backupDir = resolveBackupDirectory(this.ctx, this.defaultBackupDir)
      const res = await runSqliteBackup(this.ctx, { backupDir, now })
      this.onBackupDone?.(res)
      return res
    } finally {
      this.inFlight = false
    }
  }

  public start(): void {
    this.stop()
    void this.checkAndRunIfDue()
    this.timer = setInterval(() => {
      void this.checkAndRunIfDue()
    }, 60 * 60 * 1000)
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
