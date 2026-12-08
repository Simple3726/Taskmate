import { GoogleGenAI } from '@google/genai'
import type { DatabaseContext } from '@main/db/connection'
import { recordAiRun } from '@main/db/repositories/ai-run-repo'
import {
  buildDraftRefinementPrompt,
  buildDynamicTaskParserPrompt,
  VIETNAMESE_TASK_PARSER_SYSTEM_INSTRUCTION
} from './prompt'
import { AiParseOutputSchema, GEMINI_TASK_PARSE_SCHEMA, type AiParseOutput } from './schema'
import {
  AiMalformedSchemaError,
  AiMissingApiKeyError,
  AiTransientNetworkError,
  type DraftRefinementInput,
  type TaskParser,
  type TaskParserInput
} from './types'

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
export const AVAILABLE_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.8-flash',
  'gemini-flash-latest'
] as const
export const DEFAULT_AI_TIMEOUT_MS = 20_000
export const MAX_429_RETRIES = 3
export const MAX_DEMAND_FALLBACK_RETRIES = 4
export const MODEL_OVERLOAD_COOLDOWN_MS = 45_000
export const MAX_SCHEMA_RETRIES = 1

export interface GeminiRawTransportInput {
  apiKey: string
  model: string
  systemInstruction: string
  userPrompt: string
  abortSignal: AbortSignal
}

export type GeminiRawTransportFn = (input: GeminiRawTransportInput) => Promise<string>

export function extractHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined
  const maybeStatus =
    (err as { status?: unknown; statusCode?: unknown; code?: unknown }).status ??
    (err as { statusCode?: unknown }).statusCode ??
    (err as { code?: unknown }).code
  if (typeof maybeStatus === 'number') return maybeStatus
  const msg = err instanceof Error ? err.message : String(err)
  if (/\b429\b|RESOURCE_EXHAUSTED|rate limit|too many requests|quota/i.test(msg)) return 429
  if (
    /\b503\b|\b529\b|UNAVAILABLE|high demand|experiencing high demand|overloaded|capacity/i.test(
      msg
    )
  ) {
    return 503
  }
  if (/\b404\b|NOT_FOUND/i.test(msg)) return 404
  if (/\b50[024]\b|INTERNAL|BAD_GATEWAY|GATEWAY_TIMEOUT/i.test(msg)) return 502
  return undefined
}

export function isModelDemandOrOverloadError(err: unknown, status?: number): boolean {
  const effectiveStatus = status ?? extractHttpStatus(err)
  if (
    effectiveStatus === 429 ||
    effectiveStatus === 503 ||
    effectiveStatus === 529 ||
    effectiveStatus === 500 ||
    effectiveStatus === 502 ||
    effectiveStatus === 504
  ) {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /high demand|experiencing high demand|overloaded|UNAVAILABLE|RESOURCE_EXHAUSTED|rate limit|too many requests|quota|capacity|temporarily unavailable/i.test(
    msg
  )
}

export function buildFallbackModelChain(
  primaryModel: string,
  fallbackPool: readonly string[] = AVAILABLE_GEMINI_MODELS,
  cooldownUntilByModel?: ReadonlyMap<string, number>,
  nowMs: number = Date.now()
): string[] {
  const uniqueOrder: string[] = []
  const pushUnique = (m: string) => {
    const clean = m.trim()
    if (clean && !uniqueOrder.includes(clean)) {
      uniqueOrder.push(clean)
    }
  }

  pushUnique(primaryModel)
  for (const candidate of fallbackPool) {
    pushUnique(candidate)
  }

  if (!cooldownUntilByModel || cooldownUntilByModel.size === 0) {
    return uniqueOrder
  }

  const healthy: string[] = []
  const coolingDown: string[] = []
  for (const m of uniqueOrder) {
    const until = cooldownUntilByModel.get(m) ?? 0
    if (until > nowMs) {
      coolingDown.push(m)
    } else {
      healthy.push(m)
    }
  }

  // Always try healthy models first; keep cooling-down models at the tail as last resort
  return [...healthy, ...coolingDown]
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /abort|timed?\s*out|timeout|network|fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(
    msg
  )
}

export function createGoogleGenAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey: apiKey.trim() })
}

async function defaultGeminiSdkTransport(input: GeminiRawTransportInput): Promise<string> {
  const client = createGoogleGenAiClient(input.apiKey)
  const response = await client.models.generateContent({
    model: input.model,
    contents: input.userPrompt,
    config: {
      systemInstruction: input.systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_TASK_PARSE_SCHEMA,
      temperature: 0.1,
      abortSignal: input.abortSignal
    }
  })

  return response.text ?? ''
}

export interface GeminiTaskParserOptions {
  dbCtx: DatabaseContext
  getApiKey: () => string | null
  getModel?: () => string
  fallbackModels?: readonly string[]
  cooldownMs?: number
  timeoutMs?: number
  baseBackoffMs?: number
  sleepFn?: (ms: number) => Promise<void>
  transportFn?: GeminiRawTransportFn
}

export class GeminiTaskParser implements TaskParser {
  private readonly dbCtx: DatabaseContext
  private readonly getApiKey: () => string | null
  private readonly getModel: () => string
  private readonly fallbackModels: readonly string[]
  private readonly cooldownMs: number
  private readonly cooldownUntilByModel = new Map<string, number>()
  private readonly timeoutMs: number
  private readonly baseBackoffMs: number
  private readonly sleepFn: (ms: number) => Promise<void>
  private readonly transportFn: GeminiRawTransportFn

  constructor(options: GeminiTaskParserOptions) {
    this.dbCtx = options.dbCtx
    this.getApiKey = options.getApiKey
    this.getModel = options.getModel ?? (() => DEFAULT_GEMINI_MODEL)
    this.fallbackModels = options.fallbackModels ?? AVAILABLE_GEMINI_MODELS
    this.cooldownMs = options.cooldownMs ?? MODEL_OVERLOAD_COOLDOWN_MS
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS
    this.baseBackoffMs = options.baseBackoffMs ?? 300
    this.sleepFn =
      options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.transportFn = options.transportFn ?? defaultGeminiSdkTransport
  }

  public async parse(input: TaskParserInput): Promise<AiParseOutput> {
    const apiKey = this.getApiKey()?.trim()
    if (!apiKey) {
      throw new AiMissingApiKeyError()
    }

    const model = this.getModel()
    const userPrompt = buildDynamicTaskParserPrompt(input)

    let schemaAttempts = 0
    while (schemaAttempts <= MAX_SCHEMA_RETRIES) {
      const { rawJsonText, usedModel } = await this.callWithDemandModelFallback({
        captureId: input.captureId,
        apiKey,
        preferredModel: model,
        userPrompt,
        rawNote: input.rawNote
      })

      try {
        const parsedJson: unknown = JSON.parse(rawJsonText)
        const validated = AiParseOutputSchema.parse(parsedJson)
        return validated
      } catch (validationErr) {
        const errMsg =
          validationErr instanceof Error ? validationErr.message : 'Invalid JSON schema from Gemini'

        recordAiRun(this.dbCtx, {
          captureId: input.captureId,
          model: usedModel,
          inputPayload: { rawNote: input.rawNote, schemaRetry: schemaAttempts },
          outputPayload: rawJsonText,
          latencyMs: 0,
          error: `SchemaValidationError: ${errMsg}`
        })

        if (schemaAttempts >= MAX_SCHEMA_RETRIES) {
          throw new AiMalformedSchemaError(
            `Gemini trả về sai định dạng JSON sau khi thử lại: ${errMsg}`
          )
        }
        schemaAttempts++
      }
    }

    throw new AiMalformedSchemaError('Không thể xác thực kết quả JSON từ Gemini')
  }

  public async refineDraft(input: DraftRefinementInput): Promise<AiParseOutput> {
    const apiKey = this.getApiKey()?.trim()
    if (!apiKey) {
      throw new AiMissingApiKeyError()
    }

    const model = this.getModel()
    const userPrompt = buildDraftRefinementPrompt(input)

    let schemaAttempts = 0
    while (schemaAttempts <= MAX_SCHEMA_RETRIES) {
      const { rawJsonText, usedModel } = await this.callWithDemandModelFallback({
        captureId: input.captureId,
        apiKey,
        preferredModel: model,
        userPrompt,
        rawNote: `${input.rawNote} [refine]`
      })

      try {
        const parsedJson: unknown = JSON.parse(rawJsonText)
        const validated = AiParseOutputSchema.parse(parsedJson)
        // Hard FR-06 invariant: NEVER ask a second round of clarification questions
        return {
          tasks: validated.tasks,
          questions: []
        }
      } catch (validationErr) {
        const errMsg =
          validationErr instanceof Error ? validationErr.message : 'Invalid JSON schema from Gemini'

        recordAiRun(this.dbCtx, {
          captureId: input.captureId,
          model: usedModel,
          inputPayload: { rawNote: input.rawNote, refineRetry: schemaAttempts },
          outputPayload: rawJsonText,
          latencyMs: 0,
          error: `RefineSchemaValidationError: ${errMsg}`
        })

        if (schemaAttempts >= MAX_SCHEMA_RETRIES) {
          throw new AiMalformedSchemaError(
            `Gemini trả về sai định dạng khi cập nhật câu trả lời: ${errMsg}`
          )
        }
        schemaAttempts++
      }
    }

    throw new AiMalformedSchemaError('Không thể cập nhật bản nháp từ câu trả lời tự do')
  }

  private async callWithDemandModelFallback(params: {
    captureId: string
    apiKey: string
    preferredModel: string
    userPrompt: string
    rawNote: string
  }): Promise<{ rawJsonText: string; usedModel: string }> {
    const candidateModels = buildFallbackModelChain(
      params.preferredModel,
      this.fallbackModels,
      this.cooldownUntilByModel
    )
    const maxRetries = Math.max(MAX_DEMAND_FALLBACK_RETRIES, candidateModels.length - 1)
    let attempt = 0

    while (true) {
      const activeModel =
        candidateModels[attempt % candidateModels.length] ?? params.preferredModel
      const startedAt = performance.now()
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.timeoutMs)

      try {
        const text = await this.transportFn({
          apiKey: params.apiKey,
          model: activeModel,
          systemInstruction: VIETNAMESE_TASK_PARSER_SYSTEM_INSTRUCTION,
          userPrompt: params.userPrompt,
          abortSignal: controller.signal
        })

        // Model succeeded -> clear any temporary demand cooldown
        this.cooldownUntilByModel.delete(activeModel)

        const latencyMs = performance.now() - startedAt
        recordAiRun(this.dbCtx, {
          captureId: params.captureId,
          model: activeModel,
          inputPayload: {
            rawNote: params.rawNote,
            attempt: attempt + 1,
            ...(activeModel !== params.preferredModel
              ? { fallbackFromModel: params.preferredModel }
              : {})
          },
          outputPayload: text,
          latencyMs,
          error: null
        })

        return { rawJsonText: text, usedModel: activeModel }
      } catch (err) {
        const latencyMs = performance.now() - startedAt
        const status = extractHttpStatus(err)
        const errMessage = err instanceof Error ? err.message : String(err)

        recordAiRun(this.dbCtx, {
          captureId: params.captureId,
          model: activeModel,
          inputPayload: {
            rawNote: params.rawNote,
            attempt: attempt + 1,
            ...(activeModel !== params.preferredModel
              ? { fallbackFromModel: params.preferredModel }
              : {})
          },
          outputPayload: null,
          latencyMs,
          error: errMessage
        })

        const isDemandOverload = isModelDemandOrOverloadError(err, status)
        const isUnavailableFallbackModel = attempt > 0 && status === 404

        if (isDemandOverload || isUnavailableFallbackModel) {
          if (this.cooldownMs > 0) {
            this.cooldownUntilByModel.set(activeModel, Date.now() + this.cooldownMs)
          }

          if (attempt < maxRetries && candidateModels.length > 0) {
            const delayMs = isUnavailableFallbackModel
              ? 0
              : this.baseBackoffMs * Math.pow(2, attempt)
            attempt++
            if (delayMs > 0) {
              await this.sleepFn(delayMs)
            }
            continue
          }

          throw new AiTransientNetworkError(
            `Tất cả model Gemini dự phòng đều đang quá tải nhu cầu (HTTP ${status ?? 503}) sau ${attempt + 1} lần thử đổi model: ${errMessage}`,
            status ?? 503
          )
        }

        if (isAbortOrTimeoutError(err)) {
          throw new AiTransientNetworkError(
            `Lỗi kết nối hoặc hết thời gian chờ Gemini (${Math.round(this.timeoutMs / 1000)}s): ${errMessage}`,
            status
          )
        }

        throw new AiTransientNetworkError(`Không thể gọi Gemini API: ${errMessage}`, status)
      } finally {
        clearTimeout(timer)
      }
    }
  }
}
