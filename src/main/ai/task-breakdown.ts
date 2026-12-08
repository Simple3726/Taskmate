import { Type, type Schema } from '@google/genai'
import { z } from 'zod'
import { SETTING_KEYS } from '@shared/constants'
import type { TaskBreakdownResultDTO, TaskBreakdownSuggestionDTO } from '@shared/ipc-schemas'
import {
  AVAILABLE_GEMINI_MODELS,
  buildFallbackModelChain,
  createGoogleGenAiClient,
  DEFAULT_GEMINI_MODEL,
  extractHttpStatus,
  isModelDemandOrOverloadError
} from '@main/ai/gemini-parser'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting } from '@main/db/repositories/settings-repo'
import { getTaskById } from '@main/db/repositories/task-repo'
import { getWorkspaceById } from '@main/db/repositories/workspace-repo'

const BreakdownResponseSchema = z.object({
  subtasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        estimated_minutes: z.number().int().min(5).max(480).nullable().optional()
      })
    )
    .min(1)
    .max(8)
})

const GEMINI_BREAKDOWN_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    subtasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Bước nhỏ cụ thể, hành động được ngay (tiếng Việt ngắn gọn)'
          },
          estimated_minutes: {
            type: Type.INTEGER,
            nullable: true,
            description: 'Thời lượng ước tính bằng phút (VD: 15, 30, 45)'
          }
        },
        required: ['title']
      }
    }
  },
  required: ['subtasks']
}

function buildOfflineBreakdownFallback(title: string): TaskBreakdownSuggestionDTO[] {
  return [
    { title: `Xác định yêu cầu và phạm vi cho "${title}"`, estimatedMinutes: 15 },
    { title: `Thực hiện phần nội dung chính của "${title}"`, estimatedMinutes: 45 },
    { title: `Rà soát lại kết quả và hoàn thiện "${title}"`, estimatedMinutes: 15 }
  ]
}

export interface GenerateTaskBreakdownOptions {
  apiKey: string | null
  model?: string
  aiTransportFn?: (params: { prompt: string; apiKey: string; model: string }) => Promise<string>
}

async function defaultGeminiBreakdownTransport(params: {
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
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const resp = await client.models.generateContent({
        model: activeModel,
        contents: params.prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_BREAKDOWN_SCHEMA,
          temperature: 0.25,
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

  throw lastError instanceof Error ? lastError : new Error('Không thể gọi Gemini Task Breakdown')
}

export async function generateTaskBreakdown(
  ctx: DatabaseContext,
  taskId: string,
  options: GenerateTaskBreakdownOptions
): Promise<TaskBreakdownResultDTO> {
  const task = getTaskById(ctx, taskId)
  if (!task) {
    throw new Error('Không tìm thấy công việc cần chia nhỏ')
  }

  const ws = getWorkspaceById(ctx, task.workspaceId)
  if (ws?.noAi) {
    throw new Error(
      `Workspace "${ws.name}" đang bật chế độ Thủ công (no_ai), không gửi nội dung task lên Gemini.`
    )
  }

  const apiKey = options.apiKey?.trim() || null
  if (!apiKey) {
    return {
      taskId: task.id,
      source: 'offline_fallback',
      subtasks: buildOfflineBreakdownFallback(task.title)
    }
  }

  const existingSubtasksText =
    task.subtasks.length > 0
      ? `Các việc con hiện đã có (không lặp lại): ${task.subtasks.map((s) => s.title).join('; ')}`
      : ''

  const prompt = [
    'Bạn là trợ lý quản lý công việc tiếng Việt (Taskmate).',
    'Hãy chia nhỏ công việc sau thành 3 đến 6 bước con (subtask 1 cấp) cụ thể, rõ hành động, theo trình tự hợp lý.',
    `Tiêu đề công việc: ${task.title}`,
    task.description ? `Mô tả chi tiết: ${task.description.slice(0, 1500)}` : '',
    ws?.context ? `Ngữ cảnh Workspace (${ws.name}): ${ws.context}` : '',
    task.durationMinutes ? `Tổng thời lượng dự kiến: ${task.durationMinutes} phút` : '',
    existingSubtasksText
  ]
    .filter(Boolean)
    .join('\n')

  const model =
    options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
  const transport = options.aiTransportFn ?? defaultGeminiBreakdownTransport

  try {
    const raw = await transport({ prompt, apiKey, model })
    const parsed = BreakdownResponseSchema.parse(JSON.parse(raw))
    return {
      taskId: task.id,
      source: 'ai',
      subtasks: parsed.subtasks.map((s) => ({
        title: s.title,
        estimatedMinutes: s.estimated_minutes ?? null
      }))
    }
  } catch {
    return {
      taskId: task.id,
      source: 'offline_fallback',
      subtasks: buildOfflineBreakdownFallback(task.title)
    }
  }
}
