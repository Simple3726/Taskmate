import type { AiClarificationQuestion, AiParsedTask, AiParseOutput } from '@shared/ai-schemas'
import { DEFAULT_TIME_CONVENTIONS } from '@shared/constants'
import { FLOATING_DATE_REGEX, LOCAL_TIME_REGEX, type WorkspaceDTO } from '@shared/ipc-schemas'

export interface QuestionAnswerInput {
  questionIndex: number
  value: string
  fromSuggestion: boolean
}

export interface LocalDraftResolutionResult {
  resolvedDraft: AiParseOutput
  unresolvedAnswers: {
    question: AiClarificationQuestion
    answerText: string
  }[]
  requiresAiRefinement: boolean
}

const PRONOUN_REPLACE_REGEX =
  /(?<![\p{L}\p{N}])(anh ấy|chị ấy|chị đó|anh đó|bạn ấy|bạn đó|ông ấy|bà ấy|cô ấy)(?![\p{L}\p{N}])/iu

function tryParseSimpleLocalTime(input: string): string | null {
  const trimmed = input.trim()
  if (LOCAL_TIME_REGEX.test(trimmed)) return trimmed

  const match = trimmed.match(
    /^(\d{1,2})(?:h|:|\s*giờ)(?:\s*(\d{2}))?(?:\s*(sáng|trưa|chiều|tối|đêm))?$/iu
  )
  if (match) {
    let hour = Number(match[1])
    const minute = match[2] ? Number(match[2]) : 0
    const meridiem = match[3]?.toLocaleLowerCase('vi-VN')
    if ((meridiem === 'chiều' || meridiem === 'tối' || meridiem === 'đêm') && hour >= 1 && hour <= 11) {
      hour += 12
    } else if (meridiem === 'sáng' && hour === 12) {
      hour = 0
    }
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    }
  }

  const lower = trimmed.normalize('NFC').toLocaleLowerCase('vi-VN')
  if (lower === 'sáng') return DEFAULT_TIME_CONVENTIONS.morning
  if (lower === 'trưa') return DEFAULT_TIME_CONVENTIONS.noon
  if (lower === 'chiều') return DEFAULT_TIME_CONVENTIONS.afternoon
  if (lower === 'tối') return DEFAULT_TIME_CONVENTIONS.evening
  if (lower === 'cuối ngày') return DEFAULT_TIME_CONVENTIONS.endOfDay

  return null
}

function tryParseSimpleLocalDate(input: string, referenceYear: number): string | null {
  const trimmed = input.trim()
  if (FLOATING_DATE_REGEX.test(trimmed)) return trimmed

  const dmMatch = trimmed.match(/^(?:ngày\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/iu)
  if (dmMatch && dmMatch[1] && dmMatch[2]) {
    const day = Number(dmMatch[1])
    const month = Number(dmMatch[2])
    const year = dmMatch[3] ? Number(dmMatch[3]) : referenceYear
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  return null
}

function tryMatchWorkspace(input: string, workspaces: WorkspaceDTO[]): WorkspaceDTO | null {
  const trimmed = input.trim()
  const norm = trimmed.normalize('NFC').toLocaleLowerCase('vi-VN')
  return (
    workspaces.find((ws) => ws.id === trimmed) ??
    workspaces.find((ws) => ws.name.normalize('NFC').toLocaleLowerCase('vi-VN') === norm) ??
    null
  )
}

function isSimplePersonName(input: string): boolean {
  const trimmed = input.trim()
  if (trimmed.length === 0 || trimmed.length > 48) return false
  // If user typed a multi-clause sentence with time/date/commands, escalate to 1-shot AI refinement
  if (/[,;\n]/.test(trimmed)) return false
  if (/(?<![\p{L}\p{N}])(dời|đổi|chuyển|lúc|ngày|thứ|ưu tiên|hủy)(?![\p{L}\p{N}])/iu.test(trimmed)) {
    return false
  }
  return true
}

/**
 * Resolves user answers into `draft_payload` locally in 0ms without calling Gemini
 * whenever suggestion pills (1/2/3) or straightforward structured answers are provided.
 * Only flags `requiresAiRefinement = true` for complex free-text follow-ups.
 */
export function resolveDraftLocally(
  draft: AiParseOutput,
  answers: QuestionAnswerInput[],
  workspaces: WorkspaceDTO[],
  referenceYear: number = new Date().getFullYear()
): LocalDraftResolutionResult {
  const clonedTasks: AiParsedTask[] = draft.tasks.map((t) => ({
    ...t,
    tags: [...t.tags],
    subtasks: [...t.subtasks]
  }))

  const answerByIndex = new Map<number, QuestionAnswerInput>()
  for (const ans of answers) {
    answerByIndex.set(ans.questionIndex, ans)
  }

  const unresolvedAnswers: { question: AiClarificationQuestion; answerText: string }[] = []

  draft.questions.forEach((question, qIdx) => {
    const answer = answerByIndex.get(qIdx)
    const targetTask = clonedTasks[question.task_index] ?? clonedTasks[0]

    if (!answer || !answer.value.trim()) {
      if (targetTask) {
        targetTask.review_reason = targetTask.review_reason ?? question.question
      }
      return
    }

    if (!targetTask) return

    const value = answer.value.trim()
    let resolvedLocally = false

    switch (question.field) {
      case 'due_time': {
        const parsedTime = tryParseSimpleLocalTime(value)
        if (parsedTime) {
          targetTask.due_time = parsedTime
          resolvedLocally = true
        } else if (
          answer.fromSuggestion &&
          /cả ngày|không cần giờ/i.test(value)
        ) {
          targetTask.due_time = null
          resolvedLocally = true
        }
        break
      }

      case 'due_date': {
        const parsedDate = tryParseSimpleLocalDate(value, referenceYear)
        if (parsedDate) {
          targetTask.due_date = parsedDate
          resolvedLocally = true
        } else if (answer.fromSuggestion && /không có hạn|không đặt ngày/i.test(value)) {
          targetTask.due_date = null
          targetTask.due_time = null
          resolvedLocally = true
        }
        break
      }

      case 'workspace_id': {
        const matchedWs = tryMatchWorkspace(value, workspaces)
        if (matchedWs) {
          targetTask.workspace_id = matchedWs.id
          resolvedLocally = true
        }
        break
      }

      case 'target_person': {
        if (answer.fromSuggestion || isSimplePersonName(value)) {
          const cleanRecipient = value.replace(/^(cho|tới|đến)\s+/iu, '').trim()
          if (PRONOUN_REPLACE_REGEX.test(targetTask.title)) {
            targetTask.title = targetTask.title.replace(PRONOUN_REPLACE_REGEX, cleanRecipient)
          } else {
            targetTask.title = `${targetTask.title} cho ${cleanRecipient}`.slice(0, 300)
          }
          if (targetTask.description && PRONOUN_REPLACE_REGEX.test(targetTask.description)) {
            targetTask.description = targetTask.description.replace(
              PRONOUN_REPLACE_REGEX,
              cleanRecipient
            )
          }
          resolvedLocally = true
        }
        break
      }

      case 'other': {
        if (answer.fromSuggestion) {
          targetTask.description = targetTask.description
            ? `${targetTask.description}\n${value}`
            : value
          resolvedLocally = true
        }
        break
      }
    }

    if (!resolvedLocally) {
      unresolvedAnswers.push({
        question,
        answerText: value
      })
    }
  })

  return {
    resolvedDraft: {
      tasks: clonedTasks,
      questions: []
    },
    unresolvedAnswers,
    requiresAiRefinement: unresolvedAnswers.length > 0
  }
}

/**
 * Prepares a draft for "Bỏ qua, lưu tạm" (FR-06):
 * Flags every task that had an unanswered clarification question with `needs_review` via `review_reason`
 * and clears `questions` so it commits immediately in 1 SQLite transaction.
 */
export function prepareDraftForSkipAndCommit(draft: AiParseOutput): AiParseOutput {
  const clonedTasks: AiParsedTask[] = draft.tasks.map((t) => ({
    ...t,
    tags: [...t.tags],
    subtasks: [...t.subtasks]
  }))

  for (const q of draft.questions) {
    const target = clonedTasks[q.task_index] ?? clonedTasks[0]
    if (target) {
      target.confidence = Math.min(target.confidence, 0.5)
      target.review_reason = target.review_reason
        ? `${target.review_reason}; ${q.question}`
        : `Chưa làm rõ: ${q.question}`
    }
  }

  return {
    tasks: clonedTasks,
    questions: []
  }
}
