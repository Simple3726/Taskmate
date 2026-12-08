import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  DEFAULT_TIME_CONVENTIONS,
  DEFAULT_TIMEZONE,
  SETTING_KEYS
} from '@shared/constants'
import type { AiParseOutput } from '@shared/ai-schemas'
import type {
  CaptureDTO,
  CaptureSubmitPayload,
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
import { createCaptureRecord, updateCaptureStatus } from '@main/db/repositories/capture-repo'
import { getDictionaryEntriesForAiPrompt } from '@main/db/repositories/dictionary-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { createTasksBatch } from '@main/db/repositories/task-repo'
import {
  getDefaultWorkspace,
  getWorkspaceById,
  listWorkspaces
} from '@main/db/repositories/workspace-repo'
import { parseCaptureSyntax } from './syntax-parser'

export interface SubmitQuickCaptureOptions {
  taskParser?: TaskParser
  now?: Date
  timeZone?: string
  confidenceThreshold?: number
}

function splitManualTitleAndDescription(cleanedText: string): {
  title: string
  description: string
} {
  const lines = cleanedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const firstLine = lines[0] ?? cleanedText.trim()
  const restDescription = lines.length > 1 ? lines.slice(1).join('\n') : ''

  return {
    title: firstLine.slice(0, 300),
    description: restDescription
  }
}

function loadConfiguredTimeConventions(ctx: DatabaseContext): TimeConventionsConfig {
  return {
    morning: getSetting(ctx, SETTING_KEYS.TIME_MORNING) ?? DEFAULT_TIME_CONVENTIONS.morning,
    noon: getSetting(ctx, SETTING_KEYS.TIME_NOON) ?? DEFAULT_TIME_CONVENTIONS.noon,
    afternoon: getSetting(ctx, SETTING_KEYS.TIME_AFTERNOON) ?? DEFAULT_TIME_CONVENTIONS.afternoon,
    evening: getSetting(ctx, SETTING_KEYS.TIME_EVENING) ?? DEFAULT_TIME_CONVENTIONS.evening,
    endOfDay: getSetting(ctx, SETTING_KEYS.TIME_END_OF_DAY) ?? DEFAULT_TIME_CONVENTIONS.endOfDay
  }
}

function loadConfiguredConfidenceThreshold(
  ctx: DatabaseContext,
  override?: number
): number {
  if (override !== undefined) return override
  const raw = getSetting(ctx, SETTING_KEYS.CONFIDENCE_THRESHOLD)
  if (!raw) return DEFAULT_CONFIDENCE_THRESHOLD
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
    ? parsed
    : DEFAULT_CONFIDENCE_THRESHOLD
}

export function commitParsedOutputAtomically(
  ctx: DatabaseContext,
  params: {
    captureId: string
    parsedOutput: AiParseOutput
    explicitWorkspace: WorkspaceDTO | null
    eligibleWorkspaceIds: Set<string>
    confidenceThreshold: number
  }
): { capture: CaptureDTO; createdTasks: TaskDTO[] } {
  const defaultWs = getDefaultWorkspace(ctx)
  let updatedCapture!: CaptureDTO
  let createdTasks: TaskDTO[] = []

  const commitTx = ctx.sqlite.transaction(() => {
    const taskPayloads: TaskCreatePayload[] = params.parsedOutput.tasks.map((aiTask) => {
      let resolvedWorkspaceId = defaultWs.id
      if (params.explicitWorkspace) {
        resolvedWorkspaceId = params.explicitWorkspace.id
      } else if (aiTask.workspace_id && params.eligibleWorkspaceIds.has(aiTask.workspace_id)) {
        resolvedWorkspaceId = aiTask.workspace_id
      }

      const lowConfidence = aiTask.confidence < params.confidenceThreshold
      const needsReview = lowConfidence || Boolean(aiTask.review_reason)
      const reviewReason = needsReview
        ? (aiTask.review_reason ?? 'AI có độ tự tin thấp, vui lòng kiểm tra lại')
        : null

      return {
        title: aiTask.title,
        description: aiTask.description ?? '',
        workspaceId: resolvedWorkspaceId,
        dueDate: aiTask.due_date,
        dueTime: aiTask.due_date ? aiTask.due_time : null,
        durationMinutes: aiTask.duration_minutes,
        priority: aiTask.priority,
        status: 'todo',
        tags: aiTask.tags ?? [],
        subtasks: aiTask.subtasks ?? [],
        needsReview,
        reviewReason,
        confidence: aiTask.confidence,
        sourceCaptureId: params.captureId
      }
    })

    createdTasks = createTasksBatch(ctx, taskPayloads)
    updatedCapture = updateCaptureStatus(ctx, params.captureId, {
      status: 'parsed',
      draftPayload: null,
      parsedAt: new Date().toISOString(),
      error: null
    })
  })

  commitTx()
  return { capture: updatedCapture, createdTasks }
}

export async function submitQuickCapture(
  ctx: DatabaseContext,
  payload: CaptureSubmitPayload,
  options: SubmitQuickCaptureOptions = {}
): Promise<CaptureSubmitResultDTO> {
  const activeWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const parsedSyntax = parseCaptureSyntax(payload.rawText, activeWorkspaces)

  // Determine explicit workspace selection: inline @workspace wins over UI pill selection
  const explicitWorkspace: WorkspaceDTO | null =
    parsedSyntax.matchedWorkspace ??
    (payload.selectedWorkspaceId ? getWorkspaceById(ctx, payload.selectedWorkspaceId) : null)

  const bypassReason: 'raw_prefix' | 'workspace_no_ai' | null = parsedSyntax.isForceRaw
    ? 'raw_prefix'
    : explicitWorkspace?.noAi
      ? 'workspace_no_ai'
      : null

  // STRICT PRIVACY GATE: If /raw, !, or target workspace has no_ai = 1, NEVER touch AI!
  if (bypassReason !== null) {
    const defaultWs = getDefaultWorkspace(ctx)
    const targetWs = explicitWorkspace ?? defaultWs
    const effectiveText = parsedSyntax.cleanedText || payload.rawText.trim()
    const { title, description } = splitManualTitleAndDescription(effectiveText)

    let savedCapture!: CaptureDTO
    let createdTasks: TaskDTO[] = []

    const manualTx = ctx.sqlite.transaction(() => {
      const now = new Date().toISOString()
      savedCapture = createCaptureRecord(ctx, {
        rawText: payload.rawText,
        workspaceHintId: targetWs.id,
        status: 'parsed',
        parsedAt: now
      })

      const taskInput: TaskCreatePayload = {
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
        sourceCaptureId: savedCapture.id
      }

      createdTasks = createTasksBatch(ctx, [taskInput])
    })

    manualTx()

    return {
      mode: 'manual_created',
      bypassedAi: true,
      bypassReason,
      capture: savedCapture,
      createdTasks,
      draft: null
    }
  }

  // LOCAL-FIRST INVARIANT: Persist raw note into SQLite `captures` BEFORE any AI/network call!
  const pendingCapture = createCaptureRecord(ctx, {
    rawText: payload.rawText,
    workspaceHintId: explicitWorkspace?.id ?? null,
    status: 'pending'
  })

  if (!options.taskParser) {
    return {
      mode: 'queued_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: pendingCapture,
      createdTasks: [],
      draft: null
    }
  }

  // Exclude all `no_ai = 1` workspaces from dynamic prompt context
  const eligibleWorkspaces = activeWorkspaces
    .filter((ws) => !ws.noAi)
    .map((ws) => ({
      id: ws.id,
      name: ws.name,
      context: ws.context
    }))
  const eligibleWorkspaceIds = new Set(eligibleWorkspaces.map((w) => w.id))
  const dictionaryEntries = getDictionaryEntriesForAiPrompt(
    ctx,
    eligibleWorkspaceIds,
    explicitWorkspace?.id ?? null
  )

  try {
    const aiOutput = await options.taskParser.parse({
      captureId: pendingCapture.id,
      rawNote: parsedSyntax.cleanedText || payload.rawText.trim(),
      now: options.now,
      timeZone: options.timeZone ?? DEFAULT_TIMEZONE,
      timeConventions: loadConfiguredTimeConventions(ctx),
      eligibleWorkspaces,
      preselectedWorkspaceId: explicitWorkspace?.id ?? null,
      dictionaryEntries
    })

    // Case 1: Non-actionable input ("ừm", bare URL) -> skipped in Inbox
    if (aiOutput.tasks.length === 0 && aiOutput.questions.length === 0) {
      const skippedCapture = updateCaptureStatus(ctx, pendingCapture.id, {
        status: 'skipped',
        parsedAt: new Date().toISOString(),
        error: null
      })

      return {
        mode: 'skipped_inbox',
        bypassedAi: false,
        bypassReason: null,
        capture: skippedCapture,
        createdTasks: [],
        draft: null
      }
    }

    // Case 2: Has clarification questions (max 3) -> store in captures.draft_payload (status = 'needs_answer')
    if (aiOutput.questions.length > 0) {
      const draftCapture = updateCaptureStatus(ctx, pendingCapture.id, {
        status: 'needs_answer',
        draftPayload: JSON.stringify(aiOutput),
        error: null
      })

      return {
        mode: 'needs_answer',
        bypassedAi: false,
        bypassReason: null,
        capture: draftCapture,
        createdTasks: [],
        draft: aiOutput
      }
    }

    // Case 3: No questions -> commit all parsed tasks inside 1 single SQLite transaction!
    const confidenceThreshold = loadConfiguredConfidenceThreshold(
      ctx,
      options.confidenceThreshold
    )
    const { capture: committedCapture, createdTasks } = commitParsedOutputAtomically(ctx, {
      captureId: pendingCapture.id,
      parsedOutput: aiOutput,
      explicitWorkspace,
      eligibleWorkspaceIds,
      confidenceThreshold
    })

    return {
      mode: 'ai_parsed',
      bypassedAi: false,
      bypassReason: null,
      capture: committedCapture,
      createdTasks,
      draft: null
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Lỗi không xác định khi gọi AI'

    if (err instanceof AiMalformedSchemaError) {
      const failedCapture = updateCaptureStatus(ctx, pendingCapture.id, {
        status: 'failed',
        error: errorMessage
      })

      return {
        mode: 'failed_inbox',
        bypassedAi: false,
        bypassReason: null,
        capture: failedCapture,
        createdTasks: [],
        draft: null
      }
    }

    const queuedCapture = updateCaptureStatus(ctx, pendingCapture.id, {
      status: 'pending',
      error: errorMessage
    })

    return {
      mode: 'queued_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: queuedCapture,
      createdTasks: [],
      draft: null
    }
  }
}
