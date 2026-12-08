import { z } from 'zod'
import type { AiParseOutput } from './ai-schemas'

export const FLOATING_DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
export const LOCAL_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/
export const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/

export const TaskPrioritySchema = z.enum(['low', 'medium', 'high'])
export type TaskPriority = z.infer<typeof TaskPrioritySchema>

export const TaskStatusSchema = z.enum(['todo', 'doing', 'done'])
export type TaskStatus = z.infer<typeof TaskStatusSchema>

export const CaptureStatusSchema = z.enum([
  'pending',
  'parsed',
  'needs_answer',
  'failed',
  'skipped'
])
export type CaptureStatus = z.infer<typeof CaptureStatusSchema>

export const SmartViewTypeSchema = z.enum([
  'today',
  'upcoming',
  'overdue',
  'inbox',
  'all',
  'weekly_review',
  'workspace',
  'settings'
])
export type SmartViewType = z.infer<typeof SmartViewTypeSchema>

export const TaskSortBySchema = z.enum(['deadline', 'priority'])
export type TaskSortBy = z.infer<typeof TaskSortBySchema>

export const FloatingDateSchema = z
  .string()
  .regex(FLOATING_DATE_REGEX, 'Expected YYYY-MM-DD floating date')

export const LocalTimeSchema = z.string().regex(LOCAL_TIME_REGEX, 'Expected HH:mm 24h local time')

export const EmptyPayloadSchema = z.undefined().or(z.object({}).strict())

export const WindowControlPayloadSchema = z.object({
  action: z.enum(['minimize', 'toggle-maximize', 'close'])
})
export type WindowControlPayload = z.infer<typeof WindowControlPayloadSchema>

export const OpenExternalUrlPayloadSchema = z.object({
  url: z
    .string()
    .trim()
    .url()
    .refine(
      (val) => {
        try {
          const parsed = new URL(val)
          return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        } catch {
          return false
        }
      },
      { message: 'Only http:// and https:// URLs are allowed' }
    )
})
export type OpenExternalUrlPayload = z.infer<typeof OpenExternalUrlPayloadSchema>

export const SystemHealthResponseSchema = z.object({
  appVersion: z.string(),
  platform: z.string(),
  timezone: z.string(),
  sqliteVersion: z.string(),
  journalMode: z.string(),
  foreignKeysEnabled: z.boolean(),
  defaultWorkspaceName: z.string().nullable()
})
export type SystemHealthResponse = z.infer<typeof SystemHealthResponseSchema>

// ---------------- WORKSPACE SCHEMAS ----------------

export const WorkspaceListPayloadSchema = z
  .object({
    includeArchived: z.boolean().optional().default(false)
  })
  .optional()
  .default({ includeArchived: false })

export type WorkspaceListPayload = z.infer<typeof WorkspaceListPayloadSchema>

export const WorkspaceCreatePayloadSchema = z.object({
  name: z.string().trim().min(1, 'Tên workspace không được để trống').max(80),
  color: z.string().regex(HEX_COLOR_REGEX).default('#007AFF'),
  icon: z.string().trim().min(1).max(40).default('folder'),
  context: z.string().trim().max(1000).default(''),
  noAi: z.boolean().default(false)
})
export type WorkspaceCreatePayload = z.infer<typeof WorkspaceCreatePayloadSchema>

export const WorkspaceUpdatePayloadSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().regex(HEX_COLOR_REGEX).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  context: z.string().trim().max(1000).optional(),
  noAi: z.boolean().optional(),
  archived: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional()
})
export type WorkspaceUpdatePayload = z.infer<typeof WorkspaceUpdatePayloadSchema>

export const EntityIdPayloadSchema = z.object({
  id: z.string().trim().min(1)
})
export type EntityIdPayload = z.infer<typeof EntityIdPayloadSchema>

// ---------------- TASK & SUBTASK SCHEMAS ----------------

export const TaskListQuerySchema = z.object({
  view: SmartViewTypeSchema.default('today'),
  workspaceId: z.string().trim().min(1).optional(),
  priority: TaskPrioritySchema.optional(),
  status: TaskStatusSchema.optional(),
  tag: z.string().trim().min(1).optional(),
  search: z.string().max(200).optional(),
  includeDone: z.boolean().default(false),
  sortBy: TaskSortBySchema.default('deadline'),
  todayDate: FloatingDateSchema.optional()
})
export type TaskListQuery = z.infer<typeof TaskListQuerySchema>

export const TaskCreatePayloadSchema = z.object({
  title: z.string().trim().min(1, 'Tiêu đề task không được để trống').max(300),
  description: z.string().max(10000).optional().default(''),
  workspaceId: z.string().trim().min(1).optional(),
  dueDate: FloatingDateSchema.nullable().optional().default(null),
  dueTime: LocalTimeSchema.nullable().optional().default(null),
  durationMinutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
  priority: TaskPrioritySchema.optional().default('medium'),
  status: TaskStatusSchema.optional().default('todo'),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional().default([]),
  subtasks: z.array(z.string().trim().min(1).max(240)).max(50).optional().default([]),
  needsReview: z.boolean().optional().default(false),
  reviewReason: z.string().trim().max(300).nullable().optional().default(null),
  confidence: z.number().min(0).max(1).nullable().optional().default(null),
  sourceCaptureId: z.string().trim().min(1).nullable().optional().default(null),
  syncToCalendar: z.boolean().optional()
})
export type TaskCreatePayload = z.infer<typeof TaskCreatePayloadSchema>

export const TaskUpdatePayloadSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(10000).optional(),
  workspaceId: z.string().trim().min(1).optional(),
  dueDate: FloatingDateSchema.nullable().optional(),
  dueTime: LocalTimeSchema.nullable().optional(),
  durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  priority: TaskPrioritySchema.optional(),
  status: TaskStatusSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  needsReview: z.boolean().optional(),
  reviewReason: z.string().trim().max(300).nullable().optional(),
  syncToCalendar: z.boolean().optional()
})
export type TaskUpdatePayload = z.infer<typeof TaskUpdatePayloadSchema>

export const TaskViewCountsQuerySchema = z
  .object({
    todayDate: FloatingDateSchema.optional()
  })
  .optional()
  .default({})
export type TaskViewCountsQuery = z.infer<typeof TaskViewCountsQuerySchema>

export const SubtaskCreatePayloadSchema = z.object({
  taskId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(240)
})
export type SubtaskCreatePayload = z.infer<typeof SubtaskCreatePayloadSchema>

export const SubtaskUpdatePayloadSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1).max(240).optional(),
  done: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional()
})
export type SubtaskUpdatePayload = z.infer<typeof SubtaskUpdatePayloadSchema>

// ---------------- QUICK-CAPTURE SCHEMAS ----------------

export const CaptureSubmitPayloadSchema = z.object({
  rawText: z.string().trim().min(1, 'Nội dung ghi chú không được để trống').max(5000),
  selectedWorkspaceId: z.string().trim().min(1).nullable().optional().default(null)
})
export type CaptureSubmitPayload = z.infer<typeof CaptureSubmitPayloadSchema>

export const CaptureSetPinnedPayloadSchema = z.object({
  pinned: z.boolean()
})
export type CaptureSetPinnedPayload = z.infer<typeof CaptureSetPinnedPayloadSchema>

export const CaptureSetHeightPayloadSchema = z.object({
  height: z.number().int().min(140).max(620)
})
export type CaptureSetHeightPayload = z.infer<typeof CaptureSetHeightPayloadSchema>

export const QuestionAnswerItemSchema = z.object({
  questionIndex: z.number().int().min(0).max(2),
  value: z.string().max(1000),
  fromSuggestion: z.boolean().default(false)
})

export const CaptureAnswerQuestionsPayloadSchema = z.object({
  captureId: z.string().trim().min(1),
  answers: z.array(QuestionAnswerItemSchema).max(3)
})
export type CaptureAnswerQuestionsPayload = z.infer<typeof CaptureAnswerQuestionsPayloadSchema>

// ---------------- SETTINGS & BACKUP SCHEMAS (FR-08, FR-10) ----------------

export const SettingsUpdatePayloadSchema = z.object({
  geminiModel: z.string().trim().min(1).max(100).optional(),
  quickCaptureShortcut: z.string().trim().min(1).max(60).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  confidenceThreshold: z.number().min(0.1).max(0.95).optional(),
  backupDir: z.string().trim().min(1).max(500).optional(),
  autoLaunchOnLogin: z.boolean().optional(),
  autoProcessInbox: z.boolean().optional(),
  remindersEnabled: z.boolean().optional(),
  reminderLeadMinutes: z.number().int().min(0).max(240).optional(),
  reminderAllDayTime: LocalTimeSchema.optional(),
  dailyBriefingEnabled: z.boolean().optional(),
  dailyBriefingTime: LocalTimeSchema.optional(),
  calendarSyncEnabled: z.boolean().optional(),
  calendarReadForBriefing: z.boolean().optional(),
  timeConventions: z
    .object({
      morning: LocalTimeSchema,
      noon: LocalTimeSchema,
      afternoon: LocalTimeSchema,
      evening: LocalTimeSchema,
      endOfDay: LocalTimeSchema
    })
    .optional()
})
export type SettingsUpdatePayload = z.infer<typeof SettingsUpdatePayloadSchema>

export const SaveApiKeyPayloadSchema = z.object({
  apiKey: z.string().trim().min(10, 'API key quá ngắn hoặc không hợp lệ').max(300)
})
export type SaveApiKeyPayload = z.infer<typeof SaveApiKeyPayloadSchema>

export const TestApiKeyPayloadSchema = z
  .object({
    apiKey: z.string().trim().min(1).max(300).optional(),
    model: z.string().trim().min(1).max(100).optional()
  })
  .optional()
  .default({})
export type TestApiKeyPayload = z.infer<typeof TestApiKeyPayloadSchema>

// ---------------- V0.2 SCHEMAS (FR-08b, FR-11, FR-12, FR-13, FR-14) ----------------

export const DictionaryListPayloadSchema = z
  .object({
    workspaceId: z.string().trim().min(1).nullable().optional()
  })
  .optional()
  .default({})
export type DictionaryListPayload = z.infer<typeof DictionaryListPayloadSchema>

export const DictionaryUpsertPayloadSchema = z.object({
  id: z.string().trim().min(1).optional(),
  term: z.string().trim().min(1, 'Từ viết tắt không được để trống').max(120),
  meaning: z.string().trim().min(1, 'Nghĩa đầy đủ không được để trống').max(300),
  workspaceId: z.string().trim().min(1).nullable().optional().default(null)
})
export type DictionaryUpsertPayload = z.infer<typeof DictionaryUpsertPayloadSchema>

export const BackupRestorePayloadSchema = z.object({
  filePath: z.string().trim().min(1).max(1000)
})
export type BackupRestorePayload = z.infer<typeof BackupRestorePayloadSchema>

export const ImportConflictStrategySchema = z.enum(['keep_newer', 'overwrite', 'keep_local'])
export type ImportConflictStrategyDTO = z.infer<typeof ImportConflictStrategySchema>

export const BackupApplyImportJsonPayloadSchema = z.object({
  filePath: z.string().trim().min(1).max(1000),
  strategy: ImportConflictStrategySchema.default('keep_newer')
})
export type BackupApplyImportJsonPayload = z.infer<typeof BackupApplyImportJsonPayloadSchema>

export const ReminderSnoozePresetSchema = z.enum(['10m', '1h', 'tomorrow_morning'])
export type ReminderSnoozePreset = z.infer<typeof ReminderSnoozePresetSchema>

export const ReminderSnoozePayloadSchema = z.object({
  taskId: z.string().trim().min(1),
  preset: ReminderSnoozePresetSchema
})
export type ReminderSnoozePayload = z.infer<typeof ReminderSnoozePayloadSchema>

export const BriefingGetPayloadSchema = z
  .object({
    forceRefresh: z.boolean().optional().default(false)
  })
  .optional()
  .default({ forceRefresh: false })
export type BriefingGetPayload = z.infer<typeof BriefingGetPayloadSchema>

export const CalendarSaveClientConfigPayloadSchema = z.object({
  clientId: z.string().trim().min(5, 'Client ID không hợp lệ').max(300),
  clientSecret: z.string().trim().max(300).optional()
})
export type CalendarSaveClientConfigPayload = z.infer<typeof CalendarSaveClientConfigPayloadSchema>

// ---------------- V0.3 SCHEMAS (FR-15..FR-20) ----------------

export const CaptureSubmitVoicePayloadSchema = z.object({
  audioBase64: z.string().min(20, 'Dữ liệu âm thanh quá ngắn').max(7_000_000),
  mimeType: z
    .string()
    .trim()
    .regex(/^audio\/[a-z0-9.+-]+(?:;\s*codecs=[a-z0-9.+-]+)?$/i, 'Định dạng âm thanh không hợp lệ')
    .default('audio/webm'),
  selectedWorkspaceId: z.string().trim().min(1).nullable().optional().default(null)
})
export type CaptureSubmitVoicePayload = z.infer<typeof CaptureSubmitVoicePayloadSchema>

export const TaskBreakdownPayloadSchema = z.object({
  taskId: z.string().trim().min(1)
})
export type TaskBreakdownPayload = z.infer<typeof TaskBreakdownPayloadSchema>

export const ExtractActionsPayloadSchema = z.object({
  documentText: z.string().trim().min(5, 'Vui lòng dán nội dung biên bản hoặc email').max(25_000),
  sourceLabel: z.string().trim().max(120).optional().default('Biên bản / Email'),
  workspaceId: z.string().trim().min(1).nullable().optional().default(null)
})
export type ExtractActionsPayload = z.infer<typeof ExtractActionsPayloadSchema>

export const ExtractedActionItemInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(4000).optional().default(''),
  dueDate: FloatingDateSchema.nullable().optional().default(null),
  dueTime: LocalTimeSchema.nullable().optional().default(null),
  durationMinutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
  priority: TaskPrioritySchema.optional().default('medium'),
  workspaceId: z.string().trim().min(1).nullable().optional().default(null),
  tags: z.array(z.string().trim().min(1).max(50)).max(10).optional().default([])
})

export const CommitExtractedActionsPayloadSchema = z.object({
  captureId: z.string().trim().min(1),
  items: z.array(ExtractedActionItemInputSchema).min(1).max(50)
})
export type CommitExtractedActionsPayload = z.infer<typeof CommitExtractedActionsPayloadSchema>

export const WeeklyReviewGetPayloadSchema = z
  .object({
    forceRefresh: z.boolean().optional().default(false)
  })
  .optional()
  .default({ forceRefresh: false })
export type WeeklyReviewGetPayload = z.infer<typeof WeeklyReviewGetPayloadSchema>

export const WeeklyReviewReschedulePayloadSchema = z.object({
  taskIds: z.array(z.string().trim().min(1)).min(1).max(100),
  targetDate: FloatingDateSchema
})
export type WeeklyReviewReschedulePayload = z.infer<typeof WeeklyReviewReschedulePayloadSchema>

export const TaskCheckDuplicatesPayloadSchema = z.object({
  title: z.string().trim().min(1).max(300),
  workspaceId: z.string().trim().min(1).nullable().optional(),
  excludeTaskId: z.string().trim().min(1).optional()
})
export type TaskCheckDuplicatesPayload = z.infer<typeof TaskCheckDuplicatesPayloadSchema>

export const NaturalLanguageSearchPayloadSchema = z.object({
  query: z.string().trim().min(2, 'Nhập câu hỏi tìm kiếm').max(400)
})
export type NaturalLanguageSearchPayload = z.infer<typeof NaturalLanguageSearchPayloadSchema>

// ---------------- DTO INTERFACES ----------------

export interface WorkspaceDTO {
  id: string
  name: string
  color: string
  icon: string
  context: string
  noAi: boolean
  isDefault: boolean
  archived: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface SubtaskDTO {
  id: string
  taskId: string
  title: string
  done: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface TaskDTO {
  id: string
  workspaceId: string
  title: string
  description: string
  dueDate: string | null
  dueTime: string | null
  durationMinutes: number | null
  priority: TaskPriority
  status: TaskStatus
  needsReview: boolean
  reviewReason: string | null
  confidence: number | null
  sourceCaptureId: string | null
  googleEventId: string | null
  syncToCalendar: boolean
  completedAt: string | null
  deletedAt: string | null
  createdAt: string
  updatedAt: string
  tags: string[]
  subtasks: SubtaskDTO[]
}

export interface ViewCountsDTO {
  today: number
  upcoming: number
  overdue: number
  inbox: number
  all: number
  byWorkspace: Record<string, number>
}

export interface CaptureDTO {
  id: string
  rawText: string
  workspaceHintId: string | null
  status: CaptureStatus
  draftPayload: string | null
  createdAt: string
  parsedAt: string | null
  error: string | null
}

export interface CaptureSubmitResultDTO {
  mode:
    | 'manual_created'
    | 'ai_parsed'
    | 'queued_inbox'
    | 'failed_inbox'
    | 'skipped_inbox'
    | 'needs_answer'
  bypassedAi: boolean
  bypassReason: 'raw_prefix' | 'workspace_no_ai' | null
  capture: CaptureDTO
  createdTasks: TaskDTO[]
  draft: AiParseOutput | null
}

export interface CaptureCommittedEventDTO {
  captureId: string
  taskCount: number
  firstTitle: string
}

export interface AnswerDraftResultDTO {
  usedAiRefinement: boolean
  capture: CaptureDTO
  createdTasks: TaskDTO[]
}

export interface BatchRetrySummaryDTO {
  total: number
  parsed: number
  needsAnswer: number
  skipped: number
  failed: number
  stillPending: number
}

export interface AppSettingsDTO {
  geminiModel: string
  availableModels: string[]
  apiKeySource: 'dpapi' | 'env' | 'none'
  apiKeyHint: string | null
  quickCaptureShortcut: string
  timezone: string
  timeConventions: {
    morning: string
    noon: string
    afternoon: string
    evening: string
    endOfDay: string
  }
  confidenceThreshold: number
  backupDir: string
  lastBackupAt: string | null
  backupCount: number
  backupOverdueWarning: boolean
  daysSinceBackup: number | null
  autoLaunchOnLogin: boolean
  autoProcessInbox: boolean
  remindersEnabled: boolean
  reminderLeadMinutes: number
  reminderAllDayTime: string
  dailyBriefingEnabled: boolean
  dailyBriefingTime: string
  calendarSyncEnabled: boolean
  calendarReadForBriefing: boolean
}

export interface DictionaryEntryItemDTO {
  id: string
  term: string
  meaning: string
  workspaceId: string | null
  createdAt: string
  updatedAt: string
}

export interface BackupSnapshotDTO {
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: string
  kind: 'scheduled' | 'pre-restore' | 'pre-migration'
}

export interface PickImportJsonResultDTO {
  canceled: boolean
  preview?: {
    filePath: string
    exportedAt: string
    totalWorkspaces: number
    totalTasks: number
    totalDictionaryEntries: number
    conflictingWorkspacesCount: number
    conflictingTasksCount: number
  }
}

export interface ApplyImportJsonResultDTO {
  importedWorkspaces: number
  importedTasks: number
  updatedTasks: number
  skippedTasks: number
  importedDictionary: number
}

export interface DueReminderDTO {
  taskId: string
  title: string
  workspaceName: string
  dueDate: string
  dueTime: string | null
  priority: TaskPriority
  firedForKey: string
  isSnoozed: boolean
}

export interface DailyBriefingDTO {
  date: string
  generatedAt: string
  source: 'ai' | 'offline_fallback'
  summaryText: string
  wordCount: number
  stats: {
    todayCount: number
    highPriorityCount: number
    overdueCount: number
    meetingsCount: number
  }
}

export interface CalendarStatusDTO {
  clientId: string
  hasClientSecret: boolean
  hasBuiltinOAuthClient: boolean
  usingCustomClient: boolean
  connected: boolean
  calendarSyncEnabled: boolean
  calendarReadForBriefing: boolean
  pendingQueueCount: number
  lastSyncError: string | null
}

export interface CalendarSyncRunResultDTO {
  processed: number
  succeeded: number
  failed: number
}

// ---------------- V0.3 DTOs (FR-15..FR-20) ----------------

export interface VoiceCaptureResultDTO extends CaptureSubmitResultDTO {
  transcript: string
}

export interface TaskBreakdownSuggestionDTO {
  title: string
  estimatedMinutes: number | null
}

export interface TaskBreakdownResultDTO {
  taskId: string
  source: 'ai' | 'offline_fallback'
  subtasks: TaskBreakdownSuggestionDTO[]
}

export interface ExtractedActionItemDTO {
  title: string
  description: string
  dueDate: string | null
  dueTime: string | null
  durationMinutes: number | null
  priority: TaskPriority
  workspaceId: string
  tags: string[]
}

export interface ExtractActionsResultDTO {
  captureId: string
  source: 'ai' | 'offline_fallback'
  summary: string
  items: ExtractedActionItemDTO[]
}

export interface WeeklyReviewDTO {
  weekStartDate: string
  weekEndDate: string
  generatedAt: string
  source: 'ai' | 'offline_fallback'
  summaryText: string
  stats: {
    completedLast7Days: number
    createdLast7Days: number
    completionRatePercent: number
    overdueCount: number
    staleCount: number
    upcoming7DaysCount: number
  }
  overdueTasks: TaskDTO[]
  staleTasks: TaskDTO[]
  upcomingDistribution: Array<{
    date: string
    label: string
    taskCount: number
    totalMinutes: number
    overloaded: boolean
  }>
}

export interface DuplicateCandidateDTO {
  taskId: string
  title: string
  dueDate: string | null
  workspaceId: string
  similarity: number
}

export interface OverloadedDayDTO {
  date: string
  taskCount: number
  totalMinutes: number
  reason: string
}

export interface WorkloadInsightsDTO {
  overloadedDays: OverloadedDayDTO[]
  duplicatePairs: Array<{
    taskAId: string
    taskATitle: string
    taskBId: string
    taskBTitle: string
    similarity: number
  }>
}

export interface NaturalLanguageSearchResultDTO {
  query: string
  source: 'ai' | 'local_parser'
  appliedSummary: string
  chips: string[]
  tasks: TaskDTO[]
  captures: CaptureDTO[]
}

export interface TestApiKeyResultDTO {
  ok: boolean
  model: string
  latencyMs: number
  error?: string
}

export interface BackupRunResultDTO {
  filePath: string
  fileName: string
  createdAt: string
  prunedCount: number
}

export interface ExportJsonResultDTO {
  canceled: boolean
  filePath?: string
  taskCount?: number
}
