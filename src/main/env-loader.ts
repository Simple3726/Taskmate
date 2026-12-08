import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Lightweight zero-dependency .env loader for local development and Vitest.
 * Never overwrites already-set process.env variables.
 */
export function loadLocalDotEnv(cwd: string = process.cwd()): void {
  const envPath = resolve(cwd, '.env')
  if (!existsSync(envPath)) return

  try {
    const content = readFileSync(envPath, 'utf-8')
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue

      const eqIndex = line.indexOf('=')
      if (eqIndex <= 0) continue

      const key = line.slice(0, eqIndex).trim()
      let value = line.slice(eqIndex + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }

      if (key && process.env[key] === undefined) {
        process.env[key] = value
      }
    }
  } catch {
    // Ignore unreadable .env files
  }
}
