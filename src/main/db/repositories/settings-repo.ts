import { eq } from 'drizzle-orm'
import type { DatabaseContext } from '@main/db/connection'
import * as schema from '@main/db/schema'

export function getSetting(ctx: DatabaseContext, key: string): string | null {
  const row = ctx.db.select().from(schema.settings).where(eq(schema.settings.key, key)).get()
  return row?.value ?? null
}

export function setSetting(ctx: DatabaseContext, key: string, value: string): void {
  const now = new Date().toISOString()
  ctx.sqlite
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, value, now)
}
