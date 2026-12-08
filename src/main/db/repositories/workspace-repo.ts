import { randomUUID } from 'node:crypto'
import { asc, desc, eq } from 'drizzle-orm'
import type {
  WorkspaceCreatePayload,
  WorkspaceDTO,
  WorkspaceUpdatePayload
} from '@shared/ipc-schemas'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'

function mapWorkspaceRow(row: typeof schema.workspaces.$inferSelect): WorkspaceDTO {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    context: row.context,
    noAi: row.noAi === 1,
    isDefault: row.isDefault === 1,
    archived: row.archived === 1,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

export function getDefaultWorkspace(ctx: DatabaseContext): WorkspaceDTO {
  const row = ctx.db
    .select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.isDefault, 1))
    .get()

  if (!row) {
    throw new Error('Default workspace "Cá nhân" not found in database')
  }

  return mapWorkspaceRow(row)
}

export function getWorkspaceById(ctx: DatabaseContext, id: string): WorkspaceDTO | null {
  const row = ctx.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, id)).get()
  return row ? mapWorkspaceRow(row) : null
}

export function listWorkspaces(
  ctx: DatabaseContext,
  options: { includeArchived?: boolean } = {}
): WorkspaceDTO[] {
  const rows = options.includeArchived
    ? ctx.db
        .select()
        .from(schema.workspaces)
        .orderBy(
          desc(schema.workspaces.isDefault),
          asc(schema.workspaces.sortOrder),
          asc(schema.workspaces.createdAt)
        )
        .all()
    : ctx.db
        .select()
        .from(schema.workspaces)
        .where(eq(schema.workspaces.archived, 0))
        .orderBy(
          desc(schema.workspaces.isDefault),
          asc(schema.workspaces.sortOrder),
          asc(schema.workspaces.createdAt)
        )
        .all()

  return rows.map(mapWorkspaceRow)
}

export function createWorkspace(
  ctx: DatabaseContext,
  payload: WorkspaceCreatePayload
): WorkspaceDTO {
  const now = new Date().toISOString()
  const maxOrderRow = ctx.sqlite
    .prepare<[], { maxOrder: number | null }>('SELECT MAX(sort_order) AS maxOrder FROM workspaces')
    .get()
  const nextOrder = (maxOrderRow?.maxOrder ?? 0) + 1
  const id = randomUUID()

  ctx.db
    .insert(schema.workspaces)
    .values({
      id,
      name: payload.name.trim(),
      color: payload.color,
      icon: payload.icon.trim(),
      context: payload.context.trim(),
      noAi: payload.noAi ? 1 : 0,
      isDefault: 0,
      archived: 0,
      sortOrder: nextOrder,
      createdAt: now,
      updatedAt: now
    })
    .run()

  const created = getWorkspaceById(ctx, id)
  if (!created) {
    throw new Error('Failed to load newly created workspace')
  }
  return created
}

export function updateWorkspace(
  ctx: DatabaseContext,
  payload: WorkspaceUpdatePayload
): WorkspaceDTO {
  const existing = ctx.db
    .select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.id, payload.id))
    .get()

  if (!existing) {
    throw new Error(`Workspace not found: ${payload.id}`)
  }

  if (existing.isDefault === 1) {
    if (payload.name !== undefined && payload.name.trim() !== existing.name) {
      throw new Error('Không thể đổi tên workspace mặc định "Cá nhân"')
    }
    if (payload.archived === true) {
      throw new Error('Không thể lưu trữ workspace mặc định "Cá nhân"')
    }
  }

  const now = new Date().toISOString()
  ctx.db
    .update(schema.workspaces)
    .set({
      name: payload.name !== undefined ? payload.name.trim() : existing.name,
      color: payload.color ?? existing.color,
      icon: payload.icon !== undefined ? payload.icon.trim() : existing.icon,
      context: payload.context !== undefined ? payload.context.trim() : existing.context,
      noAi: payload.noAi !== undefined ? (payload.noAi ? 1 : 0) : existing.noAi,
      archived: payload.archived !== undefined ? (payload.archived ? 1 : 0) : existing.archived,
      sortOrder: payload.sortOrder ?? existing.sortOrder,
      updatedAt: now
    })
    .where(eq(schema.workspaces.id, payload.id))
    .run()

  const updated = getWorkspaceById(ctx, payload.id)
  if (!updated) {
    throw new Error('Failed to load updated workspace')
  }
  return updated
}

export function deleteWorkspace(ctx: DatabaseContext, id: string): void {
  const deleteTx = ctx.sqlite.transaction(() => {
    const target = ctx.db
      .select()
      .from(schema.workspaces)
      .where(eq(schema.workspaces.id, id))
      .get()

    if (!target) {
      throw new Error(`Workspace not found: ${id}`)
    }

    if (target.isDefault === 1) {
      throw new Error('Không thể xóa workspace mặc định "Cá nhân"')
    }

    const defaultWs = getDefaultWorkspace(ctx)
    const now = new Date().toISOString()

    // Reassign tasks in deleted workspace to default "Cá nhân" workspace so no tasks are lost
    ctx.db
      .update(schema.tasks)
      .set({
        workspaceId: defaultWs.id,
        updatedAt: now
      })
      .where(eq(schema.tasks.workspaceId, id))
      .run()

    ctx.db.delete(schema.workspaces).where(eq(schema.workspaces.id, id)).run()
  })

  deleteTx()
}
