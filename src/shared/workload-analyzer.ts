import type {
  DuplicateCandidateDTO,
  OverloadedDayDTO,
  TaskDTO,
  WorkloadInsightsDTO
} from '@shared/ipc-schemas'

export const DEFAULT_MAX_TASKS_PER_DAY = 6
export const DEFAULT_MAX_MINUTES_PER_DAY = 480 // 8 hours
export const DEFAULT_DUPLICATE_SIMILARITY_THRESHOLD = 0.72

const VI_STOPWORDS = new Set([
  'cần',
  'phải',
  'làm',
  'việc',
  'cho',
  'với',
  'của',
  'và',
  'các',
  'những',
  'một',
  'để',
  'trong',
  'tại',
  'vào',
  'lúc',
  'ngày',
  'hôm',
  'nay',
  'mai',
  'tuần',
  'sau',
  'trước',
  'bị',
  'được',
  'khi'
])

export function normalizeVietnameseForSimilarity(input: string): string {
  return input
    .normalize('NFC')
    .toLocaleLowerCase('vi-VN')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeSignificant(input: string): string[] {
  const norm = normalizeVietnameseForSimilarity(input)
  if (!norm) return []
  const rawTokens = norm.split(' ').filter((t) => t.length >= 2)
  const filtered = rawTokens.filter((t) => !VI_STOPWORDS.has(t))
  return filtered.length > 0 ? filtered : rawTokens
}

function buildCharBigrams(norm: string): Set<string> {
  const compact = norm.replace(/\s+/g, ' ')
  const set = new Set<string>()
  if (compact.length < 2) {
    if (compact) set.add(compact)
    return set
  }
  for (let i = 0; i < compact.length - 1; i++) {
    set.add(compact.slice(i, i + 2))
  }
  return set
}

/**
 * Computes hybrid Vietnamese text similarity in [0, 1] combining token Jaccard
 * and character bigram Dice coefficient. Runs in <0.1ms locally.
 */
export function computeVietnameseTitleSimilarity(a: string, b: string): number {
  const normA = normalizeVietnameseForSimilarity(a)
  const normB = normalizeVietnameseForSimilarity(b)
  if (!normA || !normB) return 0
  if (normA === normB) return 1

  const tokensA = new Set(tokenizeSignificant(normA))
  const tokensB = new Set(tokenizeSignificant(normB))

  let tokenInter = 0
  for (const t of tokensA) {
    if (tokensB.has(t)) tokenInter++
  }
  const tokenUnion = tokensA.size + tokensB.size - tokenInter
  const tokenJaccard = tokenUnion > 0 ? tokenInter / tokenUnion : 0

  const biA = buildCharBigrams(normA)
  const biB = buildCharBigrams(normB)
  let biInter = 0
  for (const bg of biA) {
    if (biB.has(bg)) biInter++
  }
  const biDice = biA.size + biB.size > 0 ? (2 * biInter) / (biA.size + biB.size) : 0

  return Number((0.6 * tokenJaccard + 0.4 * biDice).toFixed(3))
}

export function findDuplicateCandidatesForTitle(
  candidateTitle: string,
  activeTasks: Pick<TaskDTO, 'id' | 'title' | 'dueDate' | 'workspaceId' | 'status'>[],
  options: {
    workspaceId?: string | null
    excludeTaskId?: string
    threshold?: number
  } = {}
): DuplicateCandidateDTO[] {
  const threshold = options.threshold ?? DEFAULT_DUPLICATE_SIMILARITY_THRESHOLD
  const results: DuplicateCandidateDTO[] = []

  for (const task of activeTasks) {
    if (task.status === 'done') continue
    if (options.excludeTaskId && task.id === options.excludeTaskId) continue
    if (options.workspaceId && task.workspaceId !== options.workspaceId) continue

    const sim = computeVietnameseTitleSimilarity(candidateTitle, task.title)
    if (sim >= threshold) {
      results.push({
        taskId: task.id,
        title: task.title,
        dueDate: task.dueDate,
        workspaceId: task.workspaceId,
        similarity: sim
      })
    }
  }

  return results.sort((x, y) => y.similarity - x.similarity).slice(0, 5)
}

export function analyzeWorkloadInsights(
  activeTasks: Pick<
    TaskDTO,
    'id' | 'title' | 'dueDate' | 'durationMinutes' | 'workspaceId' | 'status'
  >[],
  options: {
    todayDate?: string
    maxTasksPerDay?: number
    maxMinutesPerDay?: number
    duplicateThreshold?: number
  } = {}
): WorkloadInsightsDTO {
  const maxTasks = options.maxTasksPerDay ?? DEFAULT_MAX_TASKS_PER_DAY
  const maxMinutes = options.maxMinutesPerDay ?? DEFAULT_MAX_MINUTES_PER_DAY
  const dupThreshold = options.duplicateThreshold ?? DEFAULT_DUPLICATE_SIMILARITY_THRESHOLD

  const openTasks = activeTasks.filter((t) => t.status !== 'done')

  // 1. Deadline overload per day (only today and future dates if todayDate provided)
  const dayBuckets = new Map<string, { taskCount: number; totalMinutes: number }>()
  for (const t of openTasks) {
    if (!t.dueDate) continue
    if (options.todayDate && t.dueDate < options.todayDate) continue
    const bucket = dayBuckets.get(t.dueDate) ?? { taskCount: 0, totalMinutes: 0 }
    bucket.taskCount += 1
    bucket.totalMinutes += t.durationMinutes ?? 0
    dayBuckets.set(t.dueDate, bucket)
  }

  const overloadedDays: OverloadedDayDTO[] = []
  for (const [date, stats] of dayBuckets.entries()) {
    const reasons: string[] = []
    if (stats.taskCount >= maxTasks) {
      reasons.push(`${stats.taskCount} công việc`)
    }
    if (stats.totalMinutes > maxMinutes) {
      const hrs = (stats.totalMinutes / 60).toFixed(1).replace(/\.0$/, '')
      reasons.push(`${hrs} giờ ước tính`)
    }
    if (reasons.length > 0) {
      overloadedDays.push({
        date,
        taskCount: stats.taskCount,
        totalMinutes: stats.totalMinutes,
        reason: `Đang dồn ${reasons.join(' • ')}`
      })
    }
  }
  overloadedDays.sort((a, b) => a.date.localeCompare(b.date))

  // 2. Duplicate pairs among open tasks (bounded scan to stay <5ms even on large DBs)
  const recentOpen = openTasks.slice(0, 250)
  const duplicatePairs: WorkloadInsightsDTO['duplicatePairs'] = []
  const seenPairs = new Set<string>()

  for (let i = 0; i < recentOpen.length; i++) {
    const a = recentOpen[i]
    if (!a) continue
    for (let j = i + 1; j < recentOpen.length; j++) {
      const b = recentOpen[j]
      if (!b) continue
      if (a.workspaceId !== b.workspaceId) continue
      const sim = computeVietnameseTitleSimilarity(a.title, b.title)
      if (sim >= dupThreshold) {
        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey)
          duplicatePairs.push({
            taskAId: a.id,
            taskATitle: a.title,
            taskBId: b.id,
            taskBTitle: b.title,
            similarity: sim
          })
        }
      }
      if (duplicatePairs.length >= 10) break
    }
    if (duplicatePairs.length >= 10) break
  }

  return {
    overloadedDays,
    duplicatePairs
  }
}
