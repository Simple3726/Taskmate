import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import { DEFAULT_TIMEZONE, IPC_CHANNELS, SETTING_KEYS } from '@shared/constants'
import {
  BackupApplyImportJsonPayloadSchema,
  BackupRestorePayloadSchema,
  BriefingGetPayloadSchema,
  CalendarSaveClientConfigPayloadSchema,
  CaptureAnswerQuestionsPayloadSchema,
  CaptureSetHeightPayloadSchema,
  CaptureSetPinnedPayloadSchema,
  CaptureSubmitPayloadSchema,
  CaptureSubmitVoicePayloadSchema,
  CommitExtractedActionsPayloadSchema,
  DictionaryListPayloadSchema,
  DictionaryUpsertPayloadSchema,
  EmptyPayloadSchema,
  EntityIdPayloadSchema,
  ExtractActionsPayloadSchema,
  NaturalLanguageSearchPayloadSchema,
  OpenExternalUrlPayloadSchema,
  ReminderSnoozePayloadSchema,
  SaveApiKeyPayloadSchema,
  SettingsUpdatePayloadSchema,
  SubtaskCreatePayloadSchema,
  SubtaskUpdatePayloadSchema,
  SystemHealthResponseSchema,
  TaskBreakdownPayloadSchema,
  TaskCheckDuplicatesPayloadSchema,
  TaskCreatePayloadSchema,
  TaskListQuerySchema,
  TaskUpdatePayloadSchema,
  TaskViewCountsQuerySchema,
  TestApiKeyPayloadSchema,
  WeeklyReviewGetPayloadSchema,
  WeeklyReviewReschedulePayloadSchema,
  WindowControlPayloadSchema,
  WorkspaceCreatePayloadSchema,
  WorkspaceListPayloadSchema,
  WorkspaceUpdatePayloadSchema,
  type ApplyImportJsonResultDTO,
  type BackupRunResultDTO,
  type BackupSnapshotDTO,
  type CalendarStatusDTO,
  type CalendarSyncRunResultDTO,
  type DailyBriefingDTO,
  type DuplicateCandidateDTO,
  type ExportJsonResultDTO,
  type ExtractActionsResultDTO,
  type NaturalLanguageSearchResultDTO,
  type PickImportJsonResultDTO,
  type SystemHealthResponse,
  type TaskBreakdownResultDTO,
  type VoiceCaptureResultDTO,
  type WeeklyReviewDTO,
  type WorkloadInsightsDTO
} from '@shared/ipc-schemas'
import { getTodayFloatingDate } from '@shared/date-format'
import {
  analyzeWorkloadInsights,
  findDuplicateCandidatesForTitle
} from '@shared/workload-analyzer'
import {
  commitExtractedActionItems,
  extractActionItemsFromDocument
} from '@main/ai/action-extractor'
import { getOrGenerateDailyBriefing } from '@main/ai/daily-briefing'
import { DEFAULT_GEMINI_MODEL } from '@main/ai/gemini-parser'
import { runNaturalLanguageSearch } from '@main/ai/nl-search'
import { generateTaskBreakdown } from '@main/ai/task-breakdown'
import type { TaskParser } from '@main/ai/types'
import { submitVoiceCapture } from '@main/ai/voice-parser'
import { generateWeeklyReview, rescheduleTasksBatch } from '@main/ai/weekly-review'
import {
  applyJsonImportMerge,
  listBackupSnapshots,
  previewJsonImportFile,
  resolveBackupDirectory,
  restoreDatabaseFromSnapshot,
  runSqliteBackup,
  writeSafeJsonExportToFile
} from '@main/backup/backup-service'
import {
  type CalendarSyncWorker,
  fetchTodayGoogleCalendarEvents,
  getCalendarStatus,
  processCalendarSyncQueue,
  reconcileTaskCalendarSync,
  resolveEffectiveGoogleOAuthClient
} from '@main/calendar/calendar-sync'
import {
  disconnectGoogleCalendarTokens,
  parseGoogleDesktopCredentialsJson,
  runLoopbackGoogleOAuth
} from '@main/calendar/google-oauth'
import { submitQuickCapture } from '@main/capture/capture-service'
import type { InboxAutoRetryQueue } from '@main/capture/inbox-queue'
import {
  answerCaptureQuestions,
  convertCaptureToManualTask,
  deleteInboxCapture,
  retryAllRetryableInboxCaptures,
  retryCaptureWithAi,
  skipCaptureQuestionsAndCommit
} from '@main/capture/inbox-service'
import { getDatabaseHealth, type DatabaseContext } from '@main/db/connection'
import { listInboxCaptures } from '@main/db/repositories/capture-repo'
import {
  deleteDictionaryEntry,
  listDictionaryEntries,
  upsertDictionaryEntry
} from '@main/db/repositories/dictionary-repo'
import { getSetting, setSetting } from '@main/db/repositories/settings-repo'
import {
  createSubtask,
  createTask,
  deleteSubtask,
  dismissTaskReview,
  getTaskById,
  getViewCounts,
  listAllTags,
  listTasks,
  restoreTask,
  softDeleteTask,
  toggleTaskDone,
  undoCaptureTasks,
  updateSubtask,
  updateTask
} from '@main/db/repositories/task-repo'
import {
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  updateWorkspace
} from '@main/db/repositories/workspace-repo'
import {
  completeTaskFromReminder,
  dismissTaskReminder,
  type ReminderScheduler,
  snoozeTaskReminder
} from '@main/reminders/reminder-service'
import type { DpapiSecretStore } from '@main/secrets/secret-store'
import {
  getAppSettings,
  resolveEffectiveGeminiApiKey,
  testGeminiConnection,
  updateAppSettings
} from '@main/settings/settings-service'
import type { AppWindowManager } from '@main/windows'

export function registerValidatedHandler<TSchema extends z.ZodTypeAny, TResult>(
  channel: string,
  schema: TSchema,
  handler: (event: IpcMainInvokeEvent, payload: z.output<TSchema>) => Promise<TResult> | TResult
): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, async (event, rawPayload) => {
    const validatedPayload = schema.parse(rawPayload)
    return await handler(event, validatedPayload)
  })
}

export interface RegisterIpcOptions {
  windowManager?: AppWindowManager
  taskParser?: TaskParser
  inboxQueue?: InboxAutoRetryQueue
  secretStore?: DpapiSecretStore
  defaultBackupDir?: string
  reminderScheduler?: ReminderScheduler
  calendarWorker?: CalendarSyncWorker
}

export function registerIpcHandlers(
  dbCtx: DatabaseContext,
  options: RegisterIpcOptions = {}
): void {
  const {
    windowManager,
    taskParser,
    inboxQueue,
    secretStore,
    reminderScheduler,
    calendarWorker
  } = options
  const defaultBackupDir = options.defaultBackupDir ?? join(app.getPath('userData'), 'backups')
  const notifyDataChanged = () => {
    windowManager?.broadcastDataChanged()
  }
  const syncTaskSideEffects = (taskId: string) => {
    reconcileTaskCalendarSync(dbCtx, taskId)
    void calendarWorker?.triggerNow()
    reminderScheduler?.recalculateAndCheckNow()
  }
  const notifyCommittedIfAny = (captureId: string, createdTasks: { title: string }[]) => {
    if (createdTasks.length > 0) {
      windowManager?.broadcastCaptureCommitted({
        captureId,
        taskCount: createdTasks.length,
        firstTitle: createdTasks[0]?.title ?? 'Công việc mới'
      })
    }
  }

  // ---------------- SYSTEM & WINDOW ----------------
  registerValidatedHandler(
    IPC_CHANNELS.SYSTEM_HEALTH,
    EmptyPayloadSchema,
    (): SystemHealthResponse => {
      const dbHealth = getDatabaseHealth(dbCtx)
      return SystemHealthResponseSchema.parse({
        appVersion: app.getVersion(),
        platform: process.platform,
        timezone: DEFAULT_TIMEZONE,
        sqliteVersion: dbHealth.sqliteVersion,
        journalMode: dbHealth.journalMode,
        foreignKeysEnabled: dbHealth.foreignKeysEnabled,
        defaultWorkspaceName: dbHealth.defaultWorkspaceName
      })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.WINDOW_CONTROL,
    WindowControlPayloadSchema,
    (event, { action }) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return

      switch (action) {
        case 'minimize':
          win.minimize()
          break
        case 'toggle-maximize':
          if (win.isMaximized()) {
            win.unmaximize()
          } else {
            win.maximize()
          }
          break
        case 'close':
          win.destroy()
          break
      }
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
    OpenExternalUrlPayloadSchema,
    async (_event, { url }) => {
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Blocked unsafe external URL protocol')
      }
      await shell.openExternal(parsed.toString())
    }
  )

  // ---------------- WORKSPACES ----------------
  registerValidatedHandler(
    IPC_CHANNELS.WORKSPACE_LIST,
    WorkspaceListPayloadSchema,
    (_event, payload) => listWorkspaces(dbCtx, { includeArchived: payload.includeArchived })
  )

  registerValidatedHandler(
    IPC_CHANNELS.WORKSPACE_CREATE,
    WorkspaceCreatePayloadSchema,
    (_event, payload) => {
      const res = createWorkspace(dbCtx, payload)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.WORKSPACE_UPDATE,
    WorkspaceUpdatePayloadSchema,
    (_event, payload) => {
      const res = updateWorkspace(dbCtx, payload)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.WORKSPACE_DELETE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      deleteWorkspace(dbCtx, id)
      notifyDataChanged()
    }
  )

  // ---------------- TASKS & TAGS ----------------
  registerValidatedHandler(IPC_CHANNELS.TASK_LIST, TaskListQuerySchema, (_event, query) =>
    listTasks(dbCtx, query)
  )

  registerValidatedHandler(IPC_CHANNELS.TASK_GET, EntityIdPayloadSchema, (_event, { id }) =>
    getTaskById(dbCtx, id)
  )

  registerValidatedHandler(IPC_CHANNELS.TASK_CREATE, TaskCreatePayloadSchema, (_event, payload) => {
    const res = createTask(dbCtx, payload)
    syncTaskSideEffects(res.id)
    notifyDataChanged()
    return res
  })

  registerValidatedHandler(IPC_CHANNELS.TASK_UPDATE, TaskUpdatePayloadSchema, (_event, payload) => {
    const res = updateTask(dbCtx, payload)
    syncTaskSideEffects(res.id)
    notifyDataChanged()
    return res
  })

  registerValidatedHandler(
    IPC_CHANNELS.TASK_TOGGLE_DONE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const res = toggleTaskDone(dbCtx, id)
      syncTaskSideEffects(res.id)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.TASK_DISMISS_REVIEW,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const res = dismissTaskReview(dbCtx, id)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.TASK_SOFT_DELETE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      softDeleteTask(dbCtx, id)
      syncTaskSideEffects(id)
      notifyDataChanged()
    }
  )

  registerValidatedHandler(IPC_CHANNELS.TASK_RESTORE, EntityIdPayloadSchema, (_event, { id }) => {
    const res = restoreTask(dbCtx, id)
    syncTaskSideEffects(res.id)
    notifyDataChanged()
    return res
  })

  registerValidatedHandler(
    IPC_CHANNELS.TASK_VIEW_COUNTS,
    TaskViewCountsQuerySchema,
    (_event, query) => getViewCounts(dbCtx, query.todayDate)
  )

  registerValidatedHandler(IPC_CHANNELS.TAG_LIST, EmptyPayloadSchema, () => listAllTags(dbCtx))

  // ---------------- SUBTASKS ----------------
  registerValidatedHandler(
    IPC_CHANNELS.SUBTASK_CREATE,
    SubtaskCreatePayloadSchema,
    (_event, payload) => {
      const res = createSubtask(dbCtx, payload)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.SUBTASK_UPDATE,
    SubtaskUpdatePayloadSchema,
    (_event, payload) => {
      const res = updateSubtask(dbCtx, payload)
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.SUBTASK_DELETE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const res = deleteSubtask(dbCtx, id)
      notifyDataChanged()
      return res
    }
  )

  // ---------------- QUICK-CAPTURE SPOTLIGHT ----------------
  registerValidatedHandler(IPC_CHANNELS.CAPTURE_OPEN_WINDOW, EmptyPayloadSchema, () => {
    windowManager?.showCaptureSpotlight()
  })

  registerValidatedHandler(IPC_CHANNELS.CAPTURE_HIDE_WINDOW, EmptyPayloadSchema, () => {
    windowManager?.hideCaptureSpotlight()
  })

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_SET_PINNED,
    CaptureSetPinnedPayloadSchema,
    (_event, { pinned }) => {
      windowManager?.setCapturePinned(pinned)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_SET_HEIGHT,
    CaptureSetHeightPayloadSchema,
    (_event, { height }) => {
      windowManager?.setCaptureHeight(height)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_SUBMIT,
    CaptureSubmitPayloadSchema,
    async (_event, payload) => {
      const result = await submitQuickCapture(dbCtx, payload, { taskParser })
      if (result.createdTasks.length > 0) {
        reminderScheduler?.recalculateAndCheckNow()
      }
      notifyDataChanged()

      if (result.createdTasks.length > 0) {
        windowManager?.broadcastCaptureCommitted({
          captureId: result.capture.id,
          taskCount: result.createdTasks.length,
          firstTitle: result.createdTasks[0]?.title ?? 'Công việc mới'
        })
      }

      return result
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_UNDO,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const deletedCount = undoCaptureTasks(dbCtx, id)
      reminderScheduler?.recalculateAndCheckNow()
      notifyDataChanged()
      return { deletedCount }
    }
  )

  registerValidatedHandler(IPC_CHANNELS.CAPTURE_LIST_INBOX, EmptyPayloadSchema, () =>
    listInboxCaptures(dbCtx)
  )

  // ---------------- ASK-BACK & INBOX ACTIONS (FR-06, FR-07) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_ANSWER_QUESTIONS,
    CaptureAnswerQuestionsPayloadSchema,
    async (_event, payload) => {
      const result = await answerCaptureQuestions(dbCtx, payload, { taskParser })
      notifyDataChanged()
      notifyCommittedIfAny(result.capture.id, result.createdTasks)
      return result
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_SKIP_QUESTIONS,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const result = skipCaptureQuestionsAndCommit(dbCtx, id)
      notifyDataChanged()
      notifyCommittedIfAny(result.capture.id, result.createdTasks)
      return result
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.INBOX_RETRY_ONE,
    EntityIdPayloadSchema,
    async (_event, { id }) => {
      const result = await retryCaptureWithAi(dbCtx, id, { taskParser })
      notifyDataChanged()
      notifyCommittedIfAny(result.capture.id, result.createdTasks)
      return result
    }
  )

  registerValidatedHandler(IPC_CHANNELS.INBOX_RETRY_ALL, EmptyPayloadSchema, async () => {
    const summary = await retryAllRetryableInboxCaptures(dbCtx, {
      taskParser,
      onItemProcessed: (res) => {
        notifyDataChanged()
        notifyCommittedIfAny(res.capture.id, res.createdTasks)
      }
    })
    notifyDataChanged()
    return summary
  })

  registerValidatedHandler(
    IPC_CHANNELS.INBOX_CONVERT_MANUAL,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      const result = convertCaptureToManualTask(dbCtx, id)
      notifyDataChanged()
      notifyCommittedIfAny(result.capture.id, result.createdTasks)
      return result
    }
  )

  registerValidatedHandler(IPC_CHANNELS.INBOX_DELETE, EntityIdPayloadSchema, (_event, { id }) => {
    deleteInboxCapture(dbCtx, id)
    notifyDataChanged()
  })

  registerValidatedHandler(IPC_CHANNELS.INBOX_NETWORK_ONLINE, EmptyPayloadSchema, () => {
    void inboxQueue?.processPendingQueue()
    void calendarWorker?.triggerNow(true)
  })

  // ---------------- SETTINGS & DPAPI SECRETS (FR-10) ----------------
  registerValidatedHandler(IPC_CHANNELS.SETTINGS_GET, EmptyPayloadSchema, () => {
    if (!secretStore) {
      throw new Error('Secret store chưa được khởi tạo')
    }
    return getAppSettings(dbCtx, secretStore, defaultBackupDir)
  })

  registerValidatedHandler(
    IPC_CHANNELS.SETTINGS_UPDATE,
    SettingsUpdatePayloadSchema,
    (_event, payload) => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      if (payload.quickCaptureShortcut !== undefined && windowManager) {
        const registered = windowManager.tryRegisterCustomShortcut(payload.quickCaptureShortcut)
        if (!registered) {
          throw new Error(
            `Không thể đăng ký phím tắt "${payload.quickCaptureShortcut}". Vui lòng kiểm tra cú pháp (VD: Ctrl+Shift+Space, Alt+Q) hoặc chọn tổ hợp khác.`
          )
        }
      }
      updateAppSettings(dbCtx, payload, {
        onShortcutChanged: () => {
          windowManager?.refreshTrayMenu()
        },
        onAutoLaunchChanged: (enabled) => {
          if (app.isPackaged) {
            try {
              app.setLoginItemSettings({ openAtLogin: enabled })
            } catch {
              // Ignore OS login item error in restricted environments
            }
          }
          windowManager?.refreshTrayMenu()
        }
      })
      reminderScheduler?.recalculateAndCheckNow()
      notifyDataChanged()
      return getAppSettings(dbCtx, secretStore, defaultBackupDir)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.SETTINGS_SAVE_API_KEY,
    SaveApiKeyPayloadSchema,
    (_event, { apiKey }) => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      secretStore.setSecret('gemini_api_key', apiKey.trim())
      notifyDataChanged()
      return getAppSettings(dbCtx, secretStore, defaultBackupDir)
    }
  )

  registerValidatedHandler(IPC_CHANNELS.SETTINGS_DELETE_API_KEY, EmptyPayloadSchema, () => {
    if (!secretStore) {
      throw new Error('Secret store chưa được khởi tạo')
    }
    secretStore.deleteSecret('gemini_api_key')
    notifyDataChanged()
    return getAppSettings(dbCtx, secretStore, defaultBackupDir)
  })

  registerValidatedHandler(
    IPC_CHANNELS.SETTINGS_TEST_API_KEY,
    TestApiKeyPayloadSchema,
    async (_event, payload) => {
      const effectiveKey =
        payload.apiKey?.trim() ||
        (secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null)
      const model =
        payload.model?.trim() ||
        getSetting(dbCtx, SETTING_KEYS.GEMINI_MODEL) ||
        DEFAULT_GEMINI_MODEL

      return await testGeminiConnection({ apiKey: effectiveKey, model })
    }
  )

  // ---------------- BACKUP & EXPORT JSON (FR-08) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_RUN_NOW,
    EmptyPayloadSchema,
    async (): Promise<BackupRunResultDTO> => {
      const backupDir = resolveBackupDirectory(dbCtx, defaultBackupDir)
      const res = await runSqliteBackup(dbCtx, { backupDir })
      notifyDataChanged()
      return {
        filePath: res.filePath,
        fileName: res.fileName,
        createdAt: res.createdAt,
        prunedCount: res.prunedFiles.length
      }
    }
  )

  registerValidatedHandler(IPC_CHANNELS.BACKUP_OPEN_FOLDER, EmptyPayloadSchema, async () => {
    const backupDir = resolveBackupDirectory(dbCtx, defaultBackupDir)
    mkdirSync(backupDir, { recursive: true })
    await shell.openPath(backupDir)
  })

  registerValidatedHandler(IPC_CHANNELS.BACKUP_PICK_FOLDER, EmptyPayloadSchema, async (event) => {
    const ownerWin = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const dialogResult = ownerWin
      ? await dialog.showOpenDialog(ownerWin, {
          title: 'Chọn thư mục sao lưu Taskmate (hỗ trợ OneDrive / Google Drive)',
          properties: ['openDirectory', 'createDirectory']
        })
      : await dialog.showOpenDialog({
          title: 'Chọn thư mục sao lưu Taskmate (hỗ trợ OneDrive / Google Drive)',
          properties: ['openDirectory', 'createDirectory']
        })

    if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
      return null
    }
    const chosenDir = dialogResult.filePaths[0]
    if (!chosenDir) return null

    updateAppSettings(dbCtx, { backupDir: chosenDir })
    notifyDataChanged()
    return chosenDir
  })

  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_EXPORT_JSON,
    EmptyPayloadSchema,
    async (event): Promise<ExportJsonResultDTO> => {
      const ownerWin = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15)
      const defaultPath = join(app.getPath('documents'), `taskmate-export-${stamp}.json`)

      const saveResult = ownerWin
        ? await dialog.showSaveDialog(ownerWin, {
            title: 'Xuất toàn bộ dữ liệu Taskmate sang JSON',
            defaultPath,
            filters: [{ name: 'JSON Files', extensions: ['json'] }]
          })
        : await dialog.showSaveDialog({
            title: 'Xuất toàn bộ dữ liệu Taskmate sang JSON',
            defaultPath,
            filters: [{ name: 'JSON Files', extensions: ['json'] }]
          })

      if (saveResult.canceled || !saveResult.filePath) {
        return { canceled: true }
      }

      const exported = writeSafeJsonExportToFile(dbCtx, saveResult.filePath, app.getVersion())
      return {
        canceled: false,
        filePath: saveResult.filePath,
        taskCount: exported.data.tasks.length
      }
    }
  )

  // ---------------- V0.2 BACKUP RESTORE & IMPORT JSON MERGE (FR-08b) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_LIST_SNAPSHOTS,
    EmptyPayloadSchema,
    (): BackupSnapshotDTO[] => {
      const backupDir = resolveBackupDirectory(dbCtx, defaultBackupDir)
      return listBackupSnapshots(backupDir)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_RESTORE_SNAPSHOT,
    BackupRestorePayloadSchema,
    async (_event, { filePath }) => {
      const backupDir = resolveBackupDirectory(dbCtx, defaultBackupDir)
      return await restoreDatabaseFromSnapshot(dbCtx, filePath, {
        backupDir,
        onRestart: () => {
          app.relaunch()
          if (windowManager) {
            windowManager.quitApplication()
          } else {
            app.exit(0)
          }
        }
      })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_PICK_IMPORT_JSON,
    EmptyPayloadSchema,
    async (event): Promise<PickImportJsonResultDTO> => {
      const ownerWin = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const openRes = ownerWin
        ? await dialog.showOpenDialog(ownerWin, {
            title: 'Chọn file JSON xuất từ Taskmate để nhập (Merge)',
            properties: ['openFile'],
            filters: [{ name: 'JSON Files', extensions: ['json'] }]
          })
        : await dialog.showOpenDialog({
            title: 'Chọn file JSON xuất từ Taskmate để nhập (Merge)',
            properties: ['openFile'],
            filters: [{ name: 'JSON Files', extensions: ['json'] }]
          })

      if (openRes.canceled || openRes.filePaths.length === 0 || !openRes.filePaths[0]) {
        return { canceled: true }
      }

      const preview = previewJsonImportFile(dbCtx, openRes.filePaths[0])
      return {
        canceled: false,
        preview
      }
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.BACKUP_APPLY_IMPORT_JSON,
    BackupApplyImportJsonPayloadSchema,
    (_event, { filePath, strategy }): ApplyImportJsonResultDTO => {
      const res = applyJsonImportMerge(dbCtx, filePath, strategy)
      reminderScheduler?.recalculateAndCheckNow()
      notifyDataChanged()
      return res
    }
  )

  // ---------------- V0.2 PERSONAL DICTIONARY (FR-14) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.DICTIONARY_LIST,
    DictionaryListPayloadSchema,
    (_event, payload) => listDictionaryEntries(dbCtx, payload.workspaceId)
  )

  registerValidatedHandler(
    IPC_CHANNELS.DICTIONARY_UPSERT,
    DictionaryUpsertPayloadSchema,
    (_event, payload) => {
      const saved = upsertDictionaryEntry(dbCtx, payload)
      notifyDataChanged()
      return saved
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.DICTIONARY_DELETE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      deleteDictionaryEntry(dbCtx, id)
      notifyDataChanged()
    }
  )

  // ---------------- V0.2 REMINDERS (FR-12) ----------------
  registerValidatedHandler(IPC_CHANNELS.REMINDER_GET_CURRENT, EmptyPayloadSchema, () => {
    return reminderScheduler?.getCurrentReminder() ?? null
  })

  registerValidatedHandler(
    IPC_CHANNELS.REMINDER_COMPLETE,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      completeTaskFromReminder(dbCtx, id)
      syncTaskSideEffects(id)
      notifyDataChanged()
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.REMINDER_SNOOZE,
    ReminderSnoozePayloadSchema,
    (_event, { taskId, preset }) => {
      snoozeTaskReminder(dbCtx, taskId, preset)
      reminderScheduler?.recalculateAndCheckNow()
      notifyDataChanged()
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.REMINDER_DISMISS,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      dismissTaskReminder(dbCtx, id)
      reminderScheduler?.recalculateAndCheckNow()
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.REMINDER_OPEN_TASK,
    EntityIdPayloadSchema,
    (_event, { id }) => {
      dismissTaskReminder(dbCtx, id)
      reminderScheduler?.recalculateAndCheckNow()
      windowManager?.openOrFocusMainWindowForTask(id)
    }
  )

  // ---------------- V0.2 DAILY BRIEFING (FR-13) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.BRIEFING_GET,
    BriefingGetPayloadSchema,
    async (_event, { forceRefresh }): Promise<DailyBriefingDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      return await getOrGenerateDailyBriefing(dbCtx, {
        forceRefresh,
        apiKey,
        fetchCalendarEvents: secretStore
          ? (todayDate, timeZone) =>
              fetchTodayGoogleCalendarEvents({
                ctx: dbCtx,
                secretStore,
                todayDate,
                timeZone
              })
          : undefined
      })
    }
  )

  // ---------------- V0.2 GOOGLE CALENDAR OAUTH PKCE & SYNC (FR-11) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_GET_STATUS,
    EmptyPayloadSchema,
    (): CalendarStatusDTO => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      return getCalendarStatus(dbCtx, secretStore)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_SAVE_CLIENT_CONFIG,
    CalendarSaveClientConfigPayloadSchema,
    (_event, { clientId, clientSecret }): CalendarStatusDTO => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      setSetting(dbCtx, SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID, clientId.trim())
      if (clientSecret !== undefined) {
        const cleanSecret = clientSecret.trim()
        if (cleanSecret.length > 0) {
          secretStore.setSecret('google_oauth_client_secret', cleanSecret)
        } else {
          secretStore.deleteSecret('google_oauth_client_secret')
        }
      }
      notifyDataChanged()
      return getCalendarStatus(dbCtx, secretStore)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_IMPORT_CREDENTIALS_FILE,
    EmptyPayloadSchema,
    async (event): Promise<{ canceled: boolean; status?: CalendarStatusDTO }> => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      const ownerWin = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const openRes = ownerWin
        ? await dialog.showOpenDialog(ownerWin, {
            title: 'Chọn file credentials.json (OAuth Desktop App) tải từ Google Cloud Console',
            properties: ['openFile'],
            filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }]
          })
        : await dialog.showOpenDialog({
            title: 'Chọn file credentials.json (OAuth Desktop App) tải từ Google Cloud Console',
            properties: ['openFile'],
            filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }]
          })

      if (openRes.canceled || openRes.filePaths.length === 0 || !openRes.filePaths[0]) {
        return { canceled: true }
      }

      const rawJson = readFileSync(openRes.filePaths[0], 'utf-8')
      const { clientId, clientSecret } = parseGoogleDesktopCredentialsJson(rawJson)

      setSetting(dbCtx, SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID, clientId)
      if (clientSecret) {
        secretStore.setSecret('google_oauth_client_secret', clientSecret)
      } else {
        secretStore.deleteSecret('google_oauth_client_secret')
      }

      notifyDataChanged()
      return {
        canceled: false,
        status: getCalendarStatus(dbCtx, secretStore)
      }
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_CLEAR_CUSTOM_CONFIG,
    EmptyPayloadSchema,
    (): CalendarStatusDTO => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      setSetting(dbCtx, SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID, '')
      secretStore.deleteSecret('google_oauth_client_secret')
      notifyDataChanged()
      return getCalendarStatus(dbCtx, secretStore)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_CONNECT,
    EmptyPayloadSchema,
    async (): Promise<CalendarStatusDTO> => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      const resolved = resolveEffectiveGoogleOAuthClient(dbCtx, secretStore)
      if (!resolved.clientId) {
        throw new Error(
          'Chưa có Google OAuth Client ID mặc định hoặc tùy chỉnh. Vui lòng nhập trong mục Cấu hình nâng cao.'
        )
      }

      await runLoopbackGoogleOAuth({
        clientId: resolved.clientId,
        clientSecret: resolved.clientSecret,
        secretStore,
        openExternalUrl: async (url) => {
          await shell.openExternal(url)
        }
      })

      void calendarWorker?.triggerNow(true)
      notifyDataChanged()
      return getCalendarStatus(dbCtx, secretStore)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_DISCONNECT,
    EmptyPayloadSchema,
    (): CalendarStatusDTO => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      disconnectGoogleCalendarTokens(secretStore)
      notifyDataChanged()
      return getCalendarStatus(dbCtx, secretStore)
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CALENDAR_SYNC_NOW,
    EmptyPayloadSchema,
    async (): Promise<CalendarSyncRunResultDTO> => {
      if (!secretStore) {
        throw new Error('Secret store chưa được khởi tạo')
      }
      const res = calendarWorker
        ? await calendarWorker.triggerNow(true)
        : await processCalendarSyncQueue(dbCtx, {
            secretStore,
            ignoreRetrySchedule: true
          })
      notifyDataChanged()
      return res
    }
  )

  // ---------------- V0.3 AI POWER FEATURES (FR-15..FR-20) ----------------
  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_SUBMIT_VOICE,
    CaptureSubmitVoicePayloadSchema,
    async (_event, payload): Promise<VoiceCaptureResultDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      const result = await submitVoiceCapture(dbCtx, payload, { apiKey })
      if (result.createdTasks.length > 0) {
        reminderScheduler?.recalculateAndCheckNow()
      }
      notifyDataChanged()
      notifyCommittedIfAny(result.capture.id, result.createdTasks)
      return result
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.TASK_BREAKDOWN_AI,
    TaskBreakdownPayloadSchema,
    async (_event, { taskId }): Promise<TaskBreakdownResultDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      return await generateTaskBreakdown(dbCtx, taskId, { apiKey })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_EXTRACT_ACTIONS,
    ExtractActionsPayloadSchema,
    async (_event, payload): Promise<ExtractActionsResultDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      const res = await extractActionItemsFromDocument(dbCtx, payload, { apiKey })
      notifyDataChanged()
      return res
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.CAPTURE_COMMIT_EXTRACTED_ACTIONS,
    CommitExtractedActionsPayloadSchema,
    (_event, payload) => {
      const created = commitExtractedActionItems(dbCtx, payload)
      for (const t of created) {
        syncTaskSideEffects(t.id)
      }
      notifyDataChanged()
      notifyCommittedIfAny(payload.captureId, created)
      return created
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.WEEKLY_REVIEW_GET,
    WeeklyReviewGetPayloadSchema,
    async (): Promise<WeeklyReviewDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      return await generateWeeklyReview(dbCtx, { apiKey })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.WEEKLY_REVIEW_RESCHEDULE_OVERDUE,
    WeeklyReviewReschedulePayloadSchema,
    (_event, { taskIds, targetDate }) => {
      const updated = rescheduleTasksBatch(dbCtx, taskIds, targetDate)
      for (const t of updated) {
        syncTaskSideEffects(t.id)
      }
      notifyDataChanged()
      return updated
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.TASK_WORKLOAD_INSIGHTS,
    EmptyPayloadSchema,
    (): WorkloadInsightsDTO => {
      const tz = getSetting(dbCtx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
      const todayDate = getTodayFloatingDate(new Date(), tz)
      const openTasks = listTasks(dbCtx, {
        view: 'all',
        includeDone: false,
        sortBy: 'deadline',
        todayDate
      })
      return analyzeWorkloadInsights(openTasks, { todayDate })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.TASK_CHECK_DUPLICATES,
    TaskCheckDuplicatesPayloadSchema,
    (_event, payload): DuplicateCandidateDTO[] => {
      const openTasks = listTasks(dbCtx, {
        view: 'all',
        includeDone: false,
        sortBy: 'deadline'
      })
      return findDuplicateCandidatesForTitle(payload.title, openTasks, {
        workspaceId: payload.workspaceId,
        excludeTaskId: payload.excludeTaskId
      })
    }
  )

  registerValidatedHandler(
    IPC_CHANNELS.SEARCH_NATURAL_LANGUAGE,
    NaturalLanguageSearchPayloadSchema,
    async (_event, { query }): Promise<NaturalLanguageSearchResultDTO> => {
      const apiKey = secretStore ? resolveEffectiveGeminiApiKey(secretStore).key : null
      return await runNaturalLanguageSearch(dbCtx, query, { apiKey })
    }
  )
}
