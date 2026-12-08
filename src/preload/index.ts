import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/constants'
import type {
  AnswerDraftResultDTO,
  ApplyImportJsonResultDTO,
  AppSettingsDTO,
  BackupRunResultDTO,
  BackupSnapshotDTO,
  BatchRetrySummaryDTO,
  CalendarSaveClientConfigPayload,
  CalendarStatusDTO,
  CalendarSyncRunResultDTO,
  CaptureAnswerQuestionsPayload,
  CaptureCommittedEventDTO,
  CaptureDTO,
  CaptureSubmitPayload,
  CaptureSubmitResultDTO,
  CaptureSubmitVoicePayload,
  CommitExtractedActionsPayload,
  DailyBriefingDTO,
  DictionaryEntryItemDTO,
  DictionaryUpsertPayload,
  DueReminderDTO,
  DuplicateCandidateDTO,
  ExportJsonResultDTO,
  ExtractActionsPayload,
  ExtractActionsResultDTO,
  ImportConflictStrategyDTO,
  NaturalLanguageSearchResultDTO,
  PickImportJsonResultDTO,
  ReminderSnoozePreset,
  SettingsUpdatePayload,
  SmartViewType,
  SubtaskCreatePayload,
  SubtaskUpdatePayload,
  SystemHealthResponse,
  TaskBreakdownResultDTO,
  TaskCreatePayload,
  TaskDTO,
  TaskListQuery,
  TaskUpdatePayload,
  TestApiKeyPayload,
  TestApiKeyResultDTO,
  ViewCountsDTO,
  VoiceCaptureResultDTO,
  WeeklyReviewDTO,
  WindowControlPayload,
  WorkloadInsightsDTO,
  WorkspaceCreatePayload,
  WorkspaceDTO,
  WorkspaceUpdatePayload
} from '@shared/ipc-schemas'

export interface TaskmateBridgeApi {
  getSystemHealth: () => Promise<SystemHealthResponse>
  controlWindow: (action: WindowControlPayload['action']) => Promise<void>
  openExternalUrl: (url: string) => Promise<void>

  listWorkspaces: (options?: { includeArchived?: boolean }) => Promise<WorkspaceDTO[]>
  createWorkspace: (payload: WorkspaceCreatePayload) => Promise<WorkspaceDTO>
  updateWorkspace: (payload: WorkspaceUpdatePayload) => Promise<WorkspaceDTO>
  deleteWorkspace: (id: string) => Promise<void>

  listTasks: (query: Partial<TaskListQuery>) => Promise<TaskDTO[]>
  getTask: (id: string) => Promise<TaskDTO | null>
  createTask: (payload: Partial<TaskCreatePayload> & { title: string }) => Promise<TaskDTO>
  updateTask: (payload: TaskUpdatePayload) => Promise<TaskDTO>
  toggleTaskDone: (id: string) => Promise<TaskDTO>
  dismissTaskReview: (id: string) => Promise<TaskDTO>
  softDeleteTask: (id: string) => Promise<void>
  restoreTask: (id: string) => Promise<TaskDTO>
  getViewCounts: (todayDate?: string) => Promise<ViewCountsDTO>
  listTags: () => Promise<string[]>

  createSubtask: (payload: SubtaskCreatePayload) => Promise<TaskDTO>
  updateSubtask: (payload: SubtaskUpdatePayload) => Promise<TaskDTO>
  deleteSubtask: (id: string) => Promise<TaskDTO>

  openCaptureWindow: () => Promise<void>
  hideCaptureWindow: () => Promise<void>
  setCapturePinned: (pinned: boolean) => Promise<void>
  setCaptureHeight: (height: number) => Promise<void>
  submitCapture: (payload: CaptureSubmitPayload) => Promise<CaptureSubmitResultDTO>
  undoCapture: (captureId: string) => Promise<{ deletedCount: number }>
  answerCaptureQuestions: (payload: CaptureAnswerQuestionsPayload) => Promise<AnswerDraftResultDTO>
  skipCaptureQuestions: (captureId: string) => Promise<AnswerDraftResultDTO>
  listInboxCaptures: () => Promise<CaptureDTO[]>
  retryInboxCapture: (captureId: string) => Promise<CaptureSubmitResultDTO>
  retryAllInboxCaptures: () => Promise<BatchRetrySummaryDTO>
  convertInboxCaptureToManual: (
    captureId: string
  ) => Promise<{ capture: CaptureDTO; createdTasks: TaskDTO[] }>
  deleteInboxCapture: (captureId: string) => Promise<void>
  notifyNetworkOnline: () => Promise<void>

  getSettings: () => Promise<AppSettingsDTO>
  updateSettings: (payload: SettingsUpdatePayload) => Promise<AppSettingsDTO>
  saveGeminiApiKey: (apiKey: string) => Promise<AppSettingsDTO>
  deleteGeminiApiKey: () => Promise<AppSettingsDTO>
  testGeminiApiKey: (payload?: TestApiKeyPayload) => Promise<TestApiKeyResultDTO>

  runBackupNow: () => Promise<BackupRunResultDTO>
  openBackupFolder: () => Promise<void>
  pickBackupFolder: () => Promise<string | null>
  exportJsonData: () => Promise<ExportJsonResultDTO>
  listBackupSnapshots: () => Promise<BackupSnapshotDTO[]>
  restoreBackupSnapshot: (filePath: string) => Promise<{ preRestoreBackupPath: string }>
  pickImportJsonFile: () => Promise<PickImportJsonResultDTO>
  applyImportJsonMerge: (
    filePath: string,
    strategy: ImportConflictStrategyDTO
  ) => Promise<ApplyImportJsonResultDTO>

  listDictionaryEntries: (workspaceId?: string | null) => Promise<DictionaryEntryItemDTO[]>
  upsertDictionaryEntry: (payload: DictionaryUpsertPayload) => Promise<DictionaryEntryItemDTO>
  deleteDictionaryEntry: (id: string) => Promise<void>

  getCurrentReminder: () => Promise<DueReminderDTO | null>
  completeReminder: (taskId: string) => Promise<void>
  snoozeReminder: (taskId: string, preset: ReminderSnoozePreset) => Promise<void>
  dismissReminder: (taskId: string) => Promise<void>
  openReminderTask: (taskId: string) => Promise<void>

  getDailyBriefing: (forceRefresh?: boolean) => Promise<DailyBriefingDTO>

  getCalendarStatus: () => Promise<CalendarStatusDTO>
  saveCalendarClientConfig: (
    payload: CalendarSaveClientConfigPayload
  ) => Promise<CalendarStatusDTO>
  clearCustomCalendarConfig: () => Promise<CalendarStatusDTO>
  importCalendarCredentialsFile: () => Promise<{ canceled: boolean; status?: CalendarStatusDTO }>
  connectGoogleCalendar: () => Promise<CalendarStatusDTO>
  disconnectGoogleCalendar: () => Promise<CalendarStatusDTO>
  syncGoogleCalendarNow: () => Promise<CalendarSyncRunResultDTO>

  submitVoiceCapture: (payload: CaptureSubmitVoicePayload) => Promise<VoiceCaptureResultDTO>
  breakdownTaskWithAi: (taskId: string) => Promise<TaskBreakdownResultDTO>
  extractActionItems: (payload: ExtractActionsPayload) => Promise<ExtractActionsResultDTO>
  commitExtractedActions: (payload: CommitExtractedActionsPayload) => Promise<TaskDTO[]>
  getWeeklyReview: (forceRefresh?: boolean) => Promise<WeeklyReviewDTO>
  rescheduleTasksToDate: (taskIds: string[], targetDate: string) => Promise<TaskDTO[]>
  getWorkloadInsights: () => Promise<WorkloadInsightsDTO>
  checkTaskDuplicates: (payload: {
    title: string
    workspaceId?: string | null
    excludeTaskId?: string
  }) => Promise<DuplicateCandidateDTO[]>
  searchNaturalLanguage: (query: string) => Promise<NaturalLanguageSearchResultDTO>

  onDataChanged: (callback: () => void) => () => void
  onNavigateView: (callback: (view: SmartViewType) => void) => () => void
  onFocusTask: (callback: (taskId: string) => void) => () => void
  onCaptureFocused: (callback: () => void) => () => void
  onCaptureCommitted: (callback: (payload: CaptureCommittedEventDTO) => void) => () => void
  onReminderPayload: (callback: (payload: DueReminderDTO) => void) => () => void
}

const taskmateApi: TaskmateBridgeApi = {
  getSystemHealth: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_HEALTH),
  controlWindow: (action) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CONTROL, { action }),
  openExternalUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, { url }),

  listWorkspaces: (options) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_LIST, options ?? { includeArchived: false }),
  createWorkspace: (payload) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_CREATE, payload),
  updateWorkspace: (payload) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_UPDATE, payload),
  deleteWorkspace: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_DELETE, { id }),

  listTasks: (query) => ipcRenderer.invoke(IPC_CHANNELS.TASK_LIST, query),
  getTask: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASK_GET, { id }),
  createTask: (payload) => ipcRenderer.invoke(IPC_CHANNELS.TASK_CREATE, payload),
  updateTask: (payload) => ipcRenderer.invoke(IPC_CHANNELS.TASK_UPDATE, payload),
  toggleTaskDone: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASK_TOGGLE_DONE, { id }),
  dismissTaskReview: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASK_DISMISS_REVIEW, { id }),
  softDeleteTask: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASK_SOFT_DELETE, { id }),
  restoreTask: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASK_RESTORE, { id }),
  getViewCounts: (todayDate) =>
    ipcRenderer.invoke(IPC_CHANNELS.TASK_VIEW_COUNTS, todayDate ? { todayDate } : {}),
  listTags: () => ipcRenderer.invoke(IPC_CHANNELS.TAG_LIST),

  createSubtask: (payload) => ipcRenderer.invoke(IPC_CHANNELS.SUBTASK_CREATE, payload),
  updateSubtask: (payload) => ipcRenderer.invoke(IPC_CHANNELS.SUBTASK_UPDATE, payload),
  deleteSubtask: (id) => ipcRenderer.invoke(IPC_CHANNELS.SUBTASK_DELETE, { id }),

  openCaptureWindow: () => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_OPEN_WINDOW),
  hideCaptureWindow: () => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_HIDE_WINDOW),
  setCapturePinned: (pinned) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SET_PINNED, { pinned }),
  setCaptureHeight: (height) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SET_HEIGHT, { height }),
  submitCapture: (payload) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SUBMIT, payload),
  undoCapture: (captureId) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_UNDO, { id: captureId }),
  answerCaptureQuestions: (payload) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_ANSWER_QUESTIONS, payload),
  skipCaptureQuestions: (captureId) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SKIP_QUESTIONS, { id: captureId }),
  listInboxCaptures: () => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_LIST_INBOX),
  retryInboxCapture: (captureId) =>
    ipcRenderer.invoke(IPC_CHANNELS.INBOX_RETRY_ONE, { id: captureId }),
  retryAllInboxCaptures: () => ipcRenderer.invoke(IPC_CHANNELS.INBOX_RETRY_ALL),
  convertInboxCaptureToManual: (captureId) =>
    ipcRenderer.invoke(IPC_CHANNELS.INBOX_CONVERT_MANUAL, { id: captureId }),
  deleteInboxCapture: (captureId) =>
    ipcRenderer.invoke(IPC_CHANNELS.INBOX_DELETE, { id: captureId }),
  notifyNetworkOnline: () => ipcRenderer.invoke(IPC_CHANNELS.INBOX_NETWORK_ONLINE),

  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (payload) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, payload),
  saveGeminiApiKey: (apiKey) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, { apiKey }),
  deleteGeminiApiKey: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_DELETE_API_KEY),
  testGeminiApiKey: (payload) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_TEST_API_KEY, payload ?? {}),

  runBackupNow: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_RUN_NOW),
  openBackupFolder: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_OPEN_FOLDER),
  pickBackupFolder: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_PICK_FOLDER),
  exportJsonData: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_EXPORT_JSON),
  listBackupSnapshots: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_LIST_SNAPSHOTS),
  restoreBackupSnapshot: (filePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.BACKUP_RESTORE_SNAPSHOT, { filePath }),
  pickImportJsonFile: () => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_PICK_IMPORT_JSON),
  applyImportJsonMerge: (filePath, strategy) =>
    ipcRenderer.invoke(IPC_CHANNELS.BACKUP_APPLY_IMPORT_JSON, { filePath, strategy }),

  listDictionaryEntries: (workspaceId) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.DICTIONARY_LIST,
      workspaceId !== undefined ? { workspaceId } : {}
    ),
  upsertDictionaryEntry: (payload) => ipcRenderer.invoke(IPC_CHANNELS.DICTIONARY_UPSERT, payload),
  deleteDictionaryEntry: (id) => ipcRenderer.invoke(IPC_CHANNELS.DICTIONARY_DELETE, { id }),

  getCurrentReminder: () => ipcRenderer.invoke(IPC_CHANNELS.REMINDER_GET_CURRENT),
  completeReminder: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.REMINDER_COMPLETE, { id: taskId }),
  snoozeReminder: (taskId, preset) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMINDER_SNOOZE, { taskId, preset }),
  dismissReminder: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.REMINDER_DISMISS, { id: taskId }),
  openReminderTask: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.REMINDER_OPEN_TASK, { id: taskId }),

  getDailyBriefing: (forceRefresh) =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIEFING_GET, { forceRefresh: Boolean(forceRefresh) }),

  getCalendarStatus: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_GET_STATUS),
  saveCalendarClientConfig: (payload) =>
    ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_SAVE_CLIENT_CONFIG, payload),
  clearCustomCalendarConfig: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_CLEAR_CUSTOM_CONFIG),
  importCalendarCredentialsFile: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_IMPORT_CREDENTIALS_FILE),
  connectGoogleCalendar: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_CONNECT),
  disconnectGoogleCalendar: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_DISCONNECT),
  syncGoogleCalendarNow: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR_SYNC_NOW),

  submitVoiceCapture: (payload) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SUBMIT_VOICE, payload),
  breakdownTaskWithAi: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.TASK_BREAKDOWN_AI, { taskId }),
  extractActionItems: (payload) => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_EXTRACT_ACTIONS, payload),
  commitExtractedActions: (payload) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_COMMIT_EXTRACTED_ACTIONS, payload),
  getWeeklyReview: (forceRefresh) =>
    ipcRenderer.invoke(IPC_CHANNELS.WEEKLY_REVIEW_GET, { forceRefresh: Boolean(forceRefresh) }),
  rescheduleTasksToDate: (taskIds, targetDate) =>
    ipcRenderer.invoke(IPC_CHANNELS.WEEKLY_REVIEW_RESCHEDULE_OVERDUE, { taskIds, targetDate }),
  getWorkloadInsights: () => ipcRenderer.invoke(IPC_CHANNELS.TASK_WORKLOAD_INSIGHTS),
  checkTaskDuplicates: (payload) => ipcRenderer.invoke(IPC_CHANNELS.TASK_CHECK_DUPLICATES, payload),
  searchNaturalLanguage: (query) =>
    ipcRenderer.invoke(IPC_CHANNELS.SEARCH_NATURAL_LANGUAGE, { query }),

  onDataChanged: (callback) => {
    const listener = () => callback()
    ipcRenderer.on(IPC_CHANNELS.DATA_CHANGED, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.DATA_CHANGED, listener)
    }
  },
  onNavigateView: (callback) => {
    const listener = (_event: unknown, view: SmartViewType) => callback(view)
    ipcRenderer.on(IPC_CHANNELS.NAVIGATE_VIEW, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.NAVIGATE_VIEW, listener)
    }
  },
  onFocusTask: (callback) => {
    const listener = (_event: unknown, taskId: string) => callback(taskId)
    ipcRenderer.on(IPC_CHANNELS.FOCUS_TASK, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.FOCUS_TASK, listener)
    }
  },
  onCaptureFocused: (callback) => {
    const listener = () => callback()
    ipcRenderer.on(IPC_CHANNELS.CAPTURE_FOCUSED, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.CAPTURE_FOCUSED, listener)
    }
  },
  onCaptureCommitted: (callback) => {
    const listener = (_event: unknown, payload: CaptureCommittedEventDTO) => callback(payload)
    ipcRenderer.on(IPC_CHANNELS.CAPTURE_COMMITTED, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.CAPTURE_COMMITTED, listener)
    }
  },
  onReminderPayload: (callback) => {
    const listener = (_event: unknown, payload: DueReminderDTO) => callback(payload)
    ipcRenderer.on(IPC_CHANNELS.REMINDER_PAYLOAD, listener)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.REMINDER_PAYLOAD, listener)
    }
  }
}

contextBridge.exposeInMainWorld('taskmate', taskmateApi)
