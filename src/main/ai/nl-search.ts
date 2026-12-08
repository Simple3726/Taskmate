import { Type, type Schema } from '@google/genai'
import { z } from 'zod'
import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import { addDaysToFloatingDate, getTodayFloatingDate } from '@shared/date-format'
import type {
  CaptureDTO,
  NaturalLanguageSearchResultDTO,
  TaskDTO,
  TaskPriority,
  TaskStatus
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
import { getSetting } from '@main/db/repositories/settings-repo'
import { listTasks } from '@main/db/repositories/task-repo'
import { listWorkspaces } from '@main/db/repositories/workspace-repo'

const NlQueryPlanSchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(60)).max(6).default([]),
  date_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  date_to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  overdue_only: z.boolean().optional().default(false),
  priority: z.enum(['low', 'medium', 'high']).nullable().optional().default(null),
  status: z.enum(['todo', 'doing', 'done']).nullable().optional().default(null),
  include_done: z.boolean().optional().default(false),
  workspace_id: z.string().nullable().optional().default(null),
  tag: z.string().nullable().optional().default(null),
  search_captures: z.boolean().optional().default(true),
  summary: z.string().trim().optional().default('')
})

type NlQueryPlan = z.infer<typeof NlQueryPlanSchema>

const GEMINI_NL_SEARCH_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    keywords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Các từ khóa chính (tên người, chủ đề, môn học, dự án), bỏ từ để hỏi'
    },
    date_from: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD bắt đầu khoảng ngày' },
    date_to: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD kết thúc khoảng ngày' },
    overdue_only: { type: Type.BOOLEAN },
    priority: { type: Type.STRING, enum: ['low', 'medium', 'high'], nullable: true },
    status: { type: Type.STRING, enum: ['todo', 'doing', 'done'], nullable: true },
    include_done: { type: Type.BOOLEAN },
    workspace_id: { type: Type.STRING, nullable: true },
    tag: { type: Type.STRING, nullable: true },
    search_captures: { type: Type.BOOLEAN },
    summary: { type: Type.STRING, description: 'Mô tả ngắn điều kiện tìm kiếm bằng tiếng Việt' }
  },
  required: ['keywords', 'overdue_only', 'include_done', 'search_captures', 'summary']
}

const QUERY_FILLER_REGEX =
  /(?:^|\s)(?:những|các|công\s*việc|việc|task|ghi\s*chú|note|có|gì|nào|liên\s*quan|đến|tới|về|của|cho|trong|ở|tìm|kiếm|xem|hiện|lọc|chưa\s*xong|đã\s*xong|hoàn\s*thành|quá\s*hạn|trễ\s*hạn|gấp|khẩn|ưu\s*tiên\s*cao|hôm\s*nay|ngày\s*mai|tuần\s*này|tuần\s*sau|tuần\s*tới|tháng\s*này|biên\s*bản)(?=\s|$)/giu

export function parseLocalVietnameseSearchQuery(
  query: string,
  todayDate: string,
  workspaces: Array<{ id: string; name: string }>
): NlQueryPlan {
  const norm = query.normalize('NFC').toLocaleLowerCase('vi-VN')

  let dateFrom: string | null = null
  let dateTo: string | null = null
  let overdueOnly = false
  let priority: TaskPriority | null = null
  let status: TaskStatus | null = null
  let includeDone = false
  let workspaceId: string | null = null

  if (/quá\s*hạn|trễ\s*hạn|overdue/i.test(norm)) {
    overdueOnly = true
  } else if (/hôm\s*nay|today/i.test(norm)) {
    dateFrom = todayDate
    dateTo = todayDate
  } else if (/ngày\s*mai|(?<![\p{L}\p{N}])mai(?![\p{L}\p{N}])/iu.test(norm)) {
    const tomorrow = addDaysToFloatingDate(todayDate, 1)
    dateFrom = tomorrow
    dateTo = tomorrow
  } else if (/tuần\s*sau|tuần\s*tới/i.test(norm)) {
    dateFrom = addDaysToFloatingDate(todayDate, 1)
    dateTo = addDaysToFloatingDate(todayDate, 14)
  } else if (/tuần\s*này/i.test(norm)) {
    dateFrom = todayDate
    dateTo = addDaysToFloatingDate(todayDate, 7)
  }

  if (/gấp|khẩn|ưu\s*tiên\s*cao|quan\s*trọng|high/i.test(norm)) {
    priority = 'high'
  } else if (/ưu\s*tiên\s*thấp|nhẹ/i.test(norm)) {
    priority = 'low'
  }

  if (/đã\s*xong|hoàn\s*thành|done/i.test(norm) && !/chưa\s*xong|chưa\s*hoàn\s*thành/i.test(norm)) {
    status = 'done'
    includeDone = true
  } else if (/đang\s*làm|doing/i.test(norm)) {
    status = 'doing'
  }

  for (const ws of workspaces) {
    const wsNorm = ws.name.normalize('NFC').toLocaleLowerCase('vi-VN')
    if (wsNorm.length >= 2 && norm.includes(wsNorm)) {
      workspaceId = ws.id
      break
    }
  }

  const stripped = norm
    .replace(/[?!.,;:()]/g, ' ')
    .replace(QUERY_FILLER_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const keywords = stripped
    ? stripped
        .split(' ')
        .filter((w) => w.length >= 2)
        .slice(0, 5)
    : []

  return {
    keywords,
    date_from: dateFrom,
    date_to: dateTo,
    overdue_only: overdueOnly,
    priority,
    status,
    include_done: includeDone,
    workspace_id: workspaceId,
    tag: null,
    search_captures: true,
    summary: `Tìm kiếm cục bộ cho "${query.trim()}"`
  }
}

export interface NaturalLanguageSearchOptions {
  apiKey: string | null
  model?: string
  now?: Date
  aiPlannerFn?: (params: { prompt: string; apiKey: string; model: string }) => Promise<string>
}

async function defaultGeminiNlSearchPlanner(params: {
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
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const resp = await client.models.generateContent({
        model: activeModel,
        contents: params.prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_NL_SEARCH_SCHEMA,
          temperature: 0,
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

  throw lastError instanceof Error ? lastError : new Error('NL search planner error')
}

export async function runNaturalLanguageSearch(
  ctx: DatabaseContext,
  query: string,
  options: NaturalLanguageSearchOptions
): Promise<NaturalLanguageSearchResultDTO> {
  const now = options.now ?? new Date()
  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const todayDate = getTodayFloatingDate(now, timeZone)

  const allWorkspaces = listWorkspaces(ctx, { includeArchived: false })
  const nonPrivateWorkspaces = allWorkspaces.filter((w) => !w.noAi)
  const validWorkspaceIds = new Set(allWorkspaces.map((w) => w.id))

  let plan: NlQueryPlan
  let source: 'ai' | 'local_parser' = 'local_parser'
  const apiKey = options.apiKey?.trim() || null

  if (apiKey) {
    const prompt = [
      'Bạn là bộ chuyển đổi câu hỏi tìm kiếm tiếng Việt tự nhiên thành bộ lọc SQLite có cấu trúc cho Taskmate.',
      `Ngày hôm nay (${timeZone}): ${todayDate}.`,
      'Chỉ trích xuất bộ lọc tìm kiếm; KHÔNG bịa dữ liệu.',
      `Workspaces: ${nonPrivateWorkspaces.map((w) => `[id=${w.id}] ${w.name}`).join(' | ')}`,
      `Câu hỏi của người dùng: "${query.trim()}"`
    ].join('\n')

    const model =
      options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
    const planner = options.aiPlannerFn ?? defaultGeminiNlSearchPlanner

    try {
      const raw = await planner({ prompt, apiKey, model })
      plan = NlQueryPlanSchema.parse(JSON.parse(raw))
      source = 'ai'
    } catch {
      plan = parseLocalVietnameseSearchQuery(query, todayDate, allWorkspaces)
      source = 'local_parser'
    }
  } else {
    plan = parseLocalVietnameseSearchQuery(query, todayDate, allWorkspaces)
  }

  // Execute 100% locally in SQLite so even `no_ai = 1` tasks are searchable privately at 60 FPS!
  const targetWorkspaceId =
    plan.workspace_id && validWorkspaceIds.has(plan.workspace_id) ? plan.workspace_id : undefined

  const baseTasks = listTasks(ctx, {
    view: plan.overdue_only ? 'overdue' : 'all',
    workspaceId: targetWorkspaceId,
    priority: plan.priority ?? undefined,
    status: plan.status ?? undefined,
    tag: plan.tag ?? undefined,
    includeDone: plan.include_done || plan.status === 'done',
    sortBy: 'deadline',
    todayDate
  })

  const normalizedKeywords = plan.keywords.map((k) =>
    k.normalize('NFC').toLocaleLowerCase('vi-VN')
  )

  const matchedTasks: TaskDTO[] = baseTasks.filter((t) => {
    if (plan.date_from && (!t.dueDate || t.dueDate < plan.date_from)) return false
    if (plan.date_to && (!t.dueDate || t.dueDate > plan.date_to)) return false

    if (normalizedKeywords.length > 0) {
      const haystack = `${t.title} ${t.description} ${t.tags.join(' ')}`
        .normalize('NFC')
        .toLocaleLowerCase('vi-VN')
      const matchesAllOrAny = normalizedKeywords.some((kw) => haystack.includes(kw))
      if (!matchesAllOrAny) return false
    }
    return true
  })

  // Also search raw notes (`captures`) locally when keywords are present
  let matchedCaptures: CaptureDTO[] = []
  if (plan.search_captures && normalizedKeywords.length > 0) {
    const rawCaptures = ctx.sqlite
      .prepare<
        [],
        {
          id: string
          raw_text: string
          workspace_hint_id: string | null
          status: CaptureDTO['status']
          draft_payload: string | null
          created_at: string
          parsed_at: string | null
          error: string | null
        }
      >('SELECT * FROM captures ORDER BY created_at DESC LIMIT 200')
      .all()

    matchedCaptures = rawCaptures
      .filter((c) => {
        const hay = c.raw_text.normalize('NFC').toLocaleLowerCase('vi-VN')
        return normalizedKeywords.some((kw) => hay.includes(kw))
      })
      .slice(0, 15)
      .map((c) => ({
        id: c.id,
        rawText: c.raw_text,
        workspaceHintId: c.workspace_hint_id,
        status: c.status,
        draftPayload: c.draft_payload,
        createdAt: c.created_at,
        parsedAt: c.parsed_at,
        error: c.error
      }))
  }

  const chips: string[] = []
  if (plan.overdue_only) chips.push('Quá hạn')
  if (plan.date_from && plan.date_to) {
    chips.push(
      plan.date_from === plan.date_to
        ? `Ngày ${plan.date_from}`
        : `${plan.date_from} → ${plan.date_to}`
    )
  } else if (plan.date_from) {
    chips.push(`Từ ${plan.date_from}`)
  } else if (plan.date_to) {
    chips.push(`Đến ${plan.date_to}`)
  }
  if (plan.priority) {
    chips.push(
      `Ưu tiên: ${plan.priority === 'high' ? 'Cao' : plan.priority === 'low' ? 'Thấp' : 'Trung bình'}`
    )
  }
  if (targetWorkspaceId) {
    const wsName = allWorkspaces.find((w) => w.id === targetWorkspaceId)?.name
    if (wsName) chips.push(`Workspace: ${wsName}`)
  }
  if (plan.keywords.length > 0) {
    chips.push(`Từ khóa: ${plan.keywords.join(', ')}`)
  }

  return {
    query: query.trim(),
    source,
    appliedSummary: plan.summary || `Tìm thấy ${matchedTasks.length} công việc phù hợp`,
    chips,
    tasks: matchedTasks,
    captures: matchedCaptures
  }
}
