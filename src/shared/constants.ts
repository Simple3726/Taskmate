export const APP_NAME = 'Taskmate'
export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh'
export const DEFAULT_QUICK_CAPTURE_SHORTCUT = 'Alt+Shift+Space'
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.6
export const SOFT_DELETE_RETENTION_DAYS = 30

export const DEFAULT_WORKSPACE_NAME = 'Cá nhân'
export const DEFAULT_WORKSPACE_COLOR = '#007AFF'
export const DEFAULT_WORKSPACE_ICON = 'user'

export const SETTING_KEYS = {
  QUICK_CAPTURE_SHORTCUT: 'quick_capture_shortcut',
  AUTO_LAUNCH_ON_LOGIN: 'auto_launch_on_login',
  AUTO_PROCESS_INBOX: 'auto_process_inbox',
  GEMINI_MODEL: 'gemini_model',
  CONFIDENCE_THRESHOLD: 'confidence_threshold',
  TIMEZONE: 'timezone',
  BACKUP_DIR: 'backup_dir',
  LAST_BACKUP_AT: 'last_backup_at',
  TIME_MORNING: 'time_morning',
  TIME_NOON: 'time_noon',
  TIME_AFTERNOON: 'time_afternoon',
  TIME_EVENING: 'time_evening',
  TIME_END_OF_DAY: 'time_end_of_day',
  REMINDERS_ENABLED: 'reminders_enabled',
  REMINDER_LEAD_MINUTES: 'reminder_lead_minutes',
  REMINDER_ALL_DAY_TIME: 'reminder_all_day_time',
  DAILY_BRIEFING_ENABLED: 'daily_briefing_enabled',
  DAILY_BRIEFING_TIME: 'daily_briefing_time',
  DAILY_BRIEFING_CACHE: 'daily_briefing_cache',
  GOOGLE_OAUTH_CLIENT_ID: 'google_oauth_client_id',
  CALENDAR_SYNC_ENABLED: 'calendar_sync_enabled',
  CALENDAR_READ_FOR_BRIEFING: 'calendar_read_for_briefing'
} as const

export const WORKSPACE_COLOR_PALETTE = [
  '#007AFF',
  '#0EA5E9',
  '#14B8A6',
  '#10B981',
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
  '#F59E0B',
  '#EF4444',
  '#64748B'
] as const

export const WORKSPACE_ICON_OPTIONS = [
  'user',
  'briefcase',
  'graduation-cap',
  'code-2',
  'sparkles',
  'book-open',
  'rocket',
  'heart',
  'shield',
  'folder'
] as const

export const DEFAULT_TIME_CONVENTIONS = {
  morning: '09:00',
  noon: '12:00',
  afternoon: '15:00',
  evening: '19:00',
  endOfDay: '17:30'
} as const

export const IPC_CHANNELS = {
  SYSTEM_HEALTH: 'system:health',
  WINDOW_CONTROL: 'window:control',
  SHELL_OPEN_EXTERNAL: 'shell:open-external',
  DATA_CHANGED: 'system:data-changed',
  NAVIGATE_VIEW: 'system:navigate-view',
  FOCUS_TASK: 'system:focus-task',

  WORKSPACE_LIST: 'workspace:list',
  WORKSPACE_CREATE: 'workspace:create',
  WORKSPACE_UPDATE: 'workspace:update',
  WORKSPACE_DELETE: 'workspace:delete',

  TASK_LIST: 'task:list',
  TASK_GET: 'task:get',
  TASK_CREATE: 'task:create',
  TASK_UPDATE: 'task:update',
  TASK_TOGGLE_DONE: 'task:toggle-done',
  TASK_DISMISS_REVIEW: 'task:dismiss-review',
  TASK_SOFT_DELETE: 'task:soft-delete',
  TASK_RESTORE: 'task:restore',
  TASK_VIEW_COUNTS: 'task:view-counts',
  TAG_LIST: 'tag:list',

  SUBTASK_CREATE: 'subtask:create',
  SUBTASK_UPDATE: 'subtask:update',
  SUBTASK_DELETE: 'subtask:delete',

  CAPTURE_OPEN_WINDOW: 'capture:open-window',
  CAPTURE_HIDE_WINDOW: 'capture:hide-window',
  CAPTURE_SET_PINNED: 'capture:set-pinned',
  CAPTURE_SET_HEIGHT: 'capture:set-height',
  CAPTURE_SUBMIT: 'capture:submit',
  CAPTURE_UNDO: 'capture:undo',
  CAPTURE_ANSWER_QUESTIONS: 'capture:answer-questions',
  CAPTURE_SKIP_QUESTIONS: 'capture:skip-questions',
  CAPTURE_LIST_INBOX: 'capture:list-inbox',
  CAPTURE_FOCUSED: 'capture:focused',
  CAPTURE_COMMITTED: 'capture:committed',

  INBOX_RETRY_ONE: 'inbox:retry-one',
  INBOX_RETRY_ALL: 'inbox:retry-all',
  INBOX_CONVERT_MANUAL: 'inbox:convert-manual',
  INBOX_DELETE: 'inbox:delete',
  INBOX_NETWORK_ONLINE: 'inbox:network-online',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_SAVE_API_KEY: 'settings:save-api-key',
  SETTINGS_DELETE_API_KEY: 'settings:delete-api-key',
  SETTINGS_TEST_API_KEY: 'settings:test-api-key',

  BACKUP_RUN_NOW: 'backup:run-now',
  BACKUP_OPEN_FOLDER: 'backup:open-folder',
  BACKUP_PICK_FOLDER: 'backup:pick-folder',
  BACKUP_EXPORT_JSON: 'backup:export-json',
  BACKUP_LIST_SNAPSHOTS: 'backup:list-snapshots',
  BACKUP_RESTORE_SNAPSHOT: 'backup:restore-snapshot',
  BACKUP_PICK_IMPORT_JSON: 'backup:pick-import-json',
  BACKUP_APPLY_IMPORT_JSON: 'backup:apply-import-json',

  DICTIONARY_LIST: 'dictionary:list',
  DICTIONARY_UPSERT: 'dictionary:upsert',
  DICTIONARY_DELETE: 'dictionary:delete',

  REMINDER_GET_CURRENT: 'reminder:get-current',
  REMINDER_COMPLETE: 'reminder:complete',
  REMINDER_SNOOZE: 'reminder:snooze',
  REMINDER_DISMISS: 'reminder:dismiss',
  REMINDER_OPEN_TASK: 'reminder:open-task',
  REMINDER_PAYLOAD: 'reminder:payload',

  BRIEFING_GET: 'briefing:get',

  CALENDAR_GET_STATUS: 'calendar:get-status',
  CALENDAR_SAVE_CLIENT_CONFIG: 'calendar:save-client-config',
  CALENDAR_CLEAR_CUSTOM_CONFIG: 'calendar:clear-custom-config',
  CALENDAR_IMPORT_CREDENTIALS_FILE: 'calendar:import-credentials-file',
  CALENDAR_CONNECT: 'calendar:connect',
  CALENDAR_DISCONNECT: 'calendar:disconnect',
  CALENDAR_SYNC_NOW: 'calendar:sync-now',

  CAPTURE_SUBMIT_VOICE: 'capture:submit-voice',
  TASK_BREAKDOWN_AI: 'task:breakdown-ai',
  CAPTURE_EXTRACT_ACTIONS: 'capture:extract-actions',
  CAPTURE_COMMIT_EXTRACTED_ACTIONS: 'capture:commit-extracted-actions',
  WEEKLY_REVIEW_GET: 'review:weekly-get',
  WEEKLY_REVIEW_RESCHEDULE_OVERDUE: 'review:reschedule-overdue',
  TASK_WORKLOAD_INSIGHTS: 'task:workload-insights',
  TASK_CHECK_DUPLICATES: 'task:check-duplicates',
  SEARCH_NATURAL_LANGUAGE: 'search:natural-language'
} as const
