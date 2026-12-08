import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

function readEnvValue(key: string): string {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess

  const envPath = resolve('.env')
  if (!existsSync(envPath)) return ''

  try {
    const raw = readFileSync(envPath, 'utf-8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq === -1) continue
      const k = trimmed.slice(0, eq).trim()
      if (k !== key) continue
      let v = trimmed.slice(eq + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1)
      }
      return v.trim()
    }
  } catch {
    return ''
  }
  return ''
}

const builtinGoogleClientId = readEnvValue('GOOGLE_OAUTH_CLIENT_ID')
const builtinGoogleClientSecret = readEnvValue('GOOGLE_OAUTH_CLIENT_SECRET')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    define: {
      __BUILTIN_GOOGLE_CLIENT_ID__: JSON.stringify(builtinGoogleClientId),
      __BUILTIN_GOOGLE_CLIENT_SECRET__: JSON.stringify(builtinGoogleClientSecret)
    },
    resolve: {
      alias: {
        '@main': resolve('src/main'),
        '@shared': resolve('src/shared')
      }
    },
    build: {
      rollupOptions: {
        external: ['better-sqlite3']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
