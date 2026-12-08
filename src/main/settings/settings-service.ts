import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  DEFAULT_QUICK_CAPTURE_SHORTCUT,
  DEFAULT_TIME_CONVENTIONS,
  DEFAULT_TIMEZONE,
  SETTING_KEYS
} from '@shared/constants'
import type {
  AppSettingsDTO,
  SettingsUpdatePayload,
  TestApiKeyResultDTO
} from '@shared/ipc-schemas'
import {
  AVAILABLE_GEMINI_MODELS,
  createGoogleGenAiClient,
  DEFAULT_GEMINI_MODEL
} from '@main/ai/gemini-parser'
import { getBackupStatus } from '@main/backup/backup-service'
import type { DatabaseContext } from '@main/db/connection'
import { getSetting, setSetting } from '@main/db/repositories/settings-repo'
import type { DpapiSecretStore } from '@main/secrets/secret-store'

function maskApiKey(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length <= 10) return '••••••••'
  return `${trimmed.slice(0, 5)}••••••${trimmed.slice(-4)}`
}

export function resolveEffectiveGeminiApiKey(secretStore: DpapiSecretStore): {
  key: string | null
  source: 'dpapi' | 'env' | 'none'
} {
  const dpapiKey = secretStore.getSecret('gemini_api_key')?.trim()
  if (dpapiKey) {
    return { key: dpapiKey, source: 'dpapi' }
  }
  const envKey = process.env['GEMINI_API_KEY']?.trim()
  if (envKey) {
    return { key: envKey, source: 'env' }
  }
  return { key: null, source: 'none' }
}

export function getAppSettings(
  ctx: DatabaseContext,
  secretStore: DpapiSecretStore,
  defaultBackupDir: string
): AppSettingsDTO {
  const { key, source } = resolveEffectiveGeminiApiKey(secretStore)
  const backupStatus = getBackupStatus(ctx, defaultBackupDir)

  const rawThreshold = getSetting(ctx, SETTING_KEYS.CONFIDENCE_THRESHOLD)
  const parsedThreshold = rawThreshold ? Number(rawThreshold) : DEFAULT_CONFIDENCE_THRESHOLD
  const confidenceThreshold =
    Number.isFinite(parsedThreshold) && parsedThreshold >= 0.1 && parsedThreshold <= 0.95
      ? parsedThreshold
      : DEFAULT_CONFIDENCE_THRESHOLD

  const rawLead = getSetting(ctx, SETTING_KEYS.REMINDER_LEAD_MINUTES)
  const parsedLead = rawLead !== null ? Number(rawLead) : 15
  const reminderLeadMinutes =
    Number.isInteger(parsedLead) && parsedLead >= 0 && parsedLead <= 240 ? parsedLead : 15

  return {
    geminiModel: getSetting(ctx, SETTING_KEYS.GEMINI_MODEL) ?? DEFAULT_GEMINI_MODEL,
    availableModels: [...AVAILABLE_GEMINI_MODELS],
    apiKeySource: source,
    apiKeyHint: key ? maskApiKey(key) : null,
    quickCaptureShortcut:
      getSetting(ctx, SETTING_KEYS.QUICK_CAPTURE_SHORTCUT) ?? DEFAULT_QUICK_CAPTURE_SHORTCUT,
    timezone: getSetting(ctx, SETTING_KEYS.TIMEZONE) ?? DEFAULT_TIMEZONE,
    timeConventions: {
      morning: getSetting(ctx, SETTING_KEYS.TIME_MORNING) ?? DEFAULT_TIME_CONVENTIONS.morning,
      noon: getSetting(ctx, SETTING_KEYS.TIME_NOON) ?? DEFAULT_TIME_CONVENTIONS.noon,
      afternoon:
        getSetting(ctx, SETTING_KEYS.TIME_AFTERNOON) ?? DEFAULT_TIME_CONVENTIONS.afternoon,
      evening: getSetting(ctx, SETTING_KEYS.TIME_EVENING) ?? DEFAULT_TIME_CONVENTIONS.evening,
      endOfDay: getSetting(ctx, SETTING_KEYS.TIME_END_OF_DAY) ?? DEFAULT_TIME_CONVENTIONS.endOfDay
    },
    confidenceThreshold,
    backupDir: backupStatus.backupDir,
    lastBackupAt: backupStatus.lastBackupAt,
    backupCount: backupStatus.backupCount,
    backupOverdueWarning: backupStatus.overdueWarning,
    daysSinceBackup: backupStatus.daysSinceBackup,
    autoLaunchOnLogin: getSetting(ctx, SETTING_KEYS.AUTO_LAUNCH_ON_LOGIN) === 'true',
    autoProcessInbox: (getSetting(ctx, SETTING_KEYS.AUTO_PROCESS_INBOX) ?? 'true') !== 'false',
    remindersEnabled: (getSetting(ctx, SETTING_KEYS.REMINDERS_ENABLED) ?? 'true') !== 'false',
    reminderLeadMinutes,
    reminderAllDayTime: getSetting(ctx, SETTING_KEYS.REMINDER_ALL_DAY_TIME) ?? '08:00',
    dailyBriefingEnabled:
      (getSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_ENABLED) ?? 'true') !== 'false',
    dailyBriefingTime: getSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_TIME) ?? '08:00',
    calendarSyncEnabled:
      (getSetting(ctx, SETTING_KEYS.CALENDAR_SYNC_ENABLED) ?? 'true') !== 'false',
    calendarReadForBriefing:
      (getSetting(ctx, SETTING_KEYS.CALENDAR_READ_FOR_BRIEFING) ?? 'true') !== 'false'
  }
}

export function updateAppSettings(
  ctx: DatabaseContext,
  payload: SettingsUpdatePayload,
  callbacks: {
    onShortcutChanged?: () => void
    onAutoLaunchChanged?: (enabled: boolean) => void
  } = {}
): void {
  if (payload.geminiModel !== undefined) {
    setSetting(ctx, SETTING_KEYS.GEMINI_MODEL, payload.geminiModel)
  }
  if (payload.quickCaptureShortcut !== undefined) {
    setSetting(ctx, SETTING_KEYS.QUICK_CAPTURE_SHORTCUT, payload.quickCaptureShortcut)
    callbacks.onShortcutChanged?.()
  }
  if (payload.timezone !== undefined) {
    setSetting(ctx, SETTING_KEYS.TIMEZONE, payload.timezone)
  }
  if (payload.confidenceThreshold !== undefined) {
    setSetting(ctx, SETTING_KEYS.CONFIDENCE_THRESHOLD, String(payload.confidenceThreshold))
  }
  if (payload.backupDir !== undefined) {
    setSetting(ctx, SETTING_KEYS.BACKUP_DIR, payload.backupDir)
  }
  if (payload.autoLaunchOnLogin !== undefined) {
    setSetting(
      ctx,
      SETTING_KEYS.AUTO_LAUNCH_ON_LOGIN,
      payload.autoLaunchOnLogin ? 'true' : 'false'
    )
    callbacks.onAutoLaunchChanged?.(payload.autoLaunchOnLogin)
  }
  if (payload.autoProcessInbox !== undefined) {
    setSetting(
      ctx,
      SETTING_KEYS.AUTO_PROCESS_INBOX,
      payload.autoProcessInbox ? 'true' : 'false'
    )
  }
  if (payload.remindersEnabled !== undefined) {
    setSetting(ctx, SETTING_KEYS.REMINDERS_ENABLED, payload.remindersEnabled ? 'true' : 'false')
  }
  if (payload.reminderLeadMinutes !== undefined) {
    setSetting(ctx, SETTING_KEYS.REMINDER_LEAD_MINUTES, String(payload.reminderLeadMinutes))
  }
  if (payload.reminderAllDayTime !== undefined) {
    setSetting(ctx, SETTING_KEYS.REMINDER_ALL_DAY_TIME, payload.reminderAllDayTime)
  }
  if (payload.dailyBriefingEnabled !== undefined) {
    setSetting(
      ctx,
      SETTING_KEYS.DAILY_BRIEFING_ENABLED,
      payload.dailyBriefingEnabled ? 'true' : 'false'
    )
  }
  if (payload.dailyBriefingTime !== undefined) {
    setSetting(ctx, SETTING_KEYS.DAILY_BRIEFING_TIME, payload.dailyBriefingTime)
  }
  if (payload.calendarSyncEnabled !== undefined) {
    setSetting(
      ctx,
      SETTING_KEYS.CALENDAR_SYNC_ENABLED,
      payload.calendarSyncEnabled ? 'true' : 'false'
    )
  }
  if (payload.calendarReadForBriefing !== undefined) {
    setSetting(
      ctx,
      SETTING_KEYS.CALENDAR_READ_FOR_BRIEFING,
      payload.calendarReadForBriefing ? 'true' : 'false'
    )
  }
  if (payload.timeConventions) {
    setSetting(ctx, SETTING_KEYS.TIME_MORNING, payload.timeConventions.morning)
    setSetting(ctx, SETTING_KEYS.TIME_NOON, payload.timeConventions.noon)
    setSetting(ctx, SETTING_KEYS.TIME_AFTERNOON, payload.timeConventions.afternoon)
    setSetting(ctx, SETTING_KEYS.TIME_EVENING, payload.timeConventions.evening)
    setSetting(ctx, SETTING_KEYS.TIME_END_OF_DAY, payload.timeConventions.endOfDay)
  }
}

export async function testGeminiConnection(params: {
  apiKey: string | null
  model: string
}): Promise<TestApiKeyResultDTO> {
  const startedAt = performance.now()
  if (!params.apiKey || !params.apiKey.trim()) {
    return {
      ok: false,
      model: params.model,
      latencyMs: 0,
      error: 'Chưa nhập Gemini API key'
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)

  try {
    const client = createGoogleGenAiClient(params.apiKey)
    await client.models.generateContent({
      model: params.model,
      contents: 'Reply with OK',
      config: {
        maxOutputTokens: 8,
        temperature: 0,
        abortSignal: controller.signal
      }
    })
    return {
      ok: true,
      model: params.model,
      latencyMs: Math.round(performance.now() - startedAt)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      model: params.model,
      latencyMs: Math.round(performance.now() - startedAt),
      error: msg
    }
  } finally {
    clearTimeout(timer)
  }
}
