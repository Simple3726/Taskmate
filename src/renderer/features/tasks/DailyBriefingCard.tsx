import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  HardDrive,
  Loader2,
  RefreshCw,
  Sparkles
} from 'lucide-react'
import { toast } from 'sonner'
import type { AppSettingsDTO, DailyBriefingDTO } from '@shared/ipc-schemas'

interface DailyBriefingCardProps {
  showBriefing: boolean
}

export function DailyBriefingCard({ showBriefing }: DailyBriefingCardProps) {
  const [settings, setSettings] = useState<AppSettingsDTO | null>(null)
  const [briefing, setBriefing] = useState<DailyBriefingDTO | null>(null)
  const [loadingBriefing, setLoadingBriefing] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)

  const loadMeta = useCallback(async () => {
    if (!window.taskmate) return
    const loaded = await window.taskmate.getSettings()
    setSettings(loaded)
  }, [])

  const loadBriefing = useCallback(async (forceRefresh = false) => {
    if (!window.taskmate) return
    setLoadingBriefing(true)
    try {
      const data = await window.taskmate.getDailyBriefing(forceRefresh)
      setBriefing(data)
    } catch {
      // Silent fallback
    } finally {
      setLoadingBriefing(false)
    }
  }, [])

  useEffect(() => {
    void loadMeta()
    const unsub = window.taskmate?.onDataChanged(() => {
      void loadMeta()
    })
    return () => unsub?.()
  }, [loadMeta])

  useEffect(() => {
    if (showBriefing && settings?.dailyBriefingEnabled) {
      void loadBriefing(false)
    }
  }, [showBriefing, settings?.dailyBriefingEnabled, loadBriefing])

  const handleBackupNow = async () => {
    if (!window.taskmate) return
    setRunningBackup(true)
    try {
      const res = await window.taskmate.runBackupNow()
      await loadMeta()
      toast.success(`Đã sao lưu an toàn: ${res.fileName}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sao lưu thất bại')
    } finally {
      setRunningBackup(false)
    }
  }

  const showOverdueBackupBanner = Boolean(settings?.backupOverdueWarning)
  const shouldRenderBriefing = Boolean(showBriefing && settings?.dailyBriefingEnabled && briefing)

  if (!showOverdueBackupBanner && !shouldRenderBriefing) {
    return null
  }

  return (
    <div className="space-y-2">
      {/* FR-08b: Warning Banner when > 3 days without SQLite backup */}
      {showOverdueBackupBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-card border border-amber-300/90 bg-amber-50/95 px-4 py-2.5 text-[12.5px] text-amber-950 shadow-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-semantic-warning" strokeWidth={2} />
            <span>
              <strong>Cảnh báo sao lưu:</strong>{' '}
              {settings?.daysSinceBackup !== null && settings?.daysSinceBackup !== undefined
                ? `Đã ${settings.daysSinceBackup} ngày chưa có bản sao lưu mới.`
                : 'Chưa có bản sao lưu cơ sở dữ liệu nào trong 3 ngày qua.'}
            </span>
          </div>

          <button
            type="button"
            disabled={runningBackup}
            onClick={() => void handleBackupNow()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-amber-400/90 bg-white px-3 py-1 text-[11.5px] font-semibold text-amber-900 shadow-xs transition hover:bg-amber-100/70 disabled:opacity-50"
          >
            {runningBackup ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <HardDrive className="h-3 w-3" strokeWidth={1.75} />
            )}
            Sao lưu ngay
          </button>
        </div>
      ) : null}

      {/* FR-13: Morning Daily Briefing Card (<= 120 words) */}
      {shouldRenderBriefing && briefing ? (
        <div className="glass-panel rounded-card px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ocean-tint text-ocean-primary">
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} />
              </span>
              <span className="text-[13px] font-semibold text-ink-primary">
                Daily Briefing đầu ngày
              </span>
              <span
                className={`rounded-pill px-2 py-0.5 text-[10.5px] font-semibold ${
                  briefing.source === 'ai'
                    ? 'bg-ocean-tint text-ocean-primary'
                    : 'bg-slate-200/80 text-ink-secondary'
                }`}
              >
                {briefing.source === 'ai' ? 'Gemini AI' : 'Tóm tắt cục bộ'}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={loadingBriefing}
                title="Làm mới tóm tắt đầu ngày"
                onClick={() => void loadBriefing(true)}
                className="inline-flex items-center gap-1 rounded-pill border border-slate-300/80 bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary transition hover:border-ocean-primary/40 hover:text-ocean-primary disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loadingBriefing ? 'animate-spin text-ocean-primary' : ''}`}
                  strokeWidth={1.75}
                />
                Làm mới
              </button>

              <button
                type="button"
                aria-label={collapsed ? 'Mở rộng Daily Briefing' : 'Thu gọn Daily Briefing'}
                onClick={() => setCollapsed((c) => !c)}
                className="rounded-control p-1 text-ink-secondary hover:bg-slate-200/60 hover:text-ink-primary"
              >
                {collapsed ? (
                  <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
                ) : (
                  <ChevronUp className="h-4 w-4" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </div>

          {!collapsed ? (
            <div className="mt-2 whitespace-pre-line text-[12.5px] leading-relaxed text-ink-primary">
              {briefing.summaryText}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
