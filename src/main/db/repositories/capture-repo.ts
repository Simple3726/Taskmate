import { randomUUID } from 'node:crypto'
import { asc, desc, eq, inArray } from 'drizzle-orm'
import type { CaptureDTO, CaptureStatus } from '@shared/ipc-schemas'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'

function mapCaptureRow(row: typeof schema.captures.$inferSelect): CaptureDTO {
  return {
    id: row.id,
    rawText: row.rawText,
    workspaceHintId: row.workspaceHintId ?? null,
    status: row.status,
    draftPayload: row.draftPayload ?? null,
    createdAt: row.createdAt,
    parsedAt: row.parsedAt ?? null,
    error: row.error ?? null
  }
}

export function createCaptureRecord(
  ctx: DatabaseContext,
  input: {
    rawText: string
    workspaceHintId?: string | null
    status?: CaptureStatus
    parsedAt?: string | null
    draftPayload?: string | null
    error?: string | null
  }
): CaptureDTO {
  const id = randomUUID()
  const now = new Date().toISOString()
  const status = input.status ?? 'pending'

  ctx.db
    .insert(schema.captures)
    .values({
      id,
      rawText: input.rawText,
      workspaceHintId: input.workspaceHintId ?? null,
      status,
      draftPayload: input.draftPayload ?? null,
      createdAt: now,
      parsedAt: input.parsedAt ?? (status === 'parsed' ? now : null),
      error: input.error ?? null
    })
    .run()

  const created = getCaptureById(ctx, id)
  if (!created) {
    throw new Error('Failed to read created capture record')
  }
  return created
}

export function getCaptureById(ctx: DatabaseContext, id: string): CaptureDTO | null {
  const row = ctx.db.select().from(schema.captures).where(eq(schema.captures.id, id)).get()
  return row ? mapCaptureRow(row) : null
}

export function updateCaptureStatus(
  ctx: DatabaseContext,
  id: string,
  patch: {
    status: CaptureStatus
    draftPayload?: string | null
    parsedAt?: string | null
    error?: string | null
  }
): CaptureDTO {
  const existing = ctx.db.select().from(schema.captures).where(eq(schema.captures.id, id)).get()
  if (!existing) {
    throw new Error(`Capture not found: ${id}`)
  }

  ctx.db
    .update(schema.captures)
    .set({
      status: patch.status,
      draftPayload:
        patch.draftPayload !== undefined ? patch.draftPayload : existing.draftPayload,
      parsedAt:
        patch.parsedAt !== undefined
          ? patch.parsedAt
          : patch.status === 'parsed'
            ? new Date().toISOString()
            : existing.parsedAt,
      error: patch.error !== undefined ? patch.error : existing.error
    })
    .where(eq(schema.captures.id, id))
    .run()

  const updated = getCaptureById(ctx, id)
  if (!updated) {
    throw new Error('Failed to reload updated capture')
  }
  return updated
}

export function listInboxCaptures(ctx: DatabaseContext): CaptureDTO[] {
  const rows = ctx.db
    .select()
    .from(schema.captures)
    .where(inArray(schema.captures.status, ['pending', 'failed', 'needs_answer', 'skipped']))
    .orderBy(desc(schema.captures.createdAt))
    .all()

  return rows.map(mapCaptureRow)
}

export function countInboxCaptures(ctx: DatabaseContext): number {
  const row = ctx.sqlite
    .prepare<[], { total: number }>(
      `SELECT COUNT(*) AS total
       FROM captures
       WHERE status IN ('pending', 'failed', 'needs_answer', 'skipped')`
    )
    .get()
  return row?.total ?? 0
}

export function listPendingCaptures(ctx: DatabaseContext): CaptureDTO[] {
  const rows = ctx.db
    .select()
    .from(schema.captures)
    .where(eq(schema.captures.status, 'pending'))
    .orderBy(asc(schema.captures.createdAt))
    .all()

  return rows.map(mapCaptureRow)
}

export function deleteCaptureById(ctx: DatabaseContext, id: string): void {
  ctx.db.delete(schema.captures).where(eq(schema.captures.id, id)).run()
}
