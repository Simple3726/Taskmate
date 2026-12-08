import { Type, type Schema } from '@google/genai'
import { z } from 'zod'
import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import { getTodayFloatingDate } from '@shared/date-format'
import type {
  CommitExtractedActionsPayload,
  ExtractActionsPayload,
  ExtractActionsResultDTO,
  ExtractedActionItemDTO,
  TaskDTO
} from '@shared/ipc-schemas'
import {
  AVAILABLE_GEMINI_MODELS,
  buildFallbackModelChain,
  createGoogleGenAiClient,
  DEFAULT_GEMINI_MODEL,
  extractHttpStatus,
  isModelDemandOrOverloadError
} from '@main/ai/gemini-parser'
import type { DatabaseContext } from '@main/db/connection'
import { recordAiRun } from '@main/db/repositories/ai-run-repo'
import { createCaptureRecord, updateCaptureStatus } from '@main/db/repositories/capture-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { createTasksBatch } from '@main/db/repositories/task-repo'
import {
  getDefaultWorkspace,
  getWorkspaceById,
  listWorkspaces
} from '@main/db/repositories/workspace-repo'

const ExtractedResponseSchema = z.object({
  summary: z.string().trim().default(''),
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        description: z.string().trim().max(2000).optional().default(''),
        due_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional()
          .default(null),
        due_time: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .nullable()
          .optional()
          .default(null),
        duration_minutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
        priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
        workspace_id: z.string().nullable().optional().default(null),
        tags: z.array(z.string().trim().min(1).max(50)).max(8).optional().default([])
      })
    )
    .max(30)
})

const GEMINI_EXTRACT_ACTIONS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Tóm tắt 1-2 câu ngắn về biên bản hoặc email vừa phân tích'
    },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          due_date: { type: Type.STRING, nullable: true },
          due_time: { type: Type.STRING, nullable: true },
          duration_minutes: { type: Type.INTEGER, nullable: true },
          priority: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
          workspace_id: { type: Type.STRING, nullable: true },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ['title', 'priority']
      }
    }
  },
  required: ['summary', 'items']
}

function extractOfflineActionItemsHeuristic(
  documentText: string,
  defaultWorkspaceId: string
): ExtractedActionItemDTO[] {
  const lines = documentText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 6)

  const actionVerbRegex =
    /^(?:[-*•\d.)]+\s*)?(?:cần|phải|gửi|làm|nộp|kiểm tra|check|review|fix|tạo|viết|họp|gọi|nhắn|cập nhật|update|deploy|chuẩn bị|xác nhận|hoàn thành|todo|action)/iu

  const results: ExtractedActionItemDTO[] = []
  for (const line of lines) {
    if (actionVerbRegex.test(line)) {
      const cleanTitle = line.replace(/^[-*•\d.)]+\s*/, '').slice(0, 180)
      if (cleanTitle.length >= 4) {
        results.push({
          title: cleanTitle,
          description: 'Trích xuất cục bộ từ văn bản đã dán',
          dueDate: null,
          dueTime: null,
          durationMinutes: null,
          priority: /gấp|khẩn|urgent|asap/i.test(cleanTitle) ? 'high' : 'medium',
          workspaceId: defaultWorkspaceId,
          tags: []
        })
      }
    }
    if (results.length >= 12) break
  }

  return results
}

export interface ExtractActionItemsOptions {
  apiKey: string | null
  model?: string
  now?: Date
  aiTransportFn?: (params: { prompt: string; apiKey: string; model: string }) => Promise<string>
}

async function defaultGeminiExtractTransport(params: {
  prompt: string
  apiKey: string
  model: string
}): Promise<string> {
  const client = createGoogleGenAiClient(params.apiKey)
  const candidates = buildFallbackModelChain(params.model, AVAILABLE_GEMINI_MODELS)
  let lastError: unknown = null

  for (let i = 0; i < candidates.length; i++) {
    const activeModel = candidates[i] ?? params.model
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25_000)
    try {
      const resp = await client.models.generateContent({
        model: activeModel,
        contents: params.prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_EXTRACT_ACTIONS_SCHEMA,
          temperature: 0.15,
          abortSignal: controller.signal
        }
      })
      return (resp.text ?? '').trim()
    } catch (err) {
      lastError = err
      const status = extractHttpStatus(err)
      const canRotate =
        isModelDemandOrOverloadError(err, status) || (i > 0 && status === 404)
      if (!canRotate || i === candidates.length - 1) {
        throw err
      }
    } finally {
      clearTimeout(timer)
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Không thể trích xuất action items')
}

export async function extractActionItemsFromDocument(
  ctx: DatabaseContext,
  payload: ExtractActionsPayload,
  options: ExtractActionItemsOptions
): Promise<ExtractActionsResultDTO> {
  const now = options.now ?? new Date()
  const defaultWs = getDefaultWorkspace(ctx)

  if (payload.workspaceId) {
    const selectedWs = getWorkspaceById(ctx, payload.workspaceId)
    if (selectedWs?.noAi) {
      throw new Error(
        `Workspace "${selectedWs.name}" đang bật chế độ Thủ công (no_ai), không gửi nội dung biên bản/email lên Gemini.`
      )
    }
  }

  // Write-before-AI local-first invariant
  const capture = createCaptureRecord(ctx, {
    rawText: `[${payload.sourceLabel}] ${payload.documentText.slice(0, 4800)}`,
    workspaceHintId: payload.workspaceId ?? null,
    status: 'pending'
  })

  const apiKey = options.apiKey?.trim() || null
  const targetWsId = payload.workspaceId ?? defaultWs.id

  if (!apiKey) {
    const heuristicItems = extractOfflineActionItemsHeuristic(payload.documentText, targetWsId)
    return {
      captureId: capture.id,
      source: 'offline_fallback',
      summary: 'Chưa cấu hình Gemini API key — đã lọc sơ bộ các dòng có động từ hành động cục bộ.',
      items: heuristicItems
    }
  }

  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const todayDate = getTodayFloatingDate(now, timeZone)
  const eligibleWorkspaces = listWorkspaces(ctx, { includeArchived: false }).filter(
    (w) => !w.noAi
  )
  const eligibleIdSet = new Set(eligibleWorkspaces.map((w) => w.id))

  const prompt = [
    'Bạn là trợ lý trích xuất đầu việc (Action Items) từ biên bản họp, email hoặc tin nhắn nhóm cho ứng dụng Taskmate.',
    `Ngày hôm nay (${timeZone}): ${todayDate}.`,
    'Hãy đọc kỹ văn bản dưới đây và CHỈ trích xuất các công việc/hành động cụ thể cần thực hiện (bỏ qua lời chào, thông tin tham khảo thuần túy, tán gẫu).',
    'Với mỗi đầu việc: đặt `title` ngắn gọn rõ hành động, trích dẫn ngắn ngữ cảnh hoặc người liên quan vào `description`, suy ra `due_date` (YYYY-MM-DD) và `due_time` (HH:mm hoặc null) nếu văn bản có đề cập, không bịa hạn nếu không nói.',
    `Danh sách Workspace khả dụng: ${eligibleWorkspaces.map((w) => `[id=${w.id}] ${w.name}: ${w.context}`).join(' | ')}`,
    payload.workspaceId ? `Workspace ưu tiên người dùng đã chọn: ${payload.workspaceId}` : '',
    '--- NỘI DUNG VĂN BẢN ---',
    payload.documentText
  ]
    .filter(Boolean)
    .join('\n')

  const model =
    options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
  const transport = options.aiTransportFn ?? defaultGeminiExtractTransport
  const startedAt = performance.now()

  try {
    const raw = await transport({ prompt, apiKey, model })
    const parsed = ExtractedResponseSchema.parse(JSON.parse(raw))

    recordAiRun(ctx, {
      captureId: capture.id,
      model,
      inputPayload: { mode: 'extract_actions', length: payload.documentText.length },
      outputPayload: raw,
      latencyMs: performance.now() - startedAt,
      error: null
    })

    const mappedItems: ExtractedActionItemDTO[] = parsed.items.map((item) => {
      const wsCandidate =
        payload.workspaceId ??
        (item.workspace_id && eligibleIdSet.has(item.workspace_id)
          ? item.workspace_id
          : defaultWs.id)
      return {
        title: item.title,
        description: item.description,
        dueDate: item.due_date,
        dueTime: item.due_date ? item.due_time : null,
        durationMinutes: item.duration_minutes,
        priority: item.priority,
        workspaceId: wsCandidate,
        tags: item.tags
      }
    })

    return {
      captureId: capture.id,
      source: 'ai',
      summary: parsed.summary || `Đã trích xuất ${mappedItems.length} đầu việc cần làm.`,
      items: mappedItems
    }
  } catch (err) {
    recordAiRun(ctx, {
      captureId: capture.id,
      model,
      inputPayload: { mode: 'extract_actions', length: payload.documentText.length },
      outputPayload: null,
      latencyMs: performance.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    })

    const heuristicItems = extractOfflineActionItemsHeuristic(payload.documentText, targetWsId)
    return {
      captureId: capture.id,
      source: 'offline_fallback',
      summary: 'Không thể kết nối AI — đã lọc tạm các dòng hành động cục bộ để bạn xem trước.',
      items: heuristicItems
    }
  }
}

export function commitExtractedActionItems(
  ctx: DatabaseContext,
  payload: CommitExtractedActionsPayload,
  now: Date = new Date()
): TaskDTO[] {
  const defaultWs = getDefaultWorkspace(ctx)
  const created = createTasksBatch(
    ctx,
    payload.items.map((item) => ({
      title: item.title,
      description: item.description ?? '',
      dueDate: item.dueDate ?? null,
      dueTime: item.dueDate ? (item.dueTime ?? null) : null,
      durationMinutes: item.durationMinutes ?? null,
      priority: item.priority ?? 'medium',
      workspaceId: item.workspaceId ?? defaultWs.id,
      tags: item.tags ?? [],
      sourceCaptureId: payload.captureId
    }))
  )

  updateCaptureStatus(ctx, payload.captureId, {
    status: 'parsed',
    parsedAt: now.toISOString(),
    error: null
  })

  return created
}
