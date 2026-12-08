import { randomUUID } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'

export interface DictionaryEntryDTO {
  id: string
  term: string
  meaning: string
  workspaceId: string | null
  createdAt: string
  updatedAt: string
}

function mapDictionaryRow(row: typeof schema.dictionary.$inferSelect): DictionaryEntryDTO {
  return {
    id: row.id,
    term: row.term,
    meaning: row.meaning,
    workspaceId: row.workspaceId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

export function listDictionaryEntries(
  ctx: DatabaseContext,
  workspaceId?: string | null
): DictionaryEntryDTO[] {
  if (workspaceId) {
    const rows = ctx.sqlite
      .prepare<[string], typeof schema.dictionary.$inferSelect & { workspace_id: string | null; created_at: string; updated_at: string }>(
        `SELECT id, term, meaning, workspace_id AS workspaceId, created_at AS createdAt, updated_at AS updatedAt
         FROM dictionary
         WHERE workspace_id IS NULL OR workspace_id = ?
         ORDER BY term ASC`
      )
      .all(workspaceId)
    return rows.map((r) => ({
      id: r.id,
      term: r.term,
      meaning: r.meaning,
      workspaceId: r.workspaceId ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt
    }))
  }

  const rows = ctx.db
    .select()
    .from(schema.dictionary)
    .orderBy(asc(schema.dictionary.term))
    .all()

  return rows.map(mapDictionaryRow)
}

export function upsertDictionaryEntry(
  ctx: DatabaseContext,
  input: {
    id?: string
    term: string
    meaning: string
    workspaceId?: string | null
  }
): DictionaryEntryDTO {
  const cleanTerm = input.term.trim()
  const cleanMeaning = input.meaning.trim()
  const wsId = input.workspaceId ?? null
  const now = new Date().toISOString()

  if (input.id) {
    ctx.db
      .update(schema.dictionary)
      .set({
        term: cleanTerm,
        meaning: cleanMeaning,
        workspaceId: wsId,
        updatedAt: now
      })
      .where(eq(schema.dictionary.id, input.id))
      .run()

    const updated = ctx.db
      .select()
      .from(schema.dictionary)
      .where(eq(schema.dictionary.id, input.id))
      .get()
    if (!updated) throw new Error('Không tìm thấy mục từ điển sau khi cập nhật')
    return mapDictionaryRow(updated)
  }

  // Deduplicate by (vi_norm(term), workspace_id)
  const normTerm = cleanTerm.normalize('NFC').toLocaleLowerCase('vi-VN')
  const existing = wsId
    ? ctx.sqlite
        .prepare<[string, string], { id: string }>(
          'SELECT id FROM dictionary WHERE vi_norm(term) = ? AND workspace_id = ?'
        )
        .get(normTerm, wsId)
    : ctx.sqlite
        .prepare<[string], { id: string }>(
          'SELECT id FROM dictionary WHERE vi_norm(term) = ? AND workspace_id IS NULL'
        )
        .get(normTerm)

  const targetId = existing?.id ?? randomUUID()
  if (existing) {
    ctx.db
      .update(schema.dictionary)
      .set({
        term: cleanTerm,
        meaning: cleanMeaning,
        updatedAt: now
      })
      .where(eq(schema.dictionary.id, existing.id))
      .run()
  } else {
    ctx.db
      .insert(schema.dictionary)
      .values({
        id: targetId,
        term: cleanTerm,
        meaning: cleanMeaning,
        workspaceId: wsId,
        createdAt: now,
        updatedAt: now
      })
      .run()
  }

  const saved = ctx.db
    .select()
    .from(schema.dictionary)
    .where(eq(schema.dictionary.id, targetId))
    .get()
  if (!saved) throw new Error('Không thể đọc mục từ điển vừa lưu')
  return mapDictionaryRow(saved)
}

export function deleteDictionaryEntry(ctx: DatabaseContext, id: string): void {
  ctx.db.delete(schema.dictionary).where(eq(schema.dictionary.id, id)).run()
}

/**
 * Returns dictionary entries safe to inject into Gemini prompt:
 * - Global entries (`workspace_id IS NULL`)
 * - Entries belonging ONLY to eligible non-`no_ai` workspaces (privacy gate!)
 */
export function getDictionaryEntriesForAiPrompt(
  ctx: DatabaseContext,
  eligibleWorkspaceIds: Set<string>,
  preselectedWorkspaceId?: string | null
): DictionaryEntryDTO[] {
  const all = listDictionaryEntries(ctx)
  return all.filter((entry) => {
    if (entry.workspaceId === null) return true
    if (!eligibleWorkspaceIds.has(entry.workspaceId)) return false
    if (preselectedWorkspaceId && entry.workspaceId !== preselectedWorkspaceId) return false
    return true
  })
}
