import { AiParseOutputSchema, type AiParseOutput } from '@shared/ai-schemas'
import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  DEFAULT_TIME_CONVENTIONS,
  DEFAULT_TIMEZONE,
  SETTING_KEYS
} from '@shared/constants'
import type {
  CaptureDTO,
  CaptureSubmitResultDTO,
  TaskCreatePayload,
  TaskDTO,
  WorkspaceDTO
} from '@shared/ipc-schemas'
import {
  AiMalformedSchemaError,
  type TaskParser,
  type TimeConventionsConfig
} from '@main/ai/types'
import type { DatabaseContext } from '@main/db/connection'
import {
  deleteCaptureById,
  getCaptureById,
  listInboxCaptures,
  updateCaptureStatus
} from '@main/db/repositories/capture-repo'
import { getDictionaryEntriesForAiPrompt } from '@main/db/repositories/dictionary-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { createTasksBatch } from '@main/db/repositories/task-repo'
import {
  getDefaultWorkspace,
  getWorkspaceById,
  listWorkspaces
} from '@main/db/repositories/workspace-repo'
import { commitParsedOutputAtomically } from './capture-service'
import {
  prepareDraftForSkipAndCommit,
  resolveDraftLocally,
  type QuestionAnswerInput
} from './draft-resolver'
import { parseCaptureSyntax } from './syntax-parser'

export interface InboxServiceOptions {
  taskParser?: TaskParser
  now?: Date
  timeZone?: string
  confidenceThreshold?: number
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

function loadTimeConventions(ctx: DatabaseContext): TimeConventionsConfig {
  return {
    morning: getSetting(ctx, SETTING_KEYS.TIME_MORNING) ?? DEFAULT_TIME_CONVENTIONS.morning,
    noon: getSetting(ctx, SETTING_KEYS.TIME_NOON) ?? DEFAULT_TIME_CONVENTIONS.noon,
    afternoon: getSetting(ctx, SETTING_KEYS.TIME_AFTERNOON) ?? DEFAULT_TIME_CONVENTIONS.afternoon,
    evening: getSetting(ctx, SETTING_KEYS.TIME_EVENING) ?? DEFAULT_TIME_CONVENTIONS.evening,
    endOfDay: getSetting(ctx, SETTING_KEYS.TIME_END_OF_DAY) ?? DEFAULT_TIME_CONVENTIONS.endOfDay
  }
}

function loadConfidenceThreshold(ctx: DatabaseContext, override?: number): number {
  if (override !== undefined) return override
  const raw = getSetting(ctx, SETTING_KEYS.CONFIDENCE_THRESHOLD)
  if (!raw) return DEFAULT_CONFIDENCE_THRESHOLD
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
    ? parsed
    : DEFAULT_CONFIDENCE_THRESHOLD
}

function parseStoredDraft(capture: CaptureDTO): AiParseOutput {
  if (!capture.draftPayload) {
    throw new Error('Ghi chú này không có dữ liệu bản nháp (draft_payload) để trả lời')
  }
  const raw: unknown = JSON.parse(capture.draftPayload)
  return AiParseOutputSchema.parse(raw)
}

/**
 * FR-06: Resolves user answers for a `needs_answer` capture.
 * - Suggestion pills (1/2/3) & structured values resolve locally in 0ms (ZERO Gemini calls).
 * - Complex free-text answers invoke `taskParser.refineDraft` AT MOST ONCE (never a 2nd question round).
 * - Commits all tasks in 1 single SQLite transaction.
 */
export async function answerCaptureQuestions(
  ctx: DatabaseContext,
  input: {
    captureId: string
    answers: QuestionAnswerInput[]
  },
  options: InboxServiceOptions = {}
): Promise<AnswerDraftResultDTO> {
  const capture = getCaptureById(ctx, input.captureId)
  if (!capture) {
    throw new Error(`Không tìm thấy ghi chú: ${input.captureId}`)
  }

  const draft = parseStoredDraft(capture)
  const activeWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const eligibleWorkspaces = activeWorkspaces.filter((w) => !w.noAi)
  const eligibleWorkspaceIds = new Set(eligibleWorkspaces.map((w) => w.id))
  const explicitWorkspace: WorkspaceDTO | null = capture.workspaceHintId
    ? getWorkspaceById(ctx, capture.workspaceHintId)
    : null

  const referenceYear = (options.now ?? new Date()).getFullYear()
  const localResult = resolveDraftLocally(draft, input.answers, eligibleWorkspaces, referenceYear)

  let finalDraft: AiParseOutput = localResult.resolvedDraft
  let usedAiRefinement = false

  if (localResult.requiresAiRefinement) {
    if (options.taskParser?.refineDraft) {
      usedAiRefinement = true
      const refined = await options.taskParser.refineDraft({
        captureId: capture.id,
        rawNote: capture.rawText,
        draftPayload: localResult.resolvedDraft,
        answers: localResult.unresolvedAnswers.map((item) => ({
          question: item.question.question,
          field: item.question.field,
          taskIndex: item.question.task_index,
          answerText: item.answerText
        })),
        now: options.now,
        timeZone: options.timeZone ?? DEFAULT_TIMEZONE,
        timeConventions: loadTimeConventions(ctx),
        eligibleWorkspaces: eligibleWorkspaces.map((ws) => ({
          id: ws.id,
          name: ws.name,
          context: ws.context
        }))
      })
      finalDraft = {
        tasks: refined.tasks,
        questions: []
      }
    } else {
      // Fallback if refineDraft is unavailable: attach free-text answer into task description & flag needs_review
      for (const item of localResult.unresolvedAnswers) {
        const target = finalDraft.tasks[item.question.task_index] ?? finalDraft.tasks[0]
        if (target) {
          target.description = target.description
            ? `${target.description}\nTrả lời bổ sung: ${item.answerText}`
            : `Trả lời bổ sung: ${item.answerText}`
          target.confidence = Math.min(target.confidence, 0.55)
          target.review_reason = `Cần kiểm tra câu trả lời: "${item.answerText}"`
        }
      }
    }
  }

  const confidenceThreshold = loadConfidenceThreshold(ctx, options.confidenceThreshold)
  const { capture: committedCapture, createdTasks } = commitParsedOutputAtomically(ctx, {
    captureId: capture.id,
    parsedOutput: finalDraft,
    explicitWorkspace,
    eligibleWorkspaceIds,
    confidenceThreshold
  })

  return {
    usedAiRefinement,
    capture: committedCapture,
    createdTasks
  }
}

/**
 * FR-06: "Bỏ qua, lưu tạm" — commits all tasks in `draft_payload` inside 1 transaction,
 * automatically marking tasks with unanswered questions as `needs_review = true`
 * and assigning empty workspaces to "Cá nhân".
 */
export function skipCaptureQuestionsAndCommit(
  ctx: DatabaseContext,
  captureId: string,
  options: { confidenceThreshold?: number } = {}
): AnswerDraftResultDTO {
  const capture = getCaptureById(ctx, captureId)
  if (!capture) {
    throw new Error(`Không tìm thấy ghi chú: ${captureId}`)
  }

  const draft = parseStoredDraft(capture)
  const skippedDraft = prepareDraftForSkipAndCommit(draft)

  const activeWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const eligibleWorkspaceIds = new Set(activeWorkspaces.filter((w) => !w.noAi).map((w) => w.id))
  const explicitWorkspace: WorkspaceDTO | null = capture.workspaceHintId
    ? getWorkspaceById(ctx, capture.workspaceHintId)
    : null

  const confidenceThreshold = loadConfidenceThreshold(ctx, options.confidenceThreshold)
  const { capture: committedCapture, createdTasks } = commitParsedOutputAtomically(ctx, {
    captureId: capture.id,
    parsedOutput: skippedDraft,
    explicitWorkspace,
    eligibleWorkspaceIds,
    confidenceThreshold
  })

  return {
    usedAiRefinement: false,
    capture: committedCapture,
    createdTasks
  }
}

/**
 * FR-07: Converts an Inbox capture directly into 1 manual local task (no AI call).
 */
export function convertCaptureToManualTask(
  ctx: DatabaseContext,
  captureId: string
): { capture: CaptureDTO; createdTasks: TaskDTO[] } {
  const capture = getCaptureById(ctx, captureId)
  if (!capture) {
    throw new Error(`Không tìm thấy ghi chú: ${captureId}`)
  }

  const activeWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const parsedSyntax = parseCaptureSyntax(capture.rawText, activeWorkspaces)
  const defaultWs = getDefaultWorkspace(ctx)
  const targetWs =
    parsedSyntax.matchedWorkspace ??
    (capture.workspaceHintId ? getWorkspaceById(ctx, capture.workspaceHintId) : null) ??
    defaultWs

  const effectiveText = parsedSyntax.cleanedText || capture.rawText.trim()
  const lines = effectiveText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  const title = (lines[0] ?? effectiveText).slice(0, 300)
  const description = lines.length > 1 ? lines.slice(1).join('\n') : ''

  let updatedCapture!: CaptureDTO
  let createdTasks: TaskDTO[] = []

  const tx = ctx.sqlite.transaction(() => {
    const taskPayload: TaskCreatePayload = {
      title,
      description,
      workspaceId: targetWs.id,
      dueDate: null,
      dueTime: null,
      durationMinutes: null,
      priority: 'medium',
      status: 'todo',
      tags: [],
      subtasks: [],
      needsReview: false,
      reviewReason: null,
      confidence: null,
      sourceCaptureId: capture.id
    }

    createdTasks = createTasksBatch(ctx, [taskPayload])
    updatedCapture = updateCaptureStatus(ctx, capture.id, {
      status: 'parsed',
      draftPayload: null,
      parsedAt: new Date().toISOString(),
      error: null
    })
  })

  tx()

  return { capture: updatedCapture, createdTasks }
}

/**
 * FR-07: Re-parses an existing Inbox capture (`pending` / `failed` / `skipped`) with AI
 * in-place without duplicating the capture record.
 */
export async function retryCaptureWithAi(
  ctx: DatabaseContext,
  captureId: string,
  options: InboxServiceOptions = {}
): Promise<CaptureSubmitResultDTO> {
  const capture = getCaptureById(ctx, captureId)
  if (!capture) {
    throw new Error(`Không tìm thấy ghi chú: ${captureId}`)
  }

  const activeWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const parsedSyntax = parseCaptureSyntax(capture.rawText, activeWorkspaces)
  const explicitWorkspace: WorkspaceDTO | null =
    parsedSyntax.matchedWorkspace ??
    (capture.workspaceHintId ? getWorkspaceById(ctx, capture.workspaceHintId) : null)

  // Strict privacy guard: even on manual Inbox retry, never send /raw, !, or no_ai to AI!
  if (parsedSyntax.isForceRaw || explicitWorkspace?.noAi) {
    const manual = convertCaptureToManualTask(ctx, capture.id)
    return {
      mode: 'manual_created',
      bypassedAi: true,
      bypassReason: parsedSyntax.isForceRaw ? 'raw_prefix' : 'workspace_no_ai',
      capture: manual.capture,
      createdTasks: manual.createdTasks,
      draft: null
    }
  }

  if (!options.taskParser) {
    return {
      mode: 'queued_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture,
      createdTasks: [],
      draft: null
    }
  }

  const eligibleWorkspaces = activeWorkspaces
    .filter((w) => !w.noAi)
    .map((w) => ({ id: w.id, name: w.name, context: w.context }))
  const eligibleWorkspaceIds = new Set(eligibleWorkspaces.map((w) => w.id))
  const dictionaryEntries = getDictionaryEntriesForAiPrompt(
    ctx,
    eligibleWorkspaceIds,
    explicitWorkspace?.id ?? null
  )

  try {
    const aiOutput = await options.taskParser.parse({
      captureId: capture.id,
      rawNote: parsedSyntax.cleanedText || capture.rawText.trim(),
      now: options.now,
      timeZone: options.timeZone ?? DEFAULT_TIMEZONE,
      timeConventions: loadTimeConventions(ctx),
      eligibleWorkspaces,
      preselectedWorkspaceId: explicitWorkspace?.id ?? null,
      dictionaryEntries
    })

    if (aiOutput.tasks.length === 0 && aiOutput.questions.length === 0) {
      const skipped = updateCaptureStatus(ctx, capture.id, {
        status: 'skipped',
        parsedAt: new Date().toISOString(),
        error: null
      })
      return {
        mode: 'skipped_inbox',
        bypassedAi: false,
        bypassReason: null,
        capture: skipped,
        createdTasks: [],
        draft: null
      }
    }

    if (aiOutput.questions.length > 0) {
      const needsAnswer = updateCaptureStatus(ctx, capture.id, {
        status: 'needs_answer',
        draftPayload: JSON.stringify(aiOutput),
        error: null
      })
      return {
        mode: 'needs_answer',
        bypassedAi: false,
        bypassReason: null,
        capture: needsAnswer,
        createdTasks: [],
        draft: aiOutput
      }
    }

    const confidenceThreshold = loadConfidenceThreshold(ctx, options.confidenceThreshold)
    const committed = commitParsedOutputAtomically(ctx, {
      captureId: capture.id,
      parsedOutput: aiOutput,
      explicitWorkspace,
      eligibleWorkspaceIds,
      confidenceThreshold
    })

    return {
      mode: 'ai_parsed',
      bypassedAi: false,
      bypassReason: null,
      capture: committed.capture,
      createdTasks: committed.createdTasks,
      draft: null
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Lỗi không xác định khi phân tích lại'
    if (err instanceof AiMalformedSchemaError) {
      const failed = updateCaptureStatus(ctx, capture.id, {
        status: 'failed',
        error: errorMessage
      })
      return {
        mode: 'failed_inbox',
        bypassedAi: false,
        bypassReason: null,
        capture: failed,
        createdTasks: [],
        draft: null
      }
    }

    const pending = updateCaptureStatus(ctx, capture.id, {
      status: 'pending',
      error: errorMessage
    })
    return {
      mode: 'queued_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: pending,
      createdTasks: [],
      draft: null
    }
  }
}

export async function retryAllRetryableInboxCaptures(
  ctx: DatabaseContext,
  options: InboxServiceOptions & {
    intervalMs?: number
    sleepFn?: (ms: number) => Promise<void>
    onItemProcessed?: (result: CaptureSubmitResultDTO) => void
  } = {}
): Promise<BatchRetrySummaryDTO> {
  const candidates = listInboxCaptures(ctx)
    .filter((c) => c.status === 'pending' || c.status === 'failed')
    .reverse() // FIFO oldest-first

  const intervalMs = options.intervalMs ?? 2000
  const sleepFn =
    options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))

  const summary: BatchRetrySummaryDTO = {
    total: candidates.length,
    parsed: 0,
    needsAnswer: 0,
    skipped: 0,
    failed: 0,
    stillPending: 0
  }

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i]!
    if (i > 0 && intervalMs > 0) {
      await sleepFn(intervalMs)
    }

    const res = await retryCaptureWithAi(ctx, item.id, options)
    options.onItemProcessed?.(res)

    switch (res.mode) {
      case 'ai_parsed':
      case 'manual_created':
        summary.parsed++
        break
      case 'needs_answer':
        summary.needsAnswer++
        break
      case 'skipped_inbox':
        summary.skipped++
        break
      case 'failed_inbox':
        summary.failed++
        break
      case 'queued_inbox':
        summary.stillPending++
        break
    }
  }

  return summary
}

export function deleteInboxCapture(ctx: DatabaseContext, captureId: string): void {
  deleteCaptureById(ctx, captureId)
}
