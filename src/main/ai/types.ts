import type { AiParseOutput } from '@shared/ai-schemas'

export interface TimeConventionsConfig {
  morning: string
  noon: string
  afternoon: string
  evening: string
  endOfDay: string
}

export interface EligibleWorkspaceContext {
  id: string
  name: string
  context: string
}

export interface DictionaryPromptEntry {
  term: string
  meaning: string
  workspaceId: string | null
}

export interface TaskParserInput {
  captureId: string
  rawNote: string
  now?: Date
  timeZone?: string
  timeConventions?: TimeConventionsConfig
  eligibleWorkspaces: EligibleWorkspaceContext[]
  preselectedWorkspaceId?: string | null
  dictionaryEntries?: DictionaryPromptEntry[]
}

export interface DraftRefinementInput {
  captureId: string
  rawNote: string
  draftPayload: AiParseOutput
  answers: {
    question: string
    field: string
    taskIndex: number
    answerText: string
  }[]
  now?: Date
  timeZone?: string
  timeConventions?: TimeConventionsConfig
  eligibleWorkspaces: EligibleWorkspaceContext[]
}

export interface TaskParser {
  parse: (input: TaskParserInput) => Promise<AiParseOutput>
  refineDraft?: (input: DraftRefinementInput) => Promise<AiParseOutput>
}

export class AiMissingApiKeyError extends Error {
  constructor(message = 'Chưa cấu hình Gemini API key') {
    super(message)
    this.name = 'AiMissingApiKeyError'
  }
}

export class AiTransientNetworkError extends Error {
  public readonly statusCode?: number

  constructor(message: string, statusCode?: number) {
    super(message)
    this.name = 'AiTransientNetworkError'
    this.statusCode = statusCode
  }
}

export class AiMalformedSchemaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiMalformedSchemaError'
  }
}
