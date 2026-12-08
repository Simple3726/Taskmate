import { DEFAULT_TIMEZONE, SETTING_KEYS } from '@shared/constants'
import {
  addDaysToFloatingDate,
  formatVietnameseDeadline,
  getTodayFloatingDate
} from '@shared/date-format'
import type { TaskDTO, WeeklyReviewDTO } from '@shared/ipc-schemas'
import {
  DEFAULT_MAX_MINUTES_PER_DAY,
  DEFAULT_MAX_TASKS_PER_DAY
} from '@shared/workload-analyzer'
import { enforceMaxWords } from '@main/ai/daily-briefing'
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
import { listTasks, updateTask } from '@main/db/repositories/task-repo'
import { listWorkspaces } from '@main/db/repositories/workspace-repo'

export interface GenerateWeeklyReviewOptions {
  apiKey: string | null
  model?: string
  now?: Date
  aiSummarizer?: (params: { prompt: string; apiKey: string; model: string }) => Promise<string>
}

async function defaultGeminiWeeklySummarizer(params: {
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
    const timer = setTimeout(() => controller.abort(), 14_000)
    try {
      const resp = await client.models.generateContent({
        model: activeModel,
        contents: params.prompt,
        config: {
          temperature: 0.3,
          maxOutputTokens: 420,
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

  throw lastError instanceof Error ? lastError : new Error('Không thể tạo Weekly Review bằng AI')
}

export async function generateWeeklyReview(
  ctx: DatabaseContext,
  options: GenerateWeeklyReviewOptions
): Promise<WeeklyReviewDTO> {
  const now = options.now ?? new Date()
  const timeZone = getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE
  const todayDate = getTodayFloatingDate(now, timeZone)
  const weekStartDate = addDaysToFloatingDate(todayDate, -6)
  const weekEndDate = addDaysToFloatingDate(todayDate, 6)
  const sevenDaysAgoIso = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const fourteenDaysAgoIso = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString()

  const allTasks = listTasks(ctx, {
    view: 'all',
    includeDone: true,
    sortBy: 'deadline',
    todayDate
  })

  const completedLast7Days = allTasks.filter(
    (t) => t.status === 'done' && t.completedAt && t.completedAt >= sevenDaysAgoIso
  )
  const createdLast7Days = allTasks.filter((t) => t.createdAt >= sevenDaysAgoIso)

  const openTasks = allTasks.filter((t) => t.status !== 'done')
  const overdueTasks = openTasks.filter((t) => t.dueDate !== null && t.dueDate < todayDate)
  const staleTasks = openTasks
    .filter((t) => t.dueDate === null && t.createdAt <= fourteenDaysAgoIso)
    .slice(0, 15)

  const upcoming7DaysTasks = openTasks.filter(
    (t) => t.dueDate !== null && t.dueDate >= todayDate && t.dueDate <= weekEndDate
  )

  const denominator = completedLast7Days.length + overdueTasks.length
  const completionRatePercent =
    denominator > 0 ? Math.round((completedLast7Days.length / denominator) * 100) : 100

  const upcomingDistribution: WeeklyReviewDTO['upcomingDistribution'] = []
  for (let offset = 0; offset < 7; offset++) {
    const date = addDaysToFloatingDate(todayDate, offset)
    const dayTasks = openTasks.filter((t) => t.dueDate === date)
    const totalMinutes = dayTasks.reduce((acc, t) => acc + (t.durationMinutes ?? 0), 0)
    const friendly = formatVietnameseDeadline(date, null)?.replace(' (cả ngày)', '') ?? date
    upcomingDistribution.push({
      date,
      label: offset === 0 ? `Hôm nay (${friendly})` : friendly,
      taskCount: dayTasks.length,
      totalMinutes,
      overloaded:
        dayTasks.length >= DEFAULT_MAX_TASKS_PER_DAY ||
        totalMinutes > DEFAULT_MAX_MINUTES_PER_DAY
    })
  }

  const stats = {
    completedLast7Days: completedLast7Days.length,
    createdLast7Days: createdLast7Days.length,
    completionRatePercent,
    overdueCount: overdueTasks.length,
    staleCount: staleTasks.length,
    upcoming7DaysCount: upcoming7DaysTasks.length
  }

  const overloadedDays = upcomingDistribution.filter((d) => d.overloaded)
  const offlineLines: string[] = [
    `Tổng kết 7 ngày qua: bạn đã hoàn thành ${stats.completedLast7Days} công việc (tỷ lệ hoàn thành ${stats.completionRatePercent}%), hiện còn ${stats.overdueCount} việc quá hạn và ${stats.upcoming7DaysCount} việc trong 7 ngày tới.`
  ]
  if (overdueTasks.length > 0) {
    offlineLines.push(
      `• Cần xử lý hoặc dời lịch ngay: ${overdueTasks
        .slice(0, 3)
        .map((t) => t.title)
        .join('; ')}.`
    )
  }
  if (overloadedDays.length > 0) {
    offlineLines.push(
      `• Cảnh báo dồn deadline: ${overloadedDays
        .map((d) => `${d.label} (${d.taskCount} việc)`)
        .join(', ')} — nên san bớt sang các ngày nhẹ hơn.`
    )
  }
  if (staleTasks.length > 0) {
    offlineLines.push(
      `• Có ${staleTasks.length} việc tồn quá 14 ngày chưa đặt hạn — hãy xem lại để hoàn thành hoặc xóa bớt.`
    )
  }
  const offlineFallbackText = enforceMaxWords(offlineLines.join('\n'), 220)

  const apiKey = options.apiKey?.trim() || null
  if (!apiKey) {
    return {
      weekStartDate,
      weekEndDate,
      generatedAt: now.toISOString(),
      source: 'offline_fallback',
      summaryText: offlineFallbackText,
      stats,
      overdueTasks,
      staleTasks,
      upcomingDistribution
    }
  }

  // STRICT PRIVACY GATE: Exclude titles from `no_ai = 1` workspaces
  const noAiWorkspaceIds = new Set(
    listWorkspaces(ctx, { includeArchived: true })
      .filter((w) => w.noAi)
      .map((w) => w.id)
  )

  const safeCompleted = completedLast7Days.filter((t) => !noAiWorkspaceIds.has(t.workspaceId))
  const safeOverdue = overdueTasks.filter((t) => !noAiWorkspaceIds.has(t.workspaceId))
  const safeUpcoming = upcoming7DaysTasks.filter((t) => !noAiWorkspaceIds.has(t.workspaceId))

  const prompt = [
    'Bạn là huấn luyện viên năng suất cá nhân (Weekly Review Coach) tiếng Việt của Taskmate.',
    `Hãy viết bản tổng kết cuối tuần (${weekStartDate} → ${todayDate}) và gợi ý kế hoạch tuần mới (${todayDate} → ${weekEndDate}) súc tích, thực tế, TỐI ĐA 180 TỪ (tuyệt đối <= 220 từ), gồm 3 phần ngắn: Điểm sáng tuần qua, Việc tồn cần xử lý, và 3 trọng tâm tuần tới.`,
    `Số liệu: Đã xong ${stats.completedLast7Days} việc (tỷ lệ ${stats.completionRatePercent}%), Quá hạn ${stats.overdueCount} việc, Tồn >14 ngày ${stats.staleCount} việc, Tuần tới ${stats.upcoming7DaysCount} việc.`,
    safeCompleted.length > 0
      ? `Việc tiêu biểu đã hoàn thành: ${safeCompleted
          .slice(0, 6)
          .map((t) => t.title)
          .join('; ')}`
      : '',
    safeOverdue.length > 0
      ? `Việc đang quá hạn: ${safeOverdue
          .slice(0, 5)
          .map((t) => `${t.title} (${t.dueDate})`)
          .join('; ')}`
      : 'Không có việc quá hạn.',
    safeUpcoming.length > 0
      ? `Việc trọng tâm 7 ngày tới: ${safeUpcoming
          .slice(0, 6)
          .map((t) => `${t.title} (${t.dueDate}${t.priority === 'high' ? ', gấp' : ''})`)
          .join('; ')}`
      : '',
    overloadedDays.length > 0
      ? `Ngày bị dồn deadline: ${overloadedDays.map((d) => `${d.label}: ${d.taskCount} việc`).join('; ')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n')

  const model =
    options.model?.trim() || getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL
  const summarizer = options.aiSummarizer ?? defaultGeminiWeeklySummarizer

  try {
    const raw = await summarizer({ prompt, apiKey, model })
    const bounded = enforceMaxWords(raw, 220)
    if (!bounded) throw new Error('Empty weekly review')
    return {
      weekStartDate,
      weekEndDate,
      generatedAt: now.toISOString(),
      source: 'ai',
      summaryText: bounded,
      stats,
      overdueTasks,
      staleTasks,
      upcomingDistribution
    }
  } catch {
    return {
      weekStartDate,
      weekEndDate,
      generatedAt: now.toISOString(),
      source: 'offline_fallback',
      summaryText: offlineFallbackText,
      stats,
      overdueTasks,
      staleTasks,
      upcomingDistribution
    }
  }
}

export function rescheduleTasksBatch(
  ctx: DatabaseContext,
  taskIds: string[],
  targetDate: string
): TaskDTO[] {
  const updated: TaskDTO[] = []
  const tx = ctx.sqlite.transaction(() => {
    for (const id of taskIds) {
      try {
        updated.push(updateTask(ctx, { id, dueDate: targetDate }))
      } catch {
        // Ignore deleted/missing IDs
      }
    }
  })
  tx()
  return updated
}
