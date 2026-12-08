import { randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { SOFT_DELETE_RETENTION_DAYS } from '@shared/constants'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'

export interface AiRunLogEntry {
  id: string
  captureId: string
  model: string
  inputJson: string
  outputJson: string | null
  latencyMs: number
  error: string | null
  createdAt: string
}

export function recordAiRun(
  ctx: DatabaseContext,
  input: {
    captureId: string
    model: string
    inputPayload: unknown
    outputPayload?: unknown
    latencyMs: number
    error?: string | null
  }
): AiRunLogEntry {
  const id = randomUUID()
  const createdAt = new Date().toISOString()
  const inputJson = JSON.stringify(input.inputPayload)
  const outputJson =
    input.outputPayload !== undefined && input.outputPayload !== null
      ? typeof input.outputPayload === 'string'
        ? input.outputPayload
        : JSON.stringify(input.outputPayload)
      : null

  ctx.db
    .insert(schema.aiRuns)
    .values({
      id,
      captureId: input.captureId,
      model: input.model,
      inputJson,
      outputJson,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      error: input.error ?? null,
      createdAt
    })
    .run()

  return {
    id,
    captureId: input.captureId,
    model: input.model,
    inputJson,
    outputJson,
    latencyMs: Math.max(0, Math.round(input.latencyMs)),
    error: input.error ?? null,
    createdAt
  }
}

export function listAiRunsForCapture(ctx: DatabaseContext, captureId: string): AiRunLogEntry[] {
  const rows = ctx.db
    .select()
    .from(schema.aiRuns)
    .where(eq(schema.aiRuns.captureId, captureId))
    .orderBy(desc(schema.aiRuns.createdAt))
    .all()

  return rows.map((r) => ({
    id: r.id,
    captureId: r.captureId,
    model: r.model,
    inputJson: r.inputJson,
    outputJson: r.outputJson ?? null,
    latencyMs: r.latencyMs,
    error: r.error ?? null,
    createdAt: r.createdAt
  }))
}

export function purgeExpiredAiRuns(
  ctx: DatabaseContext,
  retentionDays: number = SOFT_DELETE_RETENTION_DAYS,
  now: Date = new Date()
): number {
  const cutoffIso = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString()
  const info = ctx.sqlite
    .prepare('DELETE FROM ai_runs WHERE created_at < ?')
    .run(cutoffIso)
  return info.changes
}
