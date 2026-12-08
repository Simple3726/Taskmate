import { z } from 'zod'
import { FLOATING_DATE_REGEX, LOCAL_TIME_REGEX, TaskPrioritySchema } from './ipc-schemas'

export const AiQuestionFieldSchema = z.enum([
  'due_time',
  'due_date',
  'workspace_id',
  'target_person',
  'other'
])
export type AiQuestionField = z.infer<typeof AiQuestionFieldSchema>

export const AiAnswerTypeSchema = z.enum(['time', 'date', 'workspace', 'choice', 'text'])
export type AiAnswerType = z.infer<typeof AiAnswerTypeSchema>

export const AiParsedTaskSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(5000).default(''),
  due_date: z
    .string()
    .regex(FLOATING_DATE_REGEX, 'due_date must be YYYY-MM-DD')
    .nullable()
    .default(null),
  due_time: z
    .string()
    .regex(LOCAL_TIME_REGEX, 'due_time must be HH:mm')
    .nullable()
    .default(null),
  duration_minutes: z.number().int().min(1).max(1440).nullable().default(null),
  priority: TaskPrioritySchema.default('medium'),
  workspace_id: z.string().trim().min(1).nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(50)).max(15).default([]),
  subtasks: z.array(z.string().trim().min(1).max(240)).max(30).default([]),
  is_event: z.boolean().default(false),
  confidence: z.number().min(0).max(1).default(0.9),
  review_reason: z.string().trim().max(300).nullable().default(null)
})
export type AiParsedTask = z.infer<typeof AiParsedTaskSchema>

export const AiClarificationQuestionSchema = z.object({
  task_index: z.number().int().min(0),
  field: AiQuestionFieldSchema,
  answer_type: AiAnswerTypeSchema,
  question: z.string().trim().min(1).max(300),
  suggestions: z.array(z.string().trim().min(1).max(120)).max(6).default([])
})
export type AiClarificationQuestion = z.infer<typeof AiClarificationQuestionSchema>

export const AiParseOutputSchema = z.object({
  tasks: z.array(AiParsedTaskSchema).max(25),
  questions: z.array(AiClarificationQuestionSchema).max(3).default([])
})
export type AiParseOutput = z.infer<typeof AiParseOutputSchema>
