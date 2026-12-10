import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Keyboard,
  Loader2,
  Pencil,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi
} from 'lucide-react'
import { toast } from 'sonner'
import type { AppSettingsDTO, CalendarStatusDTO, TestApiKeyResultDTO } from '@shared/ipc-schemas'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import { OceanSwitch } from '@renderer/components/OceanSwitch'
import {
  CalendarAndRemindersSection,
  PersonalDictionarySection,
  V02BackupExtension
} from '@renderer/features/settings/V02SettingsSections'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

type SettingsTabId = 'ai' | 'calendar_reminders' | 'shortcuts_time' | 'backup_data'

const COMMON_TIMEZONES: OceanSelectOption[] = [
  { value: 'Asia/Ho_Chi_Minh', label: 'Việt Nam (GMT+7 - Hồ Chí Minh / Hà Nội)' },
  { value: 'Asia/Bangkok', label: 'Thái Lan / Bangkok (GMT+7)' },
  { value: 'Asia/Singapore', label: 'Singapore (GMT+8)' },
  { value: 'Asia/Tokyo', label: 'Nhật Bản / Tokyo (GMT+9)' },
  { value: 'UTC', label: 'Giờ chuẩn quốc tế (UTC)' }
]

const FRIENDLY_MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite — Siêu nhanh & tiết kiệm (Khuyên dùng)',
  'gemini-3.5-flash': 'Gemini 3.5 Flash — Cân bằng tốc độ & độ hiểu sâu',
  'gemini-3.8-flash': 'Gemini 3.8 Flash — Chính xác cao cho ghi chú dài',
  'gemini-flash-latest': 'Gemini Flash Mới Nhất — Tự động cập nhật bản mới'
}

const SHORTCUT_PRESETS = [
  { value: 'Alt+Shift+Space', label: 'Alt+Shift+Space (Khuyên dùng)' },
  { value: 'Ctrl+Shift+Space', label: 'Ctrl+Shift+Space' },
  { value: 'Alt+Space', label: 'Alt+Space' }
]

function formatRecordedAccelerator(event: React.KeyboardEvent<HTMLInputElement>): string | null {
  const ignoredKeys = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS'])
  if (ignoredKeys.has(event.key)) return null

  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')

  if (parts.length === 0) return null

  let mainKey = event.key
  if (mainKey === ' ') mainKey = 'Space'
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase()

  parts.push(mainKey)
  return parts.join('+')
}

export function SettingsView() {
  const refreshSettingsMeta = useTaskmateStore((s) => s.refreshSettingsMeta)

  const [activeTab, setActiveTab] = useState<SettingsTabId>('ai')
  const [settings, setSettings] = useState<AppSettingsDTO | null>(null)
  const [calStatus, setCalStatus] = useState<CalendarStatusDTO | null>(null)

  const [isEditingApiKey, setIsEditingApiKey] = useState(false)
  const [showApiKeyPlain, setShowApiKeyPlain] = useState(false)
  const [showAdvancedAi, setShowAdvancedAi] = useState(false)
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
    const [loaded, cal] = await Promise.all([
      window.taskmate.getSettings(),
      window.taskmate.getCalendarStatus()
    ])
    setSettings(loaded)
    setCalStatus(cal)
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
        label: FRIENDLY_MODEL_LABELS[m] ?? m
      })),
    [settings?.availableModels]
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
      toast.error('Vui lòng dán khóa Gemini API vào ô trống')
      return
    }
    setSavingApiKey(true)
    try {
      const updated = await window.taskmate.saveGeminiApiKey(clean)
      setSettings(updated)
      setApiKeyInput('')
      setIsEditingApiKey(false)
      setShowApiKeyPlain(false)
      setTestResult(null)
      toast.success('Đã lưu khóa Gemini AI an toàn trên máy tính của bạn!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu khóa API')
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
    toast.success('Đã xóa khóa Gemini AI khỏi máy')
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
        toast.success(`Kết nối AI mượt mà (${res.latencyMs} ms)`)
      } else {
        toast.error(res.error || 'Chưa kết nối được với Gemini AI')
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
      `Đã đổi phím tắt mở nhanh sang: ${candidate}`
    )
  }

  const handleBackupNow = async () => {
    if (!window.taskmate) return
    setRunningBackup(true)
    try {
      const res = await window.taskmate.runBackupNow()
      await loadSettings()
      toast.success(`Đã tạo bản sao lưu mới: ${res.fileName}`)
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
      toast.success(`Đã chuyển nơi lưu dự phòng sang: ${picked}`)
    }
  }

  const handleExportJson = async () => {
    if (!window.taskmate) return
    setExportingJson(true)
    try {
      const res = await window.taskmate.exportJsonData()
      if (!res.canceled && res.filePath) {
        toast.success(`Đã xuất ${res.taskCount ?? 0} công việc ra file JSON`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Xuất dữ liệu thất bại')
    } finally {
      setExportingJson(false)
    }
  }

  if (!settings) {
    return (
      <div className="task-card-surface flex flex-1 items-center justify-center p-8 text-[13px] text-ink-secondary">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-ocean-primary" />
        Đang tải cài đặt...
      </div>
    )
  }

  const hasConfiguredApiKey = settings.apiKeySource !== 'none'
  const showApiKeyForm = !hasConfiguredApiKey || isEditingApiKey
  const shortcutDirty = shortcutDraft.trim() !== settings.quickCaptureShortcut
  const timeConventionsDirty =
    timeDraft.morning !== settings.timeConventions.morning ||
    timeDraft.noon !== settings.timeConventions.noon ||
    timeDraft.afternoon !== settings.timeConventions.afternoon ||
    timeDraft.endOfDay !== settings.timeConventions.endOfDay ||
    timeDraft.evening !== settings.timeConventions.evening

  const tabs: Array<{
    id: SettingsTabId
    label: string
    icon: typeof Sparkles
    badge?: string
    alert?: boolean
  }> = [
    {
      id: 'ai',
      label: 'Trợ lý AI & Từ điển',
      icon: Sparkles,
      alert: !hasConfiguredApiKey
    },
    {
      id: 'calendar_reminders',
      label: 'Lịch & Nhắc việc',
      icon: Bell,
      badge: calStatus?.connected ? 'Đã nối lịch' : undefined
    },
    {
      id: 'shortcuts_time',
      label: 'Phím tắt & Thói quen',
      icon: Keyboard
    },
    {
      id: 'backup_data',
      label: 'Sao lưu & Dữ liệu',
      icon: HardDrive,
      alert: settings.backupOverdueWarning
    }
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Quick Status Bar & 4 Clean Category Tabs */}
      <div className="settings-group-card space-y-2.5 p-2.5">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 rounded-control px-3 py-2 text-[12.5px] font-semibold transition ${
                  active
                    ? 'bg-ocean-primary text-white shadow-sm'
                    : 'bg-slate-50/90 text-ink-secondary hover:bg-slate-100 hover:text-ink-primary'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                <span className="truncate">{tab.label}</span>
                {tab.alert ? (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      active ? 'bg-amber-300' : 'bg-semantic-warning'
                    }`}
                  />
                ) : tab.badge && !active ? (
                  <span className="hidden rounded-pill bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 xl:inline">
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* Tab Content Area */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 pb-6">
        {activeTab === 'ai' ? (
          <>
            {/* Quick Setup Readiness Checklist for First-Time Users */}
            <section className="settings-group-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13.5px] font-semibold text-ink-primary">
                    Trạng thái sẵn sàng của Taskmate
                  </h2>
                  <p className="text-[12px] text-ink-secondary">
                    Chỉ cần hoàn tất bước 1 là bạn đã có thể gõ hoặc nói tiếng Việt tự nhiên để tạo
                    việc.
                  </p>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div
                  className={`flex items-center gap-2.5 rounded-control border px-3 py-2 text-[12px] ${
                    hasConfiguredApiKey
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-amber-300 bg-amber-50/80 text-amber-900'
                  }`}
                >
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      hasConfiguredApiKey ? 'text-emerald-600' : 'text-amber-500'
                    }`}
                    strokeWidth={2}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold">1. Khóa Gemini AI</div>
                    <div className="truncate text-[11px] opacity-85">
                      {hasConfiguredApiKey ? 'Đã kết nối sẵn sàng' : 'Chưa nhập khóa (cần thiết)'}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('shortcuts_time')}
                  className="flex items-center gap-2.5 rounded-control border border-slate-200/95 bg-slate-50/80 px-3 py-2 text-left text-[12px] transition hover:border-ocean-primary/40"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" strokeWidth={2} />
                  <div className="min-w-0">
                    <div className="font-semibold text-ink-primary">2. Phím tắt ghi nhanh</div>
                    <div className="truncate text-[11px] tabular-nums text-ink-secondary">
                      Đang dùng: {settings.quickCaptureShortcut}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('calendar_reminders')}
                  className="flex items-center gap-2.5 rounded-control border border-slate-200/95 bg-slate-50/80 px-3 py-2 text-left text-[12px] transition hover:border-ocean-primary/40"
                >
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      calStatus?.connected ? 'text-emerald-600' : 'text-slate-400'
                    }`}
                    strokeWidth={2}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-ink-primary">3. Lịch Google (Tùy chọn)</div>
                    <div className="truncate text-[11px] text-ink-secondary">
                      {calStatus?.connected ? 'Đã kết nối tài khoản' : 'Bấm để đăng nhập 1 chạm'}
                    </div>
                  </div>
                </button>
              </div>
            </section>

            {/* Step 1: Gemini API Key Card */}
            <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 px-4 py-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
                  <h2 className="text-[13.5px] font-semibold text-ink-primary">
                    Kết nối trí tuệ nhân tạo (Google Gemini)
                  </h2>
                </div>

                <span
                  className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                    hasConfiguredApiKey
                      ? 'bg-semantic-success/15 text-emerald-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" strokeWidth={1.75} />
                  {hasConfiguredApiKey ? 'Đã bảo mật trên máy' : 'Chưa có khóa AI'}
                </span>
              </div>

              <div className="space-y-3 px-4 py-3.5">
                {!showApiKeyForm ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-slate-200/95 bg-slate-50/85 px-3.5 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-semantic-success/15 text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold text-ink-primary">
                          Khóa Gemini AI đã sẵn sàng{' '}
                          <code className="ml-1 rounded bg-white px-1.5 py-0.5 text-[12px] font-medium text-ink-secondary ring-1 ring-slate-200">
                            {settings.apiKeyHint}
                          </code>
                        </div>
                        <div className="text-[11.5px] text-ink-secondary">
                          Khóa được mã hóa riêng trên máy tính Windows của bạn, không bao giờ lộ ra
                          ngoài.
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
                        Đổi khóa khác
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
                          onClick={() => void handleDeleteApiKey()}
                          className="inline-flex items-center gap-1 rounded-control px-2.5 py-1.5 text-[12px] font-medium text-semantic-danger transition hover:bg-semantic-danger/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Xóa
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Beginner-friendly 1-click guide to get a free Gemini API key */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-ocean-primary/25 bg-ocean-tint/45 px-3.5 py-2.5 text-[12px]">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-ink-primary">
                          Chưa có khóa Gemini? Lấy miễn phí chỉ mất 20 giây:
                        </div>
                        <div className="text-[11.5px] text-ink-secondary">
                          Bấm nút bên phải &rarr; đăng nhập Gmail &rarr; bấm{' '}
                          <strong>Create API key</strong> &rarr; copy mã dán vào ô dưới.
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          void window.taskmate?.openExternalUrl(
                            'https://aistudio.google.com/apikey'
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-control bg-white px-3 py-1.5 text-[12px] font-semibold text-ocean-primary shadow-sm ring-1 ring-ocean-primary/30 transition hover:bg-ocean-primary hover:text-white"
                      >
                        <span>Lấy khóa miễn phí (Google AI Studio)</span>
                        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[240px] flex-1">
                        <input
                          ref={apiKeyInputRef}
                          type={showApiKeyPlain ? 'text' : 'password'}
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
                              ? 'Dán khóa Gemini API mới vào đây...'
                              : 'Dán khóa Gemini API của bạn vào đây (VD: AIzaSy...)...'
                          }
                          className="w-full rounded-control border border-slate-300/90 bg-white py-1.5 pl-3 pr-9 text-[13px] text-ink-primary shadow-sm outline-none transition focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                        />
                        <button
                          type="button"
                          title={showApiKeyPlain ? 'Ẩn khóa' : 'Hiện khóa để kiểm tra'}
                          onClick={() => setShowApiKeyPlain((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                        >
                          {showApiKeyPlain ? (
                            <EyeOff className="h-4 w-4" strokeWidth={1.75} />
                          ) : (
                            <Eye className="h-4 w-4" strokeWidth={1.75} />
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={!apiKeyInput.trim() || savingApiKey}
                        onClick={() => void handleSaveApiKey()}
                        className="rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-45"
                      >
                        Lưu khóa AI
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
                        Thử kết nối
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
                        Kết nối thành công ({testResult.latencyMs} ms) — AI đã sẵn sàng phục vụ bạn!
                      </span>
                    ) : (
                      <span>Chưa kết nối được: {testResult.error}</span>
                    )}
                  </div>
                ) : null}

                {/* Collapsible Advanced AI Tuning */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedAi((v) => !v)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-secondary hover:text-ocean-primary"
                  >
                    {showAdvancedAi ? (
                      <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    Tùy chỉnh nâng cao (Chọn phiên bản AI &amp; độ kỹ tính khi gắn nhãn xem lại)
                  </button>

                  {showAdvancedAi ? (
                    <div className="mt-2.5 space-y-3 rounded-control border border-slate-200/90 bg-slate-50/75 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-primary">
                            <Cpu className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                            Phiên bản AI ưu tiên
                          </div>
                          <p className="text-[11.5px] text-ink-muted">
                            Nếu phiên bản đang chọn bị đông người dùng, app sẽ tự động đổi sang
                            phiên bản dự phòng để không bị gián đoạn.
                          </p>
                        </div>
                        <div className="w-full sm:w-80">
                          <OceanSelect
                            ariaLabel="Chọn phiên bản Gemini"
                            value={settings.geminiModel}
                            onValueChange={(nextModel) =>
                              void patchSettings(
                                { geminiModel: nextModel },
                                'Đã lưu phiên bản AI ưu tiên'
                              )
                            }
                            options={modelOptions}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3">
                        <div>
                          <div className="text-[12.5px] font-semibold text-ink-primary">
                            Độ kỹ tính khi nhắc &ldquo;Cần xem lại&rdquo;
                          </div>
                          <p className="text-[11.5px] text-ink-muted">
                            Kéo cao hơn nếu bạn muốn AI cẩn thận gắn nhãn vàng nhắc bạn kiểm tra lại
                            những câu ghi chú mơ hồ.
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
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            {/* Step 2: Personal Dictionary */}
            <PersonalDictionarySection />
          </>
        ) : null}

        {activeTab === 'calendar_reminders' ? (
          <CalendarAndRemindersSection settings={settings} patchSettings={patchSettings} />
        ) : null}

        {activeTab === 'shortcuts_time' ? (
          <>
            <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Keyboard className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
                  <h2 className="text-[13.5px] font-semibold text-ink-primary">
                    Phím tắt gọi khung Ghi nhanh từ mọi nơi
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => void window.taskmate?.openCaptureWindow()}
                  className="inline-flex items-center gap-1 rounded-pill border border-ocean-primary/30 bg-ocean-tint px-2.5 py-0.5 text-[11.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
                >
                  <Sparkles className="h-3 w-3" strokeWidth={1.85} />
                  Mở thử khung Ghi nhanh
                </button>
              </div>

              <div className="space-y-3 px-4 py-3.5">
                <p className="text-[12px] text-ink-secondary">
                  Dù bạn đang lướt web, học bài hay code ở phần mềm khác, chỉ cần bấm tổ hợp phím
                  này là khung ghi việc nhỏ sẽ hiện ngay giữa màn hình:
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  {SHORTCUT_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() =>
                        void patchSettings(
                          { quickCaptureShortcut: preset.value },
                          `Đã đổi phím tắt sang ${preset.value}`
                        )
                      }
                      className={`rounded-pill px-3 py-1 text-[12px] font-medium tabular-nums transition ${
                        settings.quickCaptureShortcut === preset.value
                          ? 'bg-ocean-primary text-white shadow-sm'
                          : 'border border-slate-300/85 bg-white text-ink-secondary hover:bg-slate-50 hover:text-ink-primary'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <input
                    ref={shortcutInputRef}
                    type="text"
                    readOnly={isRecordingShortcut}
                    value={
                      isRecordingShortcut
                        ? 'Hãy bấm tổ hợp phím bạn muốn trên bàn phím...'
                        : shortcutDraft
                    }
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
                    className={`w-72 rounded-control border px-3 py-1.5 text-[12.5px] tabular-nums outline-none transition ${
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
                    {isRecordingShortcut ? 'Hủy đổi phím' : 'Tự bấm phím khác...'}
                  </button>

                  {shortcutDirty && !isRecordingShortcut ? (
                    <button
                      type="button"
                      onClick={() => void commitCustomShortcut()}
                      className="rounded-control bg-ocean-primary px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover"
                    >
                      Lưu phím tắt
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Time-of-Day Defaults */}
              <div className="space-y-2.5 px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-primary">
                      <Clock className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                      Giờ mặc định khi bạn ghi &ldquo;sáng / trưa / chiều / tối / cuối ngày&rdquo;
                    </div>
                    <p className="text-[11.5px] text-ink-muted">
                      Ví dụ: nếu bạn ghi <em>&ldquo;chiều mai nộp bài&rdquo;</em> mà không nói mấy
                      giờ, app sẽ tự đặt hạn lúc <strong>{timeDraft.afternoon}</strong>.
                    </p>
                  </div>

                  {timeConventionsDirty ? (
                    <button
                      type="button"
                      onClick={() =>
                        void patchSettings(
                          { timeConventions: timeDraft },
                          'Đã lưu khung giờ quen thuộc của bạn'
                        )
                      }
                      className="rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover"
                    >
                      Lưu thay đổi giờ
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {(
                    [
                      { key: 'morning', label: 'Buổi sáng' },
                      { key: 'noon', label: 'Buổi trưa' },
                      { key: 'afternoon', label: 'Buổi chiều' },
                      { key: 'endOfDay', label: 'Cuối ngày' },
                      { key: 'evening', label: 'Buổi tối' }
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
                        className="w-full rounded-control border border-slate-300/85 bg-white px-2.5 py-1.5 text-[12.5px] tabular-nums text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Timezone */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div>
                  <div className="text-[13px] font-medium text-ink-primary">Múi giờ hiện tại</div>
                  <p className="text-[11.5px] text-ink-muted">
                    Giúp tính đúng ngày &ldquo;hôm nay&rdquo;, &ldquo;ngày mai&rdquo; và giờ nhắc
                    việc.
                  </p>
                </div>
                <div className="w-full sm:w-72">
                  <OceanSelect
                    ariaLabel="Chọn múi giờ"
                    value={settings.timezone}
                    onValueChange={(nextTz) =>
                      void patchSettings({ timezone: nextTz }, 'Đã cập nhật múi giờ')
                    }
                    options={COMMON_TIMEZONES}
                  />
                </div>
              </div>
            </section>

            {/* System & Background Behavior */}
            <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <div className="text-[13px] font-medium text-ink-primary">
                    Tự mở sẵn khi bật máy tính Windows
                  </div>
                  <p className="text-[11.5px] text-ink-muted">
                    Taskmate chạy ngầm rất nhẹ dưới góc phải thanh Taskbar để bạn luôn bấm được phím
                    tắt ghi nhanh và nhận nhắc việc đúng giờ.
                  </p>
                </div>
                <OceanSwitch
                  ariaLabel="Tự mở sẵn khi bật máy tính Windows"
                  checked={settings.autoLaunchOnLogin}
                  onCheckedChange={(checked) =>
                    void patchSettings(
                      { autoLaunchOnLogin: checked },
                      checked
                        ? 'Đã bật tự khởi động cùng Windows'
                        : 'Đã tắt tự khởi động cùng Windows'
                    )
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <div className="text-[13px] font-medium text-ink-primary">
                    Tự động phân tích các ghi chú lúc mất mạng khi có Internet lại
                  </div>
                  <p className="text-[11.5px] text-ink-muted">
                    Khi không có mạng, ghi chú được cất an toàn trong mục <strong>Inbox</strong> và
                    sẽ tự động được AI tách thành việc ngay khi có mạng lại.
                  </p>
                </div>
                <OceanSwitch
                  ariaLabel="Tự động xử lý Inbox khi có mạng"
                  checked={settings.autoProcessInbox}
                  onCheckedChange={(checked) =>
                    void patchSettings(
                      { autoProcessInbox: checked },
                      checked ? 'Đã bật tự xử lý Inbox' : 'Đã tắt tự xử lý Inbox'
                    )
                  }
                />
              </div>
            </section>
          </>
        ) : null}

        {activeTab === 'backup_data' ? (
          <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 px-4 py-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
                <h2 className="text-[13.5px] font-semibold text-ink-primary">
                  Sao lưu tự động &amp; An toàn dữ liệu
                </h2>
              </div>
              <span className="rounded-pill bg-ocean-tint px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-ocean-primary">
                Đang lưu {settings.backupCount} bản dự phòng
              </span>
            </div>

            <div className="space-y-3 px-4 py-3.5">
              <p className="text-[12px] text-ink-secondary">
                Toàn bộ công việc được lưu ngay trên máy tính của bạn (hoạt động cả khi không có
                Internet) và tự động tạo bản sao lưu mỗi ngày. Bạn có thể chọn thư mục OneDrive hoặc
                Google Drive trên máy để tự đồng bộ lên mây.
              </p>

              <div className="grid grid-cols-1 gap-3 text-[12.5px] sm:grid-cols-2">
                <div className="rounded-control border border-slate-200/90 bg-slate-50/90 px-3 py-2.5">
                  <div className="text-[11px] text-ink-muted">Lần sao lưu gần nhất</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-ink-primary">
                    {settings.lastBackupAt
                      ? new Date(settings.lastBackupAt).toLocaleString('vi-VN')
                      : 'Chưa có bản sao lưu nào'}
                  </div>
                </div>
                <div className="rounded-control border border-slate-200/90 bg-slate-50/90 px-3 py-2.5">
                  <div className="text-[11px] text-ink-muted">Nơi cất bản sao lưu trên máy</div>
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
                  Sao lưu ngay bây giờ
                </button>

                <button
                  type="button"
                  onClick={() => void window.taskmate?.openBackupFolder()}
                  className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-primary shadow-sm transition hover:bg-slate-50"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Mở thư mục
                </button>

                <button
                  type="button"
                  onClick={() => void handlePickBackupFolder()}
                  className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary shadow-sm transition hover:bg-slate-50 hover:text-ink-primary"
                >
                  Đổi nơi lưu (OneDrive / Drive)...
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
                  Xuất ra file JSON
                </button>
              </div>
            </div>

            <V02BackupExtension onDataRestoredOrMerged={loadSettings} />
          </section>
        ) : null}
      </div>
    </div>
  )
}
