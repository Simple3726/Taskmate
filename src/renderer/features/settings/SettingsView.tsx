import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  KeyRound,
  Keyboard,
  Loader2,
  Pencil,
  Play,
  ShieldCheck,
  Trash2,
  Wifi
} from 'lucide-react'
import { toast } from 'sonner'
import type { AppSettingsDTO, TestApiKeyResultDTO } from '@shared/ipc-schemas'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import {
  V02BackupExtension,
  V02FeatureSections
} from '@renderer/features/settings/V02SettingsSections'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

const COMMON_TIMEZONES = [
  'Asia/Ho_Chi_Minh',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Tokyo',
  'UTC'
]

const SHORTCUT_PRESETS = ['Alt+Shift+Space', 'Ctrl+Shift+Space', 'Alt+Space']

function formatRecordedAccelerator(event: React.KeyboardEvent<HTMLInputElement>): string | null {
  const ignoredKeys = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS'])
  if (ignoredKeys.has(event.key)) return null

  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')

  // Require at least 1 modifier key for a global shortcut
  if (parts.length === 0) return null

  let mainKey = event.key
  if (mainKey === ' ') mainKey = 'Space'
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase()

  parts.push(mainKey)
  return parts.join('+')
}

export function SettingsView() {
  const refreshSettingsMeta = useTaskmateStore((s) => s.refreshSettingsMeta)

  const [settings, setSettings] = useState<AppSettingsDTO | null>(null)
  const [isEditingApiKey, setIsEditingApiKey] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [shortcutDraft, setShortcutDraft] = useState('')
  const [isRecordingShortcut, setIsRecordingShortcut] = useState(false)
  const [timeDraft, setTimeDraft] = useState({
    morning: '09:00',
    noon: '12:00',
    afternoon: '15:00',
    evening: '19:00',
    endOfDay: '17:30'
  })

  const [testingApi, setTestingApi] = useState(false)
  const [testResult, setTestResult] = useState<TestApiKeyResultDTO | null>(null)
  const [savingApiKey, setSavingApiKey] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)
  const [exportingJson, setExportingJson] = useState(false)

  const apiKeyInputRef = useRef<HTMLInputElement>(null)
  const shortcutInputRef = useRef<HTMLInputElement>(null)

  const loadSettings = useCallback(async () => {
    if (!window.taskmate) return
    const loaded = await window.taskmate.getSettings()
    setSettings(loaded)
    setShortcutDraft(loaded.quickCaptureShortcut)
    setTimeDraft(loaded.timeConventions)
  }, [])

  useEffect(() => {
    void loadSettings()
    const unsub = window.taskmate?.onDataChanged(() => {
      void loadSettings()
    })
    return () => unsub?.()
  }, [loadSettings])

  const modelOptions: OceanSelectOption[] = useMemo(
    () =>
      (settings?.availableModels ?? []).map((m) => ({
        value: m,
        label: m
      })),
    [settings?.availableModels]
  )

  const timezoneOptions: OceanSelectOption[] = useMemo(
    () => COMMON_TIMEZONES.map((tz) => ({ value: tz, label: tz })),
    []
  )

  const patchSettings = async (
    patch: Parameters<NonNullable<typeof window.taskmate>['updateSettings']>[0],
    successToast?: string
  ) => {
    if (!window.taskmate) return
    try {
      const updated = await window.taskmate.updateSettings(patch)
      setSettings(updated)
      setShortcutDraft(updated.quickCaptureShortcut)
      setTimeDraft(updated.timeConventions)
      await refreshSettingsMeta()
      if (successToast) toast.success(successToast)
    } catch (err) {
      if (settings) {
        setShortcutDraft(settings.quickCaptureShortcut)
      }
      toast.error(err instanceof Error ? err.message : 'Không thể lưu cài đặt')
    }
  }

  const handleSaveApiKey = async () => {
    const clean = apiKeyInput.trim()
    if (!clean || !window.taskmate) {
      toast.error('Vui lòng nhập Gemini API key')
      return
    }
    setSavingApiKey(true)
    try {
      const updated = await window.taskmate.saveGeminiApiKey(clean)
      setSettings(updated)
      setApiKeyInput('')
      setIsEditingApiKey(false)
      setTestResult(null)
      toast.success('Đã mã hóa và lưu Gemini API key bằng Windows DPAPI')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu API key')
    } finally {
      setSavingApiKey(false)
    }
  }

  const handleDeleteApiKey = async () => {
    if (!window.taskmate) return
    const updated = await window.taskmate.deleteGeminiApiKey()
    setSettings(updated)
    setApiKeyInput('')
    setIsEditingApiKey(false)
    setTestResult(null)
    toast.success('Đã xóa Gemini API key khỏi Windows DPAPI')
  }

  const handleTestConnection = async () => {
    if (!window.taskmate || !settings) return
    setTestingApi(true)
    setTestResult(null)
    try {
      const res = await window.taskmate.testGeminiApiKey({
        apiKey: isEditingApiKey && apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        model: settings.geminiModel
      })
      setTestResult(res)
      if (res.ok) {
        toast.success(`Kết nối Gemini thành công (${res.latencyMs} ms)`)
      } else {
        toast.error(res.error || 'Kết nối Gemini thất bại')
      }
    } finally {
      setTestingApi(false)
    }
  }

  const commitCustomShortcut = async (candidateRaw?: string) => {
    if (!settings) return
    const candidate = (candidateRaw ?? shortcutDraft).trim()
    if (!candidate || candidate === settings.quickCaptureShortcut) {
      setShortcutDraft(settings.quickCaptureShortcut)
      return
    }
    await patchSettings(
      { quickCaptureShortcut: candidate },
      `Đã cập nhật phím tắt: ${candidate}`
    )
  }

  const handleBackupNow = async () => {
    if (!window.taskmate) return
    setRunningBackup(true)
    try {
      const res = await window.taskmate.runBackupNow()
      await loadSettings()
      toast.success(`Đã sao lưu thành công: ${res.fileName}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sao lưu thất bại')
    } finally {
      setRunningBackup(false)
    }
  }

  const handlePickBackupFolder = async () => {
    if (!window.taskmate) return
    const picked = await window.taskmate.pickBackupFolder()
    if (picked) {
      await loadSettings()
      toast.success(`Đã đổi thư mục sao lưu sang: ${picked}`)
    }
  }

  const handleExportJson = async () => {
    if (!window.taskmate) return
    setExportingJson(true)
    try {
      const res = await window.taskmate.exportJsonData()
      if (!res.canceled && res.filePath) {
        toast.success(`Đã xuất ${res.taskCount ?? 0} công việc ra file JSON an toàn`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Xuất JSON thất bại')
    } finally {
      setExportingJson(false)
    }
  }

  if (!settings) {
    return (
      <div className="task-card-surface flex flex-1 items-center justify-center p-8 text-[13px] text-ink-secondary">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-ocean-primary" />
        Đang tải cấu hình...
      </div>
    )
  }

  const hasConfiguredApiKey = settings.apiKeySource !== 'none'
  const showApiKeyForm = !hasConfiguredApiKey || isEditingApiKey
  const shortcutDirty = shortcutDraft.trim() !== settings.quickCaptureShortcut

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 pb-6">
      {/* Group 1: AI & Gemini DPAPI Security */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <div className="flex items-center justify-between bg-slate-50/75 px-4 py-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
            <h2 className="text-[13.5px] font-semibold text-ink-primary">
              Trí tuệ nhân tạo (Gemini API)
            </h2>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
              settings.apiKeySource === 'dpapi'
                ? 'bg-semantic-success/15 text-emerald-700'
                : settings.apiKeySource === 'env'
                  ? 'bg-semantic-warning/15 text-amber-800'
                  : 'bg-slate-200/75 text-ink-secondary'
            }`}
          >
            <ShieldCheck className="h-3 w-3" strokeWidth={1.75} />
            {settings.apiKeySource === 'dpapi'
              ? 'Đã mã hóa Windows DPAPI'
              : settings.apiKeySource === 'env'
                ? 'Đang dùng biến môi trường (.env)'
                : 'Chưa cấu hình khóa'}
          </span>
        </div>

        {/* Two-State API Key Management */}
        <div className="space-y-2.5 px-4 py-3.5">
          {!showApiKeyForm ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-slate-200/95 bg-slate-50/85 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-semantic-success/15 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-ink-primary">
                    Đã nhập Gemini API Key{' '}
                    <code className="ml-1 rounded bg-white px-1.5 py-0.5 text-[12px] font-medium text-ink-secondary ring-1 ring-slate-200">
                      {settings.apiKeyHint}
                    </code>
                  </div>
                  <div className="text-[11.5px] text-ink-secondary">
                    {settings.apiKeySource === 'dpapi'
                      ? 'Khóa được mã hóa cục bộ bằng Windows DPAPI (safeStorage).'
                      : 'Đang đọc từ file .env cục bộ — bạn có thể lưu khóa chính thức vào Windows DPAPI.'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingApiKey(true)
                    setTestResult(null)
                    requestAnimationFrame(() => apiKeyInputRef.current?.focus())
                  }}
                  className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-semibold text-ink-primary shadow-sm transition hover:border-ocean-primary/50 hover:text-ocean-primary"
                >
                  <Pencil className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Thay đổi API key
                </button>

                <button
                  type="button"
                  disabled={testingApi}
                  onClick={() => void handleTestConnection()}
                  className="inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/30 bg-ocean-tint px-3 py-1.5 text-[12px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
                >
                  {testingApi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                  Kiểm tra kết nối
                </button>

                {settings.apiKeySource === 'dpapi' ? (
                  <button
                    type="button"
                    title="Xóa API key khỏi Windows DPAPI"
                    onClick={() => void handleDeleteApiKey()}
                    className="inline-flex items-center gap-1 rounded-control px-2.5 py-1.5 text-[12px] font-medium text-semantic-danger transition hover:bg-semantic-danger/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Xóa khóa
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={apiKeyInputRef}
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && apiKeyInput.trim()) {
                      void handleSaveApiKey()
                    } else if (e.key === 'Escape' && hasConfiguredApiKey) {
                      setApiKeyInput('')
                      setIsEditingApiKey(false)
                    }
                  }}
                  placeholder={
                    hasConfiguredApiKey
                      ? 'Nhập Gemini API key mới để thay thế...'
                      : 'Dán Gemini API key của bạn vào đây...'
                  }
                  className="min-w-[240px] flex-1 rounded-control border border-slate-300/90 bg-white px-3 py-1.5 text-[13px] text-ink-primary shadow-sm outline-none transition focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                />
                <button
                  type="button"
                  disabled={!apiKeyInput.trim() || savingApiKey}
                  onClick={() => void handleSaveApiKey()}
                  className="rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-45"
                >
                  Lưu khóa (DPAPI)
                </button>
                <button
                  type="button"
                  disabled={testingApi || (!apiKeyInput.trim() && !hasConfiguredApiKey)}
                  onClick={() => void handleTestConnection()}
                  className="inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/30 bg-ocean-tint px-3 py-1.5 text-[12.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
                >
                  {testingApi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                  Kiểm tra kết nối
                </button>
                {hasConfiguredApiKey ? (
                  <button
                    type="button"
                    onClick={() => {
                      setApiKeyInput('')
                      setIsEditingApiKey(false)
                    }}
                    className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-secondary transition hover:bg-slate-50 hover:text-ink-primary"
                  >
                    Hủy
                  </button>
                ) : null}
              </div>

              <p className="text-[11.5px] text-ink-muted">
                Khóa API được mã hóa riêng bằng Windows DPAPI (<code>safeStorage</code>), không bao
                giờ lưu trong SQLite, bản sao lưu hay file xuất JSON.
              </p>
            </div>
          )}

          {testResult ? (
            <div
              className={`rounded-control px-3 py-2 text-[12px] font-medium ${
                testResult.ok
                  ? 'border border-emerald-200 bg-semantic-success/10 text-emerald-800'
                  : 'border border-red-200 bg-semantic-danger/10 text-semantic-danger'
              }`}
            >
              {testResult.ok ? (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                  Kết nối thành công tới {testResult.model} ({testResult.latencyMs} ms)
                </span>
              ) : (
                <span>
                  Lỗi kết nối ({testResult.model}): {testResult.error}
                </span>
              )}
            </div>
          ) : null}
        </div>

        {/* Model Selection (OceanSelect) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-primary">
              <Cpu className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.75} />
              Model Gemini mặc định
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Ưu tiên dòng Flash tốc độ cao; tự động chuyển sang model dự phòng nếu model hiện tại
              bị quá tải nhu cầu (503 High Demand / 429)
            </p>
          </div>
          <div className="w-56">
            <OceanSelect
              ariaLabel="Chọn Model Gemini"
              value={settings.geminiModel}
              onValueChange={(nextModel) =>
                void patchSettings(
                  { geminiModel: nextModel },
                  `Đã chuyển model sang ${nextModel}`
                )
              }
              options={modelOptions}
            />
          </div>
        </div>

        {/* Confidence Threshold */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">
              Ngưỡng độ tự tin gắn cờ &ldquo;Cần xem lại&rdquo;
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Task có độ tự tin thấp hơn ngưỡng này sẽ tự động gắn nhãn nhắc bạn kiểm tra lại
            </p>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0.3}
              max={0.9}
              step={0.05}
              value={settings.confidenceThreshold}
              onChange={(e) =>
                void patchSettings({ confidenceThreshold: Number(e.target.value) })
              }
              className="w-28 accent-ocean-primary"
            />
            <span className="w-11 text-right text-[12.5px] font-semibold tabular-nums text-ocean-primary">
              {Math.round(settings.confidenceThreshold * 100)}%
            </span>
          </div>
        </div>
      </section>

      {/* Group 2: Global Shortcut & Vietnamese Time Conventions */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <div className="flex items-center gap-2 bg-slate-50/75 px-4 py-3">
          <Keyboard className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
          <h2 className="text-[13.5px] font-semibold text-ink-primary">
            Phím tắt &amp; Quy ước thời gian tiếng Việt
          </h2>
        </div>

        {/* Global Shortcut with Live Recorder + Enter/Save */}
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-ink-primary">
                Phím tắt toàn cục mở Quick-capture
              </div>
              <p className="text-[11.5px] text-ink-muted">
                Đang kích hoạt:{' '}
                <kbd className="rounded bg-ocean-tint px-1.5 py-0.5 font-semibold tabular-nums text-ocean-primary">
                  {settings.quickCaptureShortcut}
                </kbd>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {SHORTCUT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    void patchSettings(
                      { quickCaptureShortcut: preset },
                      `Đã đổi phím tắt sang ${preset}`
                    )
                  }
                  className={`rounded-pill px-2.5 py-1 text-[11.5px] font-medium tabular-nums transition ${
                    settings.quickCaptureShortcut === preset
                      ? 'bg-ocean-primary text-white shadow-sm'
                      : 'border border-slate-300/85 bg-white text-ink-secondary hover:bg-slate-50 hover:text-ink-primary'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <input
              ref={shortcutInputRef}
              type="text"
              readOnly={isRecordingShortcut}
              value={isRecordingShortcut ? 'Nhấn tổ hợp phím (VD: Ctrl+Alt+Space)...' : shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onKeyDown={(e) => {
                if (isRecordingShortcut) {
                  e.preventDefault()
                  if (e.key === 'Escape') {
                    setIsRecordingShortcut(false)
                    return
                  }
                  const recorded = formatRecordedAccelerator(e)
                  if (recorded) {
                    setIsRecordingShortcut(false)
                    setShortcutDraft(recorded)
                    void commitCustomShortcut(recorded)
                  }
                  return
                }

                if (e.key === 'Enter') {
                  e.preventDefault()
                  void commitCustomShortcut()
                }
              }}
              placeholder="VD: Alt+Shift+Q"
              className={`w-64 rounded-control border px-3 py-1.5 text-[12.5px] tabular-nums outline-none transition ${
                isRecordingShortcut
                  ? 'border-ocean-primary bg-ocean-tint/50 font-semibold text-ocean-primary ring-2 ring-ocean-tint'
                  : 'border-slate-300/85 bg-white text-ink-primary shadow-sm focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint'
              }`}
            />

            <button
              type="button"
              onClick={() => {
                const next = !isRecordingShortcut
                setIsRecordingShortcut(next)
                if (next) {
                  requestAnimationFrame(() => shortcutInputRef.current?.focus())
                }
              }}
              className={`rounded-control border px-3 py-1.5 text-[12px] font-medium transition ${
                isRecordingShortcut
                  ? 'border-ocean-primary bg-ocean-primary text-white'
                  : 'border-slate-300/85 bg-white text-ink-primary shadow-sm hover:bg-slate-50'
              }`}
            >
              {isRecordingShortcut ? 'Hủy ghi phím' : 'Bấm để gán phím'}
            </button>

            {shortcutDirty && !isRecordingShortcut ? (
              <button
                type="button"
                onClick={() => void commitCustomShortcut()}
                className="rounded-control bg-ocean-primary px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover"
              >
                Áp dụng
              </button>
            ) : null}
          </div>
        </div>

        {/* Timezone (OceanSelect) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">Múi giờ</div>
            <p className="text-[11.5px] text-ink-muted">
              Dùng để tính chính xác ngày &ldquo;hôm nay&rdquo;, &ldquo;mai&rdquo;, &ldquo;thứ 6 tuần sau&rdquo;
            </p>
          </div>
          <div className="w-52">
            <OceanSelect
              ariaLabel="Chọn múi giờ"
              value={settings.timezone}
              onValueChange={(nextTz) =>
                void patchSettings({ timezone: nextTz }, `Đã đặt múi giờ ${nextTz}`)
              }
              options={timezoneOptions}
            />
          </div>
        </div>

        {/* Time-of-Day Defaults */}
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-primary">
              <Clock className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.75} />
              Quy ước giờ mặc định theo buổi
            </div>
            <button
              type="button"
              onClick={() =>
                void patchSettings(
                  { timeConventions: timeDraft },
                  'Đã lưu quy ước giờ mặc định'
                )
              }
              className="rounded-control border border-ocean-primary/25 bg-ocean-tint px-3 py-1 text-[12px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
            >
              Lưu quy ước giờ
            </button>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {(
              [
                { key: 'morning', label: 'Sáng' },
                { key: 'noon', label: 'Trưa' },
                { key: 'afternoon', label: 'Chiều' },
                { key: 'endOfDay', label: 'Cuối ngày' },
                { key: 'evening', label: 'Tối' }
              ] as const
            ).map((item) => (
              <label key={item.key} className="space-y-1">
                <span className="block text-[11.5px] font-medium text-ink-secondary">
                  {item.label}
                </span>
                <input
                  type="time"
                  value={timeDraft[item.key]}
                  onChange={(e) =>
                    setTimeDraft((prev) => ({ ...prev, [item.key]: e.target.value }))
                  }
                  className="w-full rounded-control border border-slate-300/85 bg-white px-2 py-1 text-[12px] tabular-nums text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                />
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Group 3: SQLite Auto-Backup (7 days) & JSON Export (FR-08) */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <div className="flex items-center justify-between bg-slate-50/75 px-4 py-3">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
            <h2 className="text-[13.5px] font-semibold text-ink-primary">
              Sao lưu tự động &amp; Xuất dữ liệu
            </h2>
          </div>
          <span className="rounded-pill bg-ocean-tint px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-ocean-primary">
            GFS (7 ngày / 4 tuần / 3 tháng) • Hiện có {settings.backupCount} bản
          </span>
        </div>

        <div className="space-y-3 px-4 py-3.5">
          <div className="grid grid-cols-2 gap-3 text-[12.5px]">
            <div className="rounded-control border border-slate-200/90 bg-slate-50/90 px-3 py-2">
              <div className="text-[11px] text-ink-muted">Sao lưu gần nhất</div>
              <div className="mt-0.5 font-semibold tabular-nums text-ink-primary">
                {settings.lastBackupAt
                  ? new Date(settings.lastBackupAt).toLocaleString('vi-VN')
                  : 'Chưa có bản sao lưu'}
              </div>
            </div>
            <div className="rounded-control border border-slate-200/90 bg-slate-50/90 px-3 py-2">
              <div className="text-[11px] text-ink-muted">Thư mục sao lưu</div>
              <div
                title={settings.backupDir}
                className="mt-0.5 truncate font-medium text-ink-primary"
              >
                {settings.backupDir}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={runningBackup}
              onClick={() => void handleBackupNow()}
              className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-50"
            >
              {runningBackup ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              Sao lưu ngay
            </button>

            <button
              type="button"
              onClick={() => void window.taskmate?.openBackupFolder()}
              className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-primary shadow-sm transition hover:bg-slate-50"
            >
              <FolderOpen className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
              Mở thư mục sao lưu
            </button>

            <button
              type="button"
              onClick={() => void handlePickBackupFolder()}
              className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary shadow-sm transition hover:bg-slate-50 hover:text-ink-primary"
            >
              Đổi thư mục (OneDrive / Drive)...
            </button>

            <button
              type="button"
              disabled={exportingJson}
              onClick={() => void handleExportJson()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/25 bg-ocean-tint px-3.5 py-1.5 text-[12.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
            >
              {exportingJson ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              Xuất JSON
            </button>
          </div>
        </div>

        <V02BackupExtension onDataRestoredOrMerged={loadSettings} />
      </section>

      {/* V0.2 Sections: Personal Dictionary (FR-14), Reminders & Briefing (FR-12, FR-13), Google Calendar (FR-11) */}
      <V02FeatureSections settings={settings} patchSettings={patchSettings} />

      {/* Group 4: System & Inbox Automation */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">
              Tự khởi động cùng Windows
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Chạy nền nhẹ dưới System Tray (&lt; 200 MB RAM) để mở nhanh Quick-capture bất cứ lúc
              nào
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.autoLaunchOnLogin}
            onChange={(e) =>
              void patchSettings(
                { autoLaunchOnLogin: e.target.checked },
                e.target.checked
                  ? 'Đã bật tự khởi động cùng Windows'
                  : 'Đã tắt tự khởi động cùng Windows'
              )
            }
            className="h-4 w-4 accent-ocean-primary"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">
              Tự động xử lý hàng đợi Inbox khi có mạng trở lại
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Gửi lại các ghi chú trạng thái chờ (tối đa 1 yêu cầu mỗi 2 giây) ngay khi máy trực
              tuyến
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.autoProcessInbox}
            onChange={(e) =>
              void patchSettings(
                { autoProcessInbox: e.target.checked },
                e.target.checked ? 'Đã bật tự xử lý Inbox' : 'Đã tắt tự xử lý Inbox'
              )
            }
            className="h-4 w-4 accent-ocean-primary"
          />
        </label>
      </section>
    </div>
  )
}
