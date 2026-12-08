import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface EncryptionBackend {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

export type SecretKeyName =
  | 'gemini_api_key'
  | 'google_oauth_tokens'
  | 'google_oauth_client_secret'

interface EncryptedSecretFileFormat {
  version: 1
  entries: Partial<Record<SecretKeyName, string>>
}

/**
 * Stores sensitive credentials (Gemini API key, Google OAuth tokens) exclusively
 * using Electron safeStorage (Windows DPAPI) in an isolated encrypted file outside
 * SQLite, backups, logs, and JSON exports.
 */
export class DpapiSecretStore {
  constructor(
    private readonly secretFilePath: string,
    private readonly cryptoBackend: EncryptionBackend
  ) {}

  private readFilePayload(): EncryptedSecretFileFormat {
    if (!existsSync(this.secretFilePath)) {
      return { version: 1, entries: {} }
    }
    try {
      const raw = readFileSync(this.secretFilePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<EncryptedSecretFileFormat>
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
        return { version: 1, entries: parsed.entries }
      }
    } catch {
      // Corrupted secret file falls back to empty object
    }
    return { version: 1, entries: {} }
  }

  private writeFilePayload(payload: EncryptedSecretFileFormat): void {
    mkdirSync(dirname(this.secretFilePath), { recursive: true })
    writeFileSync(this.secretFilePath, JSON.stringify(payload, null, 2), 'utf-8')
  }

  public setSecret(name: SecretKeyName, plainValue: string): void {
    if (!this.cryptoBackend.isEncryptionAvailable()) {
      throw new Error('Windows DPAPI (safeStorage) không khả dụng trên hệ thống này')
    }
    const encryptedBuf = this.cryptoBackend.encryptString(plainValue)
    const payload = this.readFilePayload()
    payload.entries[name] = encryptedBuf.toString('base64')
    this.writeFilePayload(payload)
  }

  public getSecret(name: SecretKeyName): string | null {
    const payload = this.readFilePayload()
    const b64 = payload.entries[name]
    if (!b64) return null

    if (!this.cryptoBackend.isEncryptionAvailable()) {
      return null
    }

    try {
      const buf = Buffer.from(b64, 'base64')
      return this.cryptoBackend.decryptString(buf)
    } catch {
      return null
    }
  }

  public deleteSecret(name: SecretKeyName): void {
    const payload = this.readFilePayload()
    if (payload.entries[name] !== undefined) {
      delete payload.entries[name]
      this.writeFilePayload(payload)
    }
  }

  public hasSecret(name: SecretKeyName): boolean {
    const val = this.getSecret(name)
    return Boolean(val && val.trim().length > 0)
  }
}
