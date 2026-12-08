import { DEFAULT_TIME_CONVENTIONS, DEFAULT_TIMEZONE } from '@shared/constants'
import { addDaysToFloatingDate, getTodayFloatingDate } from '@shared/date-format'
import type { AiClarificationQuestion, AiParsedTask, AiParseOutput } from '@shared/ai-schemas'
import { getLastDayOfMonth, getMondayOfCurrentWeek } from './prompt'
import type {
  DictionaryPromptEntry,
  EligibleWorkspaceContext,
  TaskParser,
  TaskParserInput,
  TimeConventionsConfig
} from './types'

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function applyDictionaryExpansions(
  text: string,
  entries: DictionaryPromptEntry[] | undefined,
  activeWorkspaceId: string | null
): string {
  if (!entries || entries.length === 0) return text
  // Longest terms first so "anh Minh B" matches before "anh M"
  const applicable = entries
    .filter((e) => e.workspaceId === null || e.workspaceId === activeWorkspaceId)
    .sort((a, b) => b.term.length - a.term.length)

  let working = text
  for (const entry of applicable) {
    if (!entry.term.trim()) continue
    const regex = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(entry.term.trim())}(?![\\p{L}\\p{N}])`,
      'giu'
    )
    working = working.replace(regex, entry.meaning.trim())
  }
  return working
}

/**
 * True Unicode word-boundary helper for Vietnamese (since JS `\b` is ASCII-only
 * and treats `đ`, `ọ`, `ấ`, etc. as non-word characters).
 */
function viWordRegex(innerPattern: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${innerPattern})(?![\\p{L}\\p{N}])`, 'iu')
}

const NON_ACTIONABLE_TOKENS = new Set([
  'ừm',
  'ưm',
  'ờ',
  'ờm',
  'à',
  'ừ',
  'ok',
  'okay',
  'hmm',
  'uhm',
  '...',
  '?'
])

const BARE_URL_ONLY_REGEX = /^https?:\/\/\S+$/iu

const EVENT_KEYWORDS_REGEX = viWordRegex(
  'họp|gặp|phỏng vấn|lịch thi|cuộc hẹn|hẹn|call với|meeting|sync với|standup'
)

const AMBIGUOUS_PRONOUN_REGEX = viWordRegex(
  'anh ấy|chị ấy|chị đó|anh đó|bạn ấy|bạn đó|ông ấy|bà ấy|cô ấy'
)

const RECIPIENT_REQUIRED_VERB_REGEX = viWordRegex(
  'gửi|nhắn|nhắn tin|mail|email|bàn giao|chuyển khoản'
)

const EXPLICIT_RECIPIENT_REGEX =
  /(?<![\p{L}\p{N}])(?:(?:cho|tới|đến)\s+[\p{L}\p{N}]+|(?:gửi|nhắn|nhắn tin|mail|email|bàn giao|chuyển khoản)\s+(?:anh|chị|em|bạn|thầy|cô|sếp|khách|team|nhóm|phòng|mẹ|bố|ba|má)\b)/iu

const HIGH_PRIORITY_REGEX = viWordRegex(
  'gấp|khẩn|khẩn cấp|urgent|asap|ngay lập tức|trước khi'
)

const LOW_PRIORITY_REGEX = viWordRegex('thong thả|khi nào rảnh|không gấp')

const WEEKDAY_TOKEN_TO_DOW: { pattern: RegExp; dow: number; label: string }[] = [
  { pattern: viWordRegex('thứ\\s*2|thứ\\s*hai|t2'), dow: 1, label: 'Thứ 2' },
  { pattern: viWordRegex('thứ\\s*3|thứ\\s*ba|t3'), dow: 2, label: 'Thứ 3' },
  { pattern: viWordRegex('thứ\\s*4|thứ\\s*tư|t4'), dow: 3, label: 'Thứ 4' },
  { pattern: viWordRegex('thứ\\s*5|thứ\\s*năm|t5'), dow: 4, label: 'Thứ 5' },
  { pattern: viWordRegex('thứ\\s*6|thứ\\s*sáu|t6'), dow: 5, label: 'Thứ 6' },
  { pattern: viWordRegex('thứ\\s*7|thứ\\s*bảy|t7'), dow: 6, label: 'Thứ 7' },
  { pattern: viWordRegex('chủ\\s*nhật|cn'), dow: 0, label: 'Chủ nhật' }
]

const TODAY_PHRASE_REGEX = viWordRegex('hôm nay|tối nay|sáng nay|chiều nay|trưa nay')
const TOMORROW_PHRASE_REGEX = viWordRegex('ngày mai|sáng mai|chiều mai|tối mai|trưa mai|mai')
const DAY_AFTER_TOMORROW_REGEX = viWordRegex('ngày mốt|ngày kia|mốt')
const NEXT_WEEK_START_REGEX = viWordRegex('đầu tuần sau|đầu tuần tới')
const WEEKEND_REGEX = viWordRegex('cuối tuần này|cuối tuần')
const END_OF_MONTH_REGEX = viWordRegex('cuối tháng này|cuối tháng')
const NEXT_WEEK_MODIFIER_REGEX = viWordRegex('tuần sau|tuần tới')

const EVENING_TIME_REGEX = viWordRegex('tối nay|tối mai|buổi tối')
const AFTERNOON_TIME_REGEX = viWordRegex('chiều nay|chiều mai|buổi chiều')
const NOON_TIME_REGEX = viWordRegex('trưa nay|trưa mai|trước giờ trưa|buổi trưa')
const MORNING_TIME_REGEX = viWordRegex('sáng nay|sáng mai|buổi sáng')
const END_OF_DAY_TIME_REGEX = viWordRegex('cuối ngày')

function capitalizeFirst(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return trimmed
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

function inferWorkspaceId(
  clause: string,
  eligibleWorkspaces: EligibleWorkspaceContext[],
  preselectedWorkspaceId?: string | null
): string | null {
  if (preselectedWorkspaceId) return preselectedWorkspaceId
  if (eligibleWorkspaces.length === 0) return null

  const normClause = clause.normalize('NFC').toLocaleLowerCase('vi-VN')
  let bestId: string | null = null
  let bestScore = 0

  for (const ws of eligibleWorkspaces) {
    const wsNameNorm = ws.name.normalize('NFC').toLocaleLowerCase('vi-VN')
    let score = 0
    if (wsNameNorm && normClause.includes(wsNameNorm)) {
      score += 4
    }
    const contextTokens = ws.context
      .normalize('NFC')
      .toLocaleLowerCase('vi-VN')
      .split(/[\s,.;:/()-]+/)
      .filter((tok) => tok.length >= 3)

    for (const tok of contextTokens) {
      if (normClause.includes(tok)) {
        score += 2
      }
    }

    if (score > bestScore) {
      bestScore = score
      bestId = ws.id
    }
  }

  return bestId ?? eligibleWorkspaces[0]?.id ?? null
}

interface TimeExtractionResult {
  dueTime: string | null
  ambiguous12hSuggestions: [string, string] | null
  ambiguousRawLabel: string | null
  strippedClause: string
}

function parseVietnameseTime(
  clause: string,
  conventions: TimeConventionsConfig
): TimeExtractionResult {
  let working = clause

  // Explicit hour e.g. "3h chiều", "14h30", "14:00", "9h sáng", "lúc 6 giờ"
  const explicitMatch = working.match(
    /(?<![\p{L}\p{N}])(?:lúc\s+)?(\d{1,2})(?:h|:|\s+giờ)(?:\s*(\d{2}))?(?:\s*(sáng|trưa|chiều|tối|đêm|khuya|am|pm))?(?![\p{L}\p{N}])/iu
  )
  if (explicitMatch && explicitMatch[1]) {
    const rawHourStr = explicitMatch[1]
    let hour = Number(rawHourStr)
    const minute = explicitMatch[2] ? Number(explicitMatch[2]) : 0
    const directMeridiem = explicitMatch[3]?.toLocaleLowerCase('vi-VN')

    // Check if period-of-day appears anywhere else in the clause (e.g. "chiều mai lúc 3 giờ")
    const contextualPm =
      !directMeridiem && /(?<![\p{L}\p{N}])(chiều|tối|đêm|khuya)(?![\p{L}\p{N}])/iu.test(working)
    const contextualAm =
      !directMeridiem && /(?<![\p{L}\p{N}])(sáng|trưa)(?![\p{L}\p{N}])/iu.test(working)

    const hasExplicit24hLeadingZero =
      rawHourStr.length === 2 && rawHourStr.startsWith('0') && explicitMatch[0].includes(':')

    if (
      !directMeridiem &&
      !contextualPm &&
      !contextualAm &&
      !hasExplicit24hLeadingZero &&
      hour >= 1 &&
      hour <= 12 &&
      minute >= 0 &&
      minute <= 59
    ) {
      const mm = String(minute).padStart(2, '0')
      const amFormatted = `${String(hour === 12 ? 0 : hour).padStart(2, '0')}:${mm}`
      const pmFormatted = `${String(hour === 12 ? 12 : hour + 12).padStart(2, '0')}:${mm}`
      // Put afternoon/evening first for 1..6 (e.g. 6 giờ -> 18:00 then 06:00), morning first for 7..11
      const orderedSuggestions: [string, string] =
        hour >= 1 && hour <= 6
          ? [pmFormatted, amFormatted]
          : hour === 12
            ? ['12:00', '00:00']
            : [amFormatted, pmFormatted]

      working = working.replace(explicitMatch[0], ' ')
      return {
        dueTime: null,
        ambiguous12hSuggestions: orderedSuggestions,
        ambiguousRawLabel: explicitMatch[0].replace(/^lúc\s+/iu, '').trim(),
        strippedClause: working
      }
    }

    if (
      directMeridiem === 'chiều' ||
      directMeridiem === 'tối' ||
      directMeridiem === 'đêm' ||
      directMeridiem === 'khuya' ||
      directMeridiem === 'pm' ||
      contextualPm
    ) {
      if (hour >= 1 && hour <= 11) {
        hour += 12
      }
    } else if ((directMeridiem === 'sáng' || directMeridiem === 'am') && hour === 12) {
      hour = 0
    }

    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const hh = String(hour).padStart(2, '0')
      const mm = String(minute).padStart(2, '0')
      working = working.replace(explicitMatch[0], ' ')
      return {
        dueTime: `${hh}:${mm}`,
        ambiguous12hSuggestions: null,
        ambiguousRawLabel: null,
        strippedClause: working
      }
    }
  }

  if (EVENING_TIME_REGEX.test(working)) {
    return {
      dueTime: conventions.evening,
      ambiguous12hSuggestions: null,
      ambiguousRawLabel: null,
      strippedClause: working
    }
  }
  if (AFTERNOON_TIME_REGEX.test(working)) {
    return {
      dueTime: conventions.afternoon,
      ambiguous12hSuggestions: null,
      ambiguousRawLabel: null,
      strippedClause: working
    }
  }
  if (NOON_TIME_REGEX.test(working)) {
    return {
      dueTime: conventions.noon,
      ambiguous12hSuggestions: null,
      ambiguousRawLabel: null,
      strippedClause: working
    }
  }
  if (MORNING_TIME_REGEX.test(working)) {
    return {
      dueTime: conventions.morning,
      ambiguous12hSuggestions: null,
      ambiguousRawLabel: null,
      strippedClause: working
    }
  }
  if (END_OF_DAY_TIME_REGEX.test(working)) {
    return {
      dueTime: conventions.endOfDay,
      ambiguous12hSuggestions: null,
      ambiguousRawLabel: null,
      strippedClause: working
    }
  }

  return {
    dueTime: null,
    ambiguous12hSuggestions: null,
    ambiguousRawLabel: null,
    strippedClause: working
  }
}

interface DateExtractionResult {
  dueDate: string | null
  contradictionDates: [string, string] | null
  recentPastExplicitDate: string | null
}

function parseVietnameseDate(clause: string, todayFloating: string): DateExtractionResult {
  const [currentYear, currentMonth] = todayFloating.split('-').map(Number) as [
    number,
    number,
    number
  ]
  const currentWeekMonday = getMondayOfCurrentWeek(todayFloating)
  const nextWeekMonday = addDaysToFloatingDate(currentWeekMonday, 7)

  let relativeDate: string | null = null

  if (TODAY_PHRASE_REGEX.test(clause)) {
    relativeDate = todayFloating
  } else if (TOMORROW_PHRASE_REGEX.test(clause)) {
    relativeDate = addDaysToFloatingDate(todayFloating, 1)
  } else if (DAY_AFTER_TOMORROW_REGEX.test(clause)) {
    relativeDate = addDaysToFloatingDate(todayFloating, 2)
  } else if (NEXT_WEEK_START_REGEX.test(clause)) {
    relativeDate = nextWeekMonday
  } else if (WEEKEND_REGEX.test(clause)) {
    relativeDate = addDaysToFloatingDate(currentWeekMonday, 6)
  } else if (END_OF_MONTH_REGEX.test(clause)) {
    relativeDate = getLastDayOfMonth(todayFloating)
  } else {
    const inDaysMatch = clause.match(
      /(?<![\p{L}\p{N}])trong\s+(\d{1,2})\s+ngày\s+nữa(?![\p{L}\p{N}])/iu
    )
    if (inDaysMatch && inDaysMatch[1]) {
      relativeDate = addDaysToFloatingDate(todayFloating, Number(inDaysMatch[1]))
    }
  }

  let weekdayDate: string | null = null
  const isNextWeekExplicit = NEXT_WEEK_MODIFIER_REGEX.test(clause)

  for (const item of WEEKDAY_TOKEN_TO_DOW) {
    if (item.pattern.test(clause)) {
      const offsetFromMonday = item.dow === 0 ? 6 : item.dow - 1
      if (isNextWeekExplicit) {
        weekdayDate = addDaysToFloatingDate(nextWeekMonday, offsetFromMonday)
      } else {
        const candidateThisWeek = addDaysToFloatingDate(currentWeekMonday, offsetFromMonday)
        // Hard Rule (Section 5.1): Past weekday in current week -> auto-resolve to NEXT week (DO NOT ASK)
        weekdayDate =
          candidateThisWeek < todayFloating
            ? addDaysToFloatingDate(nextWeekMonday, offsetFromMonday)
            : candidateThisWeek
      }
      break
    }
  }

  // Contradiction check: e.g. "mai, thứ 6 họp"
  if (relativeDate && weekdayDate && relativeDate !== weekdayDate) {
    return {
      dueDate: relativeDate,
      contradictionDates: [relativeDate, weekdayDate],
      recentPastExplicitDate: null
    }
  }

  // Explicit D/M or D/M/YYYY date mention (e.g. "5/1", "5/12", "15/12/2026")
  const dmMatch = clause.match(
    /(?<![\p{L}\p{N}])(?:ngày\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\p{L}\p{N}])/iu
  )
  if (dmMatch && dmMatch[1] && dmMatch[2]) {
    const day = Number(dmMatch[1])
    const month = Number(dmMatch[2])
    const explicitYear = dmMatch[3] ? Number(dmMatch[3]) : null

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let targetYear = explicitYear ?? currentYear

      // Hard Rule (Section 5.1): Early-year month (Jan-Mar) spoken in late-year (Nov-Dec) -> next year, DO NOT ASK
      if (!explicitYear && currentMonth >= 11 && month <= 3) {
        targetYear = currentYear + 1
      }

      const formatted = `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

      // Must-Ask Rule #5: Explicit date in recent past of current year (e.g. "5/12" when today is "08/12")
      if (formatted < todayFloating) {
        return {
          dueDate: formatted,
          contradictionDates: null,
          recentPastExplicitDate: formatted
        }
      }

      return {
        dueDate: formatted,
        contradictionDates: null,
        recentPastExplicitDate: null
      }
    }
  }

  return {
    dueDate: weekdayDate ?? relativeDate,
    contradictionDates: null,
    recentPastExplicitDate: null
  }
}

function cleanTaskTitle(rawClause: string): string {
  let cleaned = rawClause
    .replace(/^(gấp|khẩn|khẩn cấp|urgent|asap)\s*[:,-]\s*/iu, '')
    .replace(
      /^(hôm nay|ngày mai|mai|ngày mốt|mốt|tối nay|sáng nay|chiều nay|trưa nay|đầu tuần sau|đầu tuần tới|cuối tháng này|cuối tháng)\s*[,:-]?\s*/iu,
      ''
    )
    .replace(
      /^(thứ\s*[2-7]|thứ\s*(hai|ba|tư|năm|sáu|bảy)|chủ\s*nhật)(\s+(tuần\s+sau|tuần\s+tới))?(\s+\d{1,2}(?:h|:|\s+giờ)(?:\s*\d{2})?(?:\s*(?:sáng|trưa|chiều|tối))?)?\s*[,:-]?\s*/iu,
      ''
    )
    .replace(/^(?:ngày\s+)?\d{1,2}\/\d{1,2}(?:\/\d{4})?\s*[,:-]?\s*/iu, '')
    // Strip trailing time + date expressions e.g. "lúc 6 giờ ngày mai", "vào ngày mai"
    .replace(
      /\s+(?:vào\s+)?(?:lúc\s+)?\d{1,2}(?:h|:|\s+giờ)(?:\s*\d{2})?(?:\s*(?:sáng|trưa|chiều|tối|đêm))?(?:\s+(?:hôm nay|ngày mai|mai|ngày mốt|mốt|đầu tuần sau|cuối tuần|cuối tháng))?\s*$/iu,
      ''
    )
    .replace(
      /\s+(?:vào\s+)?(?:hôm nay|ngày mai|mai|ngày mốt|mốt|tối nay|sáng nay|chiều nay|đầu tuần sau|cuối tháng)\s*$/iu,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) {
    cleaned = rawClause.trim()
  }

  return capitalizeFirst(cleaned)
}

function shouldSplitClauses(rawNote: string): string[] {
  // Do NOT split contradictory date confirmation like "mai, thứ 6 họp"
  if (
    /^\s*(mai|ngày mai|hôm nay|mốt)\s*,\s*(thứ\s*[2-7]|thứ\s*(hai|ba|tư|năm|sáu|bảy)|chủ\s*nhật)(?![\p{L}\p{N}])/iu.test(
      rawNote
    )
  ) {
    return [rawNote.trim()]
  }

  const parts = rawNote
    .split(/\s*(?:;|\n|,)\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)

  return parts.length > 0 ? parts : [rawNote.trim()]
}

export class VietnameseRuleTaskParser implements TaskParser {
  public async parse(input: TaskParserInput): Promise<AiParseOutput> {
    const rawTrimmed = input.rawNote.trim()
    const norm = rawTrimmed.normalize('NFC').toLocaleLowerCase('vi-VN')

    if (!rawTrimmed || NON_ACTIONABLE_TOKENS.has(norm) || BARE_URL_ONLY_REGEX.test(rawTrimmed)) {
      return { tasks: [], questions: [] }
    }

    const trimmed = applyDictionaryExpansions(
      rawTrimmed,
      input.dictionaryEntries,
      input.preselectedWorkspaceId ?? null
    )

    const now = input.now ?? new Date()
    const timeZone = input.timeZone ?? DEFAULT_TIMEZONE
    const conventions: TimeConventionsConfig = {
      ...DEFAULT_TIME_CONVENTIONS,
      ...(input.timeConventions ?? {})
    }
    const todayFloating = getTodayFloatingDate(now, timeZone)

    const clauses = shouldSplitClauses(trimmed)
    const parsedTasks: AiParsedTask[] = []
    const questions: AiClarificationQuestion[] = []
    let inheritedDueDate: string | null = null

    for (let idx = 0; idx < clauses.length; idx++) {
      const clause = clauses[idx]!
      const dateInfo = parseVietnameseDate(clause, todayFloating)
      const timeInfo = parseVietnameseTime(clause, conventions)

      let effectiveDueDate = dateInfo.dueDate
      let effectiveDueTime = timeInfo.dueTime

      const hasBeforeModifier = /(?<![\p{L}\p{N}])trước\s*$/iu.test(clause)
      if (!effectiveDueDate && hasBeforeModifier && inheritedDueDate) {
        effectiveDueDate = inheritedDueDate
        if (!effectiveDueTime) {
          effectiveDueTime = conventions.morning
        }
      }
      if (effectiveDueDate) {
        inheritedDueDate = effectiveDueDate
      }

      const isEvent = EVENT_KEYWORDS_REGEX.test(clause)
      const priority =
        HIGH_PRIORITY_REGEX.test(clause) || hasBeforeModifier
          ? 'high'
          : LOW_PRIORITY_REGEX.test(clause)
            ? 'low'
            : 'medium'

      const workspaceId = inferWorkspaceId(
        clause,
        input.eligibleWorkspaces,
        input.preselectedWorkspaceId
      )

      const title = cleanTaskTitle(clause)

      parsedTasks.push({
        title,
        description: '',
        due_date: effectiveDueDate,
        due_time: effectiveDueDate ? effectiveDueTime : null,
        duration_minutes: isEvent ? 60 : null,
        priority,
        workspace_id: workspaceId,
        tags: [],
        subtasks: [],
        is_event: isEvent,
        confidence: 0.92,
        review_reason: null
      })

      const taskIndex = parsedTasks.length - 1

      if (dateInfo.contradictionDates && questions.length < 3) {
        questions.push({
          task_index: taskIndex,
          field: 'due_date',
          answer_type: 'date',
          question: `Ngày trong ghi chú đang mâu thuẫn (${dateInfo.contradictionDates[0]} và ${dateInfo.contradictionDates[1]}). Bạn muốn chọn ngày nào?`,
          suggestions: [dateInfo.contradictionDates[0], dateInfo.contradictionDates[1]]
        })
      }

      if (dateInfo.recentPastExplicitDate && questions.length < 3) {
        const nextYearSameDate = `${Number(todayFloating.slice(0, 4)) + 1}${dateInfo.recentPastExplicitDate.slice(4)}`
        questions.push({
          task_index: taskIndex,
          field: 'due_date',
          answer_type: 'date',
          question: `Ngày ${dateInfo.recentPastExplicitDate} đã qua. Bạn muốn đặt vào ngày nào?`,
          suggestions: [todayFloating, addDaysToFloatingDate(todayFloating, 1), nextYearSameDate]
        })
      }

      if (
        timeInfo.ambiguous12hSuggestions &&
        !dateInfo.contradictionDates &&
        questions.length < 3
      ) {
        const [opt1, opt2] = timeInfo.ambiguous12hSuggestions
        questions.push({
          task_index: taskIndex,
          field: 'due_time',
          answer_type: 'time',
          question: `"${title}" thực hiện lúc ${opt1} hay ${opt2}?`,
          suggestions: [opt1, opt2]
        })
      } else if (
        isEvent &&
        effectiveDueDate &&
        !effectiveDueTime &&
        !dateInfo.contradictionDates &&
        questions.length < 3
      ) {
        questions.push({
          task_index: taskIndex,
          field: 'due_time',
          answer_type: 'time',
          question: `"${title}" diễn ra lúc mấy giờ?`,
          suggestions: ['09:00', '14:00', '15:00']
        })
      }

      const pronounMatch = clause.match(AMBIGUOUS_PRONOUN_REGEX)
      if (pronounMatch && questions.length < 3) {
        questions.push({
          task_index: taskIndex,
          field: 'target_person',
          answer_type: 'text',
          question: `"${pronounMatch[0]}" trong công việc "${title}" là ai?`,
          suggestions: []
        })
      } else if (
        RECIPIENT_REQUIRED_VERB_REGEX.test(clause) &&
        !EXPLICIT_RECIPIENT_REGEX.test(clause) &&
        questions.length < 3
      ) {
        questions.push({
          task_index: taskIndex,
          field: 'target_person',
          answer_type: 'text',
          question: `Bạn muốn ${title.charAt(0).toLowerCase() + title.slice(1)} cho ai?`,
          suggestions: []
        })
      }
    }

    return {
      tasks: parsedTasks,
      questions: questions.slice(0, 3)
    }
  }
}
