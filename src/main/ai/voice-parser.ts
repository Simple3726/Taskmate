import { Type, type Schema } from '@google/genai'
import { z } from 'zod'
import { DEFAULT_CONFIDENCE_THRESHOLD, DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import type { CaptureSubmitVoicePayload, VoiceCaptureResultDTO } from '@shared/ipc-schemas'
import {
  AVAILABLE_GEMINI_MODELS,
  buildFallbackModelChain,
  createGoogleGenAiClient,
  DEFAULT_GEMINI_MODEL,
  extractHttpStatus,
  isModelDemandOrOverloadError
} from '@main/ai/gemini-parser'
import { buildDynamicTaskParserPrompt, VIETNAMESE_TASK_PARSER_SYSTEM_INSTRUCTION } from '@main/ai/prompt'
import { AiParseOutputSchema, GEMINI_TASK_PARSE_SCHEMA, type AiParseOutput } from '@main/ai/schema'
import { commitParsedOutputAtomically } from '@main/capture/capture-service'
import type { DatabaseContext } from '@main/db/connection'
import { recordAiRun } from '@main/db/repositories/ai-run-repo'
import {
  createCaptureRecord,
  getCaptureById,
  updateCaptureStatus
} from '@main/db/repositories/capture-repo'
import { getDictionaryEntriesForAiPrompt } from '@main/db/repositories/dictionary-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { getWorkspaceById, listWorkspaces } from '@main/db/repositories/workspace-repo'

const VoiceParseOutputSchema = AiParseOutputSchema.extend({
  transcript: z.string().trim().default('')
})

const GEMINI_VOICE_PARSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    transcript: {
      type: Type.STRING,
      description: 'Nguyên văn tiếng Việt đã chuyển đổi chính xác từ đoạn ghi âm'
    },
    ...(GEMINI_TASK_PARSE_SCHEMA.properties ?? {})
  },
  required: ['transcript', 'tasks', 'questions']
}

export interface VoiceTransportInput {
  apiKey: string
  model: string
  audioBase64: string
  mimeType: string
  systemInstruction: string
  userPrompt: string
  abortSignal: AbortSignal
}

export type VoiceTransportFn = (input: VoiceTransportInput) => Promise<string>

async function defaultGeminiVoiceTransport(input: VoiceTransportInput): Promise<string> {
  const client = createGoogleGenAiClient(input.apiKey)
  const response = await client.models.generateContent({
    model: input.model,
    contents: [
      {
        inlineData: {
          mimeType: input.mimeType,
          data: input.audioBase64
        }
      },
      input.userPrompt
    ],
    config: {
      systemInstruction: input.systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_VOICE_PARSE_SCHEMA,
      temperature: 0.1,
      abortSignal: input.abortSignal
    }
  })

  return response.text ?? ''
}

export interface SubmitVoiceCaptureOptions {
  apiKey: string | null
  model?: string
  now?: Date
  voiceTransportFn?: VoiceTransportFn
}

export async function submitVoiceCapture(
  ctx: DatabaseContext,
  payload: CaptureSubmitVoicePayload,
  options: SubmitVoiceCaptureOptions
): Promise<VoiceCaptureResultDTO> {
  const now = options.now ?? new Date()

  // Strict FR-01 / AGENTS.md privacy gate: never send audio for a `no_ai = 1` workspace
  if (payload.selectedWorkspaceId) {
    const selectedWs = getWorkspaceById(ctx, payload.selectedWorkspaceId)
    if (selectedWs?.noAi) {
      throw new Error(
        `Workspace "${selectedWs.name}" đang bật chế độ Thủ công (không gửi AI), nên không thể gửi âm thanh lên Gemini.`
      )
    }
  }

  const apiKey = options.apiKey?.trim() || null
  if (!apiKey) {
    throw new Error('Vui lòng nhập Gemini API key trong Cài đặt để dùng tính năng Nhập giọng nói.')
  }

  // Write-before-AI local-first invariant
  const capture = createCaptureRecord(ctx, {
    rawText: '[Đang xử lý ghi âm giọng nói...]',
    workspaceHintId: payload.selectedWorkspaceId ?? null,
    status: 'pending'
  })

  const allWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const eligibleWorkspaces = allWorkspaces
    .filter((ws) => !ws.noAi)
    .map((ws) => ({ id: ws.id, name: ws.name, context: ws.context }))
  const eligibleIds = new Set(eligibleWorkspaces.map((w) => w.id))
  const dictEntries = getDictionaryEntriesForAiPrompt(
    ctx,
    eligibleIds,
    payload.selectedWorkspaceId ?? null
  ).map((d) => ({ term: d.term, meaning: d.meaning, workspaceId: d.workspaceId }))

  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const basePrompt = buildDynamicTaskParserPrompt({
    captureId: capture.id,
    rawNote:
      '(Nội dung nằm trong file âm thanh đính kèm. Hãy chép lại chính xác tiếng Việt vào trường `transcript`, sau đó tách công việc vào `tasks` và câu hỏi làm rõ nếu thực sự cần vào `questions`.)',
    now,
    timeZone,
    preselectedWorkspaceId: payload.selectedWorkspaceId ?? null,
    eligibleWorkspaces,
    dictionaryEntries: dictEntries
  })

  const preferredModel =
    options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
  const candidateModels = buildFallbackModelChain(preferredModel, AVAILABLE_GEMINI_MODELS)
  const transport = options.voiceTransportFn ?? defaultGeminiVoiceTransport

  let rawJsonText = ''
  let lastError: unknown = null

  for (let i = 0; i < candidateModels.length; i++) {
    const activeModel = candidateModels[i] ?? preferredModel
    const startedAt = performance.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)

    try {
      rawJsonText = await transport({
        apiKey,
        model: activeModel,
        audioBase64: payload.audioBase64,
        mimeType: payload.mimeType,
        systemInstruction: VIETNAMESE_TASK_PARSER_SYSTEM_INSTRUCTION,
        userPrompt: basePrompt,
        abortSignal: controller.signal
      })

      recordAiRun(ctx, {
        captureId: capture.id,
        model: activeModel,
        inputPayload: { mode: 'voice_capture', mimeType: payload.mimeType, attempt: i + 1 },
        outputPayload: rawJsonText,
        latencyMs: performance.now() - startedAt,
        error: null
      })
      lastError = null
      break
    } catch (err) {
      lastError = err
      const status = extractHttpStatus(err)
      recordAiRun(ctx, {
        captureId: capture.id,
        model: activeModel,
        inputPayload: { mode: 'voice_capture', mimeType: payload.mimeType, attempt: i + 1 },
        outputPayload: null,
        latencyMs: performance.now() - startedAt,
        error: err instanceof Error ? err.message : String(err)
      })
      const canRotate =
        isModelDemandOrOverloadError(err, status) || (i > 0 && status === 404)
      if (!canRotate || i === candidateModels.length - 1) {
        break
      }
    } finally {
      clearTimeout(timer)
    }
  }

  if (lastError || !rawJsonText) {
    const errMsg =
      lastError instanceof Error ? lastError.message : 'Không thể phân tích đoạn ghi âm bằng Gemini'
    const failedCap = updateCaptureStatus(ctx, capture.id, {
      status: 'failed',
      error: errMsg
    })
    return {
      mode: 'failed_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: failedCap,
      createdTasks: [],
      draft: null,
      transcript: ''
    }
  }

  let parsedVoice: z.infer<typeof VoiceParseOutputSchema>
  try {
    parsedVoice = VoiceParseOutputSchema.parse(JSON.parse(rawJsonText))
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Kết quả JSON giọng nói không hợp lệ'
    const failedCap = updateCaptureStatus(ctx, capture.id, {
      status: 'failed',
      error: errMsg
    })
    return {
      mode: 'failed_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: failedCap,
      createdTasks: [],
      draft: null,
      transcript: ''
    }
  }

  const transcript = parsedVoice.transcript || '[Ghi âm giọng nói]'
  ctx.sqlite.prepare('UPDATE captures SET raw_text = ? WHERE id = ?').run(transcript, capture.id)

  const aiResult: AiParseOutput = {
    tasks: parsedVoice.tasks,
    questions: parsedVoice.questions
  }

  if (aiResult.tasks.length === 0 && aiResult.questions.length === 0) {
    const skippedCap = updateCaptureStatus(ctx, capture.id, {
      status: 'skipped',
      parsedAt: now.toISOString(),
      error: null
    })
    return {
      mode: 'skipped_inbox',
      bypassedAi: false,
      bypassReason: null,
      capture: skippedCap,
      createdTasks: [],
      draft: aiResult,
      transcript
    }
  }

  if (aiResult.questions.length > 0) {
    const draftCap = updateCaptureStatus(ctx, capture.id, {
      status: 'needs_answer',
      draftPayload: JSON.stringify(aiResult),
      parsedAt: now.toISOString(),
      error: null
    })
    return {
      mode: 'needs_answer',
      bypassedAi: false,
      bypassReason: null,
      capture: draftCap,
      createdTasks: [],
      draft: aiResult,
      transcript
    }
  }

  const rawThreshold = getSetting(ctx, SETTING_KEYS.CONFIDENCE_THRESHOLD)
  const threshold =
    rawThreshold && Number.isFinite(Number(rawThreshold))
      ? Number(rawThreshold)
      : DEFAULT_CONFIDENCE_THRESHOLD

  const explicitWorkspace = payload.selectedWorkspaceId
    ? getWorkspaceById(ctx, payload.selectedWorkspaceId)
    : null

  const { capture: parsedCap, createdTasks } = commitParsedOutputAtomically(ctx, {
    captureId: capture.id,
    parsedOutput: aiResult,
    explicitWorkspace,
    eligibleWorkspaceIds: eligibleIds,
    confidenceThreshold: threshold
  })

  return {
    mode: 'ai_parsed',
    bypassedAi: false,
    bypassReason: null,
    capture: getCaptureById(ctx, parsedCap.id) ?? parsedCap,
    createdTasks,
    draft: aiResult,
    transcript
  }
}
