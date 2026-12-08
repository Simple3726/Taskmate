import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text
} from 'drizzle-orm/sqlite-core'

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  color: text('color').notNull().default('#007AFF'),
  icon: text('icon').notNull().default('folder'),
  context: text('context').notNull().default(''),
  noAi: integer('no_ai').notNull().default(0),
  isDefault: integer('is_default').notNull().default(0),
  archived: integer('archived').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const captures = sqliteTable(
  'captures',
  {
    id: text('id').primaryKey(),
    rawText: text('raw_text').notNull(),
    workspaceHintId: text('workspace_hint_id').references(() => workspaces.id, {
      onDelete: 'set null'
    }),
    status: text('status', {
      enum: ['pending', 'parsed', 'needs_answer', 'failed', 'skipped']
    })
      .notNull()
      .default('pending'),
    draftPayload: text('draft_payload'),
    createdAt: text('created_at').notNull(),
    parsedAt: text('parsed_at'),
    error: text('error')
  },
  (table) => [index('idx_captures_status_created').on(table.status, table.createdAt)]
)

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    dueDate: text('due_date'),
    dueTime: text('due_time'),
    durationMinutes: integer('duration_minutes'),
    priority: text('priority', { enum: ['low', 'medium', 'high'] })
      .notNull()
      .default('medium'),
    status: text('status', { enum: ['todo', 'doing', 'done'] })
      .notNull()
      .default('todo'),
    needsReview: integer('needs_review').notNull().default(0),
    reviewReason: text('review_reason'),
    confidence: real('confidence'),
    sourceCaptureId: text('source_capture_id').references(() => captures.id, {
      onDelete: 'set null'
    }),
    googleEventId: text('google_event_id'),
    syncToCalendar: integer('sync_to_calendar').notNull().default(0),
    completedAt: text('completed_at'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_tasks_workspace_deleted_status').on(
      table.workspaceId,
      table.deletedAt,
      table.status
    ),
    index('idx_tasks_due_date_deleted').on(table.dueDate, table.deletedAt),
    index('idx_tasks_source_capture').on(table.sourceCaptureId)
  ]
)

export const subtasks = sqliteTable(
  'subtasks',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    done: integer('done').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [index('idx_subtasks_task_id').on(table.taskId)]
)

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique()
})

export const taskTags = sqliteTable(
  'task_tags',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' })
  },
  (table) => [primaryKey({ columns: [table.taskId, table.tagId] })]
)

export const aiRuns = sqliteTable(
  'ai_runs',
  {
    id: text('id').primaryKey(),
    captureId: text('capture_id')
      .notNull()
      .references(() => captures.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    inputJson: text('input_json').notNull(),
    outputJson: text('output_json'),
    latencyMs: integer('latency_ms').notNull(),
    error: text('error'),
    createdAt: text('created_at').notNull()
  },
  (table) => [index('idx_ai_runs_created_at').on(table.createdAt)]
)

export const dictionary = sqliteTable('dictionary', {
  id: text('id').primaryKey(),
  term: text('term').notNull(),
  meaning: text('meaning').notNull(),
  workspaceId: text('workspace_id').references(() => workspaces.id, {
    onDelete: 'cascade'
  }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const syncQueue = sqliteTable(
  'sync_queue',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    op: text('op', { enum: ['upsert', 'delete'] }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextRetryAt: text('next_retry_at'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull()
  },
  (table) => [index('idx_sync_queue_next_retry').on(table.nextRetryAt)]
)

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const taskReminders = sqliteTable('task_reminders', {
  taskId: text('task_id')
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  snoozedUntil: text('snoozed_until'),
  firedForKey: text('fired_for_key'),
  dismissed: integer('dismissed').notNull().default(0),
  updatedAt: text('updated_at').notNull()
})
