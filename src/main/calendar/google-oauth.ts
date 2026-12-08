import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DpapiSecretStore } from '@main/secrets/secret-store'

export const GOOGLE_CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'

export interface StoredGoogleOAuthTokens {
  accessToken: string
  refreshToken: string | null
  expiresAtMs: number
  scope: string
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = toBase64Url(randomBytes(48))
  const sha256 = createHash('sha256').update(codeVerifier, 'ascii').digest()
  const codeChallenge = toBase64Url(sha256)
  return { codeVerifier, codeChallenge }
}

export function readStoredGoogleTokens(secretStore: DpapiSecretStore): StoredGoogleOAuthTokens | null {
  const raw = secretStore.getSecret('google_oauth_tokens')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredGoogleOAuthTokens>
    if (parsed && typeof parsed.accessToken === 'string' && parsed.accessToken.length > 0) {
      return {
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
        expiresAtMs: typeof parsed.expiresAtMs === 'number' ? parsed.expiresAtMs : 0,
        scope: typeof parsed.scope === 'string' ? parsed.scope : GOOGLE_CALENDAR_EVENTS_SCOPE
      }
    }
  } catch {
    return null
  }
  return null
}

export function saveStoredGoogleTokens(
  secretStore: DpapiSecretStore,
  tokens: StoredGoogleOAuthTokens
): void {
  secretStore.setSecret('google_oauth_tokens', JSON.stringify(tokens))
}

export function disconnectGoogleCalendarTokens(secretStore: DpapiSecretStore): void {
  secretStore.deleteSecret('google_oauth_tokens')
}

export function parseGoogleDesktopCredentialsJson(rawJson: string): {
  clientId: string
  clientSecret: string | null
} {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>
  } catch {
    throw new Error('File không đúng định dạng JSON của Google Cloud')
  }

  if (parsed && typeof parsed === 'object' && parsed['web'] && !parsed['installed']) {
    throw new Error(
      'File JSON này là loại "Web application". Khi tạo OAuth Client ID trên Google Cloud Console, vui lòng chọn Application type là "Desktop app".'
    )
  }

  const container =
    parsed && typeof parsed['installed'] === 'object' && parsed['installed'] !== null
      ? (parsed['installed'] as Record<string, unknown>)
      : parsed

  const clientId =
    typeof container?.['client_id'] === 'string' ? container['client_id'].trim() : ''
  const clientSecret =
    typeof container?.['client_secret'] === 'string' && container['client_secret'].trim().length > 0
      ? container['client_secret'].trim()
      : null

  if (!clientId) {
    throw new Error(
      'Không tìm thấy trường "client_id" trong file JSON. Hãy tải file credentials JSON của OAuth 2.0 Client ID (loại Desktop app).'
    )
  }

  return { clientId, clientSecret }
}

export interface LoopbackOAuthOptions {
  clientId: string
  clientSecret?: string | null
  secretStore: DpapiSecretStore
  openExternalUrl: (
    url: string,
    simulateCallback?: (callbackRequestPath: string) => Promise<void>
  ) => Promise<void>
  fetchFn?: typeof fetch
  timeoutMs?: number
}

let activePendingOAuthCancel: (() => void) | null = null

/**
 * Runs Desktop Loopback (127.0.0.1:ephemeral) OAuth 2.0 Authorization Code flow with S256 PKCE.
 * Stores tokens exclusively via Windows DPAPI (`DpapiSecretStore`).
 */
export async function runLoopbackGoogleOAuth(
  options: LoopbackOAuthOptions
): Promise<StoredGoogleOAuthTokens> {
  // Cancel any previous unfinished loopback wait immediately
  if (activePendingOAuthCancel) {
    activePendingOAuthCancel()
    activePendingOAuthCancel = null
  }

  const fetchImpl = options.fetchFn ?? fetch
  const timeoutMs = options.timeoutMs ?? 180_000
  const { codeVerifier, codeChallenge } = generatePkcePair()
  const expectedState = toBase64Url(randomBytes(18))

  return await new Promise<StoredGoogleOAuthTokens>((resolve, reject) => {
    let settled = false
    let timer: NodeJS.Timeout | null = null

    const processCallbackPath = async (rawPath: string): Promise<StoredGoogleOAuthTokens> => {
      const reqUrl = new URL(rawPath, 'http://127.0.0.1')
      const errorParam = reqUrl.searchParams.get('error')
      const code = reqUrl.searchParams.get('code')
      const returnedState = reqUrl.searchParams.get('state')

      if (errorParam) {
        throw new Error(`Google OAuth bị từ chối: ${errorParam}`)
      }
      if (!code || returnedState !== expectedState) {
        throw new Error('Phản hồi OAuth không hợp lệ (sai state hoặc thiếu code)')
      }

      const address = server.address() as AddressInfo
      const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`

      const body = new URLSearchParams({
        client_id: options.clientId,
        code,
        code_verifier: codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri
      })
      if (options.clientSecret && options.clientSecret.trim().length > 0) {
        body.set('client_secret', options.clientSecret.trim())
      }

      const tokenResp = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })

      if (!tokenResp.ok) {
        const errText = await tokenResp.text()
        throw new Error(`Đổi mã OAuth thất bại (HTTP ${tokenResp.status}): ${errText}`)
      }

      const tokenJson = (await tokenResp.json()) as {
        access_token: string
        refresh_token?: string
        expires_in?: number
        scope?: string
      }

      const existing = readStoredGoogleTokens(options.secretStore)
      const stored: StoredGoogleOAuthTokens = {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? existing?.refreshToken ?? null,
        expiresAtMs: Date.now() + (tokenJson.expires_in ?? 3600) * 1000,
        scope: tokenJson.scope ?? GOOGLE_CALENDAR_EVENTS_SCOPE
      }

      saveStoredGoogleTokens(options.secretStore, stored)
      return stored
    }

    const server = createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (reqUrl.pathname !== '/oauth2callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not found')
          return
        }

        const stored = await processCallbackPath(req.url ?? '/')

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          Connection: 'close'
        })
        res.end(
          `<!doctype html><html><head><meta charset="utf-8"><title>Taskmate — Google Calendar</title></head>
           <body style="font-family:'Segoe UI',system-ui,sans-serif;background:#F5FAFF;color:#0F172A;display:flex;align-items:center;justify-content:center;height:90vh;margin:0;">
             <div style="background:#fff;border:1px solid #CBD5E1;border-radius:18px;padding:28px 36px;box-shadow:0 12px 32px rgba(15,23,42,0.08);text-align:center;max-width:420px;">
               <h2 style="color:#007AFF;margin:0 0 8px;">Đã kết nối Google Calendar!</h2>
               <p style="margin:0;color:#475569;font-size:14px;">Bạn có thể đóng tab trình duyệt này và quay lại ứng dụng Taskmate.</p>
             </div>
           </body></html>`
        )

        finishWithSuccess(stored)
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err)
        const friendlyHint = /client_secret is missing|invalid_client/i.test(rawMsg)
          ? 'Thiếu hoặc sai Client Secret (GOCSPX-...). Vui lòng mở Taskmate → Cài đặt → Google Calendar, bấm "Thay đổi Client ID" và nhập thêm Client Secret (hoặc chọn trực tiếp file JSON tải từ Google Cloud).'
          : rawMsg.replace(/[<>&"]/g, '')
        res.writeHead(400, {
          'Content-Type': 'text/html; charset=utf-8',
          Connection: 'close'
        })
        res.end(
          `<!doctype html><html><head><meta charset="utf-8"><title>Taskmate — Lỗi kết nối OAuth</title></head>
           <body style="font-family:'Segoe UI',system-ui,sans-serif;background:#F5FAFF;color:#0F172A;display:flex;align-items:center;justify-content:center;height:90vh;margin:0;">
             <div style="background:#fff;border:1px solid #FCA5A5;border-radius:18px;padding:28px 36px;box-shadow:0 12px 32px rgba(15,23,42,0.08);max-width:480px;">
               <h3 style="color:#DC2626;margin:0 0 10px;">Kết nối Google Calendar chưa hoàn tất</h3>
               <p style="margin:0 0 10px;color:#334155;font-size:14px;line-height:1.55;">${friendlyHint}</p>
               <p style="margin:0;color:#64748B;font-size:12.5px;">Bạn có thể đóng tab này và thử lại từ ứng dụng Taskmate.</p>
             </div>
           </body></html>`
        )
        finishWithError(err instanceof Error ? err : new Error(rawMsg))
      }
    })

    const cleanup = () => {
      if (activePendingOAuthCancel === cancelPrevious) {
        activePendingOAuthCancel = null
      }
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      try {
        server.close()
        server.closeAllConnections?.()
      } catch {
        // Ignore server close errors
      }
    }

    const cancelPrevious = () => {
      finishWithError(new Error('Đã hủy phiên đăng nhập Google OAuth trước đó để mở phiên mới'))
    }
    activePendingOAuthCancel = cancelPrevious

    const finishWithSuccess = (tokens: StoredGoogleOAuthTokens) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(tokens)
    }

    const finishWithError = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    server.on('error', (err) => {
      finishWithError(err)
    })

    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`

      const authUrl = new URL(GOOGLE_AUTH_ENDPOINT)
      authUrl.searchParams.set('client_id', options.clientId)
      authUrl.searchParams.set('redirect_uri', redirectUri)
      authUrl.searchParams.set('response_type', 'code')
      authUrl.searchParams.set('scope', GOOGLE_CALENDAR_EVENTS_SCOPE)
      authUrl.searchParams.set('code_challenge', codeChallenge)
      authUrl.searchParams.set('code_challenge_method', 'S256')
      authUrl.searchParams.set('access_type', 'offline')
      authUrl.searchParams.set('prompt', 'consent')
      authUrl.searchParams.set('state', expectedState)

      timer = setTimeout(() => {
        finishWithError(new Error('Quá thời gian chờ đăng nhập Google OAuth (3 phút)'))
      }, timeoutMs)

      options
        .openExternalUrl(authUrl.toString(), async (callbackPath) => {
          const stored = await processCallbackPath(callbackPath)
          finishWithSuccess(stored)
        })
        .catch((err) => {
          finishWithError(err instanceof Error ? err : new Error(String(err)))
        })
    })
  })
}

/**
 * Returns a valid Google OAuth access token, refreshing automatically via `refresh_token` if needed.
 */
export async function getValidGoogleAccessToken(params: {
  secretStore: DpapiSecretStore
  clientId: string
  clientSecret?: string | null
  fetchFn?: typeof fetch
  nowMs?: number
}): Promise<string | null> {
  const stored = readStoredGoogleTokens(params.secretStore)
  if (!stored) return null

  const nowMs = params.nowMs ?? Date.now()
  if (stored.expiresAtMs - nowMs > 60_000) {
    return stored.accessToken
  }

  if (!stored.refreshToken || !params.clientId.trim()) {
    return null
  }

  const fetchImpl = params.fetchFn ?? fetch
  const clientSecret =
    params.clientSecret !== undefined
      ? params.clientSecret?.trim() || null
      : params.secretStore.getSecret('google_oauth_client_secret')?.trim() || null
  const body = new URLSearchParams({
    client_id: params.clientId.trim(),
    grant_type: 'refresh_token',
    refresh_token: stored.refreshToken
  })
  if (clientSecret) {
    body.set('client_secret', clientSecret)
  }

  const resp = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  })

  if (!resp.ok) {
    const errText = await resp.text()
    throw new Error(`Làm mới token Google thất bại (HTTP ${resp.status}): ${errText}`)
  }

  const refreshed = (await resp.json()) as {
    access_token: string
    expires_in?: number
    refresh_token?: string
    scope?: string
  }

  const updated: StoredGoogleOAuthTokens = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token ?? stored.refreshToken,
    expiresAtMs: nowMs + (refreshed.expires_in ?? 3600) * 1000,
    scope: refreshed.scope ?? stored.scope
  }
  saveStoredGoogleTokens(params.secretStore, updated)
  return updated.accessToken
}
