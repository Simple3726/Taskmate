import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import { getTodayFloatingDate } from '@shared/date-format'
import type { DailyBriefingDTO, TaskPriority } from '@shared/ipc-schemas'
import {
  AVAILABLE_GEMINI_MODELS,
  buildFallbackModelChain,
  createGoogleGenAiClient,
  DEFAULT_GEMINI_MODEL,
  extractHttpStatus,
  isModelDemandOrOverloadError
} from '@main/ai/gemini-parser'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting, setSetting } from '@main/db/repositories/settings-repo'

export interface BriefingCalendarEvent {
  title: string
  startTime: string | null // HH:mm or null for all-day
}

interface BriefingTaskRow {
  id: string
  title: string
  due_date: string | null
  due_time: string | null
  priority: TaskPriority
  workspace_name: string
  workspace_no_ai: number
}

export function countVietnameseWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/u).length
}

export function enforceMaxWords(text: string, maxWords: number = 120): string {
  const clean = text.trim().replace(/\n{3,}/g, '\n\n')
  if (!clean) return ''
  const tokens = clean.split(/\s+/u)
  if (tokens.length <= maxWords) {
    return clean
  }
  return `${tokens.slice(0, maxWords - 1).join(' ')}…`
}

export function buildDeterministicOfflineBriefing(params: {
  todayDate: string
  todayTasks: BriefingTaskRow[]
  highPriorityTasks: BriefingTaskRow[]
  overdueTasks: BriefingTaskRow[]
  calendarEvents: BriefingCalendarEvent[]
}): string {
  const { todayTasks, highPriorityTasks, overdueTasks, calendarEvents } = params

  const timedToday = todayTasks.filter((t) => Boolean(t.due_time))
  const totalMeetings = timedToday.length + calendarEvents.length

  if (
    todayTasks.length === 0 &&
    overdueTasks.length === 0 &&
    highPriorityTasks.length === 0 &&
    calendarEvents.length === 0
  ) {
    return 'Chào buổi sáng! Hôm nay bạn chưa có công việc đến hạn hay lịch họp nào. Hãy bấm Alt+Shift+Space để ghi nhanh mục tiêu trong ngày.'
  }

  const lines: string[] = []
  lines.push(
    `Tổng quan hôm nay: ${todayTasks.length} việc trong ngày, ${highPriorityTasks.length} việc gấp, ${overdueTasks.length} việc quá hạn, ${totalMeetings} lịch hẹn.`
  )

  if (overdueTasks.length > 0) {
    const topOverdue = overdueTasks
      .slice(0, 2)
      .map((t) => t.title)
      .join('; ')
    lines.push(`• Quá hạn cần xử lý: ${topOverdue}.`)
  }

  const urgentOrToday =
    highPriorityTasks.length > 0 ? highPriorityTasks.slice(0, 2) : todayTasks.slice(0, 2)
  if (urgentOrToday.length > 0) {
    const items = urgentOrToday
      .map((t) => (t.due_time ? `${t.title} (${t.due_time})` : t.title))
      .join('; ')
    lines.push(`• Trọng tâm: ${items}.`)
  }

  if (calendarEvents.length > 0) {
    const evText = calendarEvents
      .slice(0, 2)
      .map((e) => (e.startTime ? `${e.title} (${e.startTime})` : e.title))
      .join('; ')
    lines.push(`• Lịch Google Calendar: ${evText}.`)
  }

  return enforceMaxWords(lines.join('\n'), 120)
}

export interface GenerateDailyBriefingOptions {
  now?: Date
  forceRefresh?: boolean
  apiKey?: string | null
  model?: string
  fetchCalendarEvents?: (todayDate: string, timeZone: string) => Promise<BriefingCalendarEvent[]>
  aiSummarizer?: (params: { prompt: string; apiKey: string; model: string }) => Promise<string>
}

async function defaultGeminiBriefingSummarizer(params: {
  prompt: string
  apiKey: string
  model: string
}): Promise<string> {
  const client = createGoogleGenAiClient(params.apiKey)
  const candidateModels = buildFallbackModelChain(params.model, AVAILABLE_GEMINI_MODELS)
  let lastError: unknown = null

  for (let i = 0; i < candidateModels.length; i++) {
    const activeModel = candidateModels[i] ?? params.model
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 9_000)
    try {
      const response = await client.models.generateContent({
        model: activeModel,
        contents: params.prompt,
        config: {
          temperature: 0.25,
          maxOutputTokens: 280,
          abortSignal: controller.signal
        }
      })
      return (response.text ?? '').trim()
    } catch (err) {
      lastError = err
      const status = extractHttpStatus(err)
      const canRotate =
        isModelDemandOrOverloadError(err, status) || (i > 0 && status === 404)
      if (!canRotate || i === candidateModels.length - 1) {
        throw err
      }
    } finally {
      clearTimeout(timer)
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Không thể gọi Gemini Daily Briefing')
}

export async function getOrGenerateDailyBriefing(
  ctx: DatabaseContext,
  options: GenerateDailyBriefingOptions = {}
): Promise<DailyBriefingDTO> {
  const now = options.now ?? new Date()
  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const todayDate = getTodayFloatingDate(now, timeZone)

  if (!options.forceRefresh) {
    const rawCache = getSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_CACHE)
    if (rawCache) {
      try {
        const cached = JSON.parse(rawCache) as DailyBriefingDTO
        if (cached && cached.date === todayDate && cached.summaryText) {
          return cached
        }
      } catch {
        // Invalid cache falls through to regenerate
      }
    }
  }

  const allActiveRows = ctx.sqlite
    .prepare<[], BriefingTaskRow>(
      `SELECT
         t.id,
         t.title,
         t.due_date,
         t.due_time,
         t.priority,
         w.name AS workspace_name,
         w.no_ai AS workspace_no_ai
       FROM tasks t
       INNER JOIN workspaces w ON w.id = t.workspace_id
       WHERE t.deleted_at IS NULL
         AND t.status != 'done'
         AND w.archived = 0
       ORDER BY
         CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
         t.due_date ASC,
         CASE WHEN t.due_time IS NULL THEN 1 ELSE 0 END ASC,
         t.due_time ASC,
         CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC`
    )
    .all()

  const todayTasks = allActiveRows.filter((r) => r.due_date === todayDate)
  const overdueTasks = allActiveRows.filter((r) => r.due_date !== null && r.due_date < todayDate)
  const highPriorityTasks = allActiveRows.filter((r) => r.priority === 'high')

  let calendarEvents: BriefingCalendarEvent[] = []
  const readCalendarEnabled =
    (getSetting(ctx, SETTING_KEYS.CALENDAR_READ_FOR_BRIEFING) ?? 'true') !== 'false'
  if (readCalendarEnabled && options.fetchCalendarEvents) {
    try {
      calendarEvents = await options.fetchCalendarEvents(todayDate, timeZone)
    } catch {
      calendarEvents = []
    }
  }

  const timedTodayCount = todayTasks.filter((t) => Boolean(t.due_time)).length
  const stats = {
    todayCount: todayTasks.length,
    highPriorityCount: highPriorityTasks.length,
    overdueCount: overdueTasks.length,
    meetingsCount: timedTodayCount + calendarEvents.length
  }

  const fallbackText = buildDeterministicOfflineBriefing({
    todayDate,
    todayTasks,
    highPriorityTasks,
    overdueTasks,
    calendarEvents
  })

  const apiKey = options.apiKey?.trim() || null
  const model =
    options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL

  if (!apiKey) {
    const result: DailyBriefingDTO = {
      date: todayDate,
      generatedAt: now.toISOString(),
      source: 'offline_fallback',
      summaryText: fallbackText,
      wordCount: countVietnameseWords(fallbackText),
      stats
    }
    setSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_CACHE, JSON.stringify(result))
    return result
  }

  // STRICT PRIVACY GATE: Never transmit titles from `no_ai = 1` workspaces to Gemini!
  const safeToday = todayTasks.filter((t) => t.workspace_no_ai === 0)
  const safeOverdue = overdueTasks.filter((t) => t.workspace_no_ai === 0)
  const safeHigh = highPriorityTasks.filter((t) => t.workspace_no_ai === 0)
  const privateTodayCount = todayTasks.length - safeToday.length
  const privateOverdueCount = overdueTasks.length - safeOverdue.length

  const prompt = [
    'Bạn là trợ lý năng suất cá nhân tiếng Việt của ứng dụng Taskmate.',
    `Hãy viết bản tóm tắt công việc đầu ngày (${todayDate}) thật ngắn gọn, súc tích, thân thiện, TỐI ĐA 100 TỪ (tuyệt đối không vượt quá 120 từ), dùng tối đa 3 gạch đầu dòng ngắn.`,
    `Số liệu: Hôm nay ${stats.todayCount} việc, Gấp ${stats.highPriorityCount} việc, Quá hạn ${stats.overdueCount} việc, Lịch hẹn ${stats.meetingsCount}.`,
    safeOverdue.length > 0
      ? `Việc quá hạn: ${safeOverdue
          .slice(0, 4)
          .map((t) => `${t.title} (${t.due_date})`)
          .join('; ')}`
      : 'Việc quá hạn: không có.',
    safeToday.length > 0
      ? `Việc hôm nay: ${safeToday
          .slice(0, 6)
          .map((t) => (t.due_time ? `${t.title} lúc ${t.due_time}` : t.title))
          .join('; ')}`
      : 'Việc hôm nay: không có.',
    safeHigh.length > 0
      ? `Việc ưu tiên cao: ${safeHigh
          .slice(0, 4)
          .map((t) => t.title)
          .join('; ')}`
      : '',
    calendarEvents.length > 0
      ? `Sự kiện Google Calendar hôm nay: ${calendarEvents
          .slice(0, 5)
          .map((e) => (e.startTime ? `${e.title} lúc ${e.startTime}` : e.title))
          .join('; ')}`
      : '',
    privateTodayCount + privateOverdueCount > 0
      ? `(Lưu ý: Người dùng còn ${privateTodayCount + privateOverdueCount} việc trong workspace riêng tư không gửi lên AI, chỉ nhắc nhẹ số lượng).`
      : ''
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const summarizer = options.aiSummarizer ?? defaultGeminiBriefingSummarizer
    const rawAiText = await summarizer({ prompt, apiKey, model })
    const boundedText = enforceMaxWords(rawAiText, 120)

    if (!boundedText) {
      throw new Error('Empty AI briefing response')
    }

    const result: DailyBriefingDTO = {
      date: todayDate,
      generatedAt: now.toISOString(),
      source: 'ai',
      summaryText: boundedText,
      wordCount: countVietnameseWords(boundedText),
      stats
    }
    setSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_CACHE, JSON.stringify(result))
    return result
  } catch {
    const result: DailyBriefingDTO = {
      date: todayDate,
      generatedAt: now.toISOString(),
      source: 'offline_fallback',
      summaryText: fallbackText,
      wordCount: countVietnameseWords(fallbackText),
      stats
    }
    setSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_CACHE, JSON.stringify(result))
    return result
  }
}
