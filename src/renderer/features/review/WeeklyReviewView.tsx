import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles
} from 'lucide-react'
import { toast } from 'sonner'
import { getTodayFloatingDate } from '@shared/date-format'
import type { WeeklyReviewDTO } from '@shared/ipc-schemas'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

export function WeeklyReviewView() {
  const selectTask = useTaskmateStore((s) => s.selectTask)
  const setView = useTaskmateStore((s) => s.setView)
  const refreshTasksAndMeta = useTaskmateStore((s) => s.refreshTasksAndMeta)

  const [review, setReview] = useState<WeeklyReviewDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [rescheduling, setRescheduling] = useState(false)

  const loadReview = useCallback(async (force = false) => {
    if (!window.taskmate) return
    setLoading(true)
    try {
      const data = await window.taskmate.getWeeklyReview(force)
      setReview(data)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tải Tổng kết tuần')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadReview(false)
  }, [loadReview])

  const handleRescheduleAllOverdueToday = async () => {
    if (!window.taskmate || !review || review.overdueTasks.length === 0) return
    setRescheduling(true)
    try {
      const today = getTodayFloatingDate()
      await window.taskmate.rescheduleTasksToDate(
        review.overdueTasks.map((t) => t.id),
        today
      )
      await refreshTasksAndMeta()
      await loadReview(true)
      toast.success(`Đã dời ${review.overdueTasks.length} việc quá hạn sang Hôm nay`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể dời hạn công việc')
    } finally {
      setRescheduling(false)
    }
  }

  if (loading && !review) {
    return (
      <div className="task-card-surface flex flex-1 items-center justify-center p-8 text-[13px] text-ink-secondary">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-ocean-primary" />
        Đang tổng hợp báo cáo tuần...
      </div>
    )
  }

  if (!review) return null

  const maxDayCount = Math.max(1, ...review.upcomingDistribution.map((d) => d.taskCount))

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 pb-6">
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="settings-group-card p-3.5">
          <div className="text-[11.5px] font-medium text-ink-muted">Hoàn thành 7 ngày qua</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-bold tabular-nums text-emerald-600">
              {review.stats.completedLast7Days}
            </span>
            <span className="text-[11.5px] tabular-nums text-ink-secondary">
              / {review.stats.createdLast7Days} việc tạo mới
            </span>
          </div>
        </div>

        <div className="settings-group-card p-3.5">
          <div className="text-[11.5px] font-medium text-ink-muted">Tỷ lệ hoàn thành</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-ocean-primary">
            {review.stats.completionRatePercent}%
          </div>
        </div>

        <div className="settings-group-card p-3.5">
          <div className="text-[11.5px] font-medium text-ink-muted">Đang quá hạn</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-semantic-danger">
            {review.stats.overdueCount}
          </div>
        </div>

        <div className="settings-group-card p-3.5">
          <div className="text-[11.5px] font-medium text-ink-muted">Kế hoạch 7 ngày tới</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-ink-primary">
            {review.stats.upcoming7DaysCount}
          </div>
        </div>
      </div>

      {/* AI Weekly Coach Summary */}
      <section className="settings-group-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/90 bg-slate-50/75 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-ocean-primary" strokeWidth={1.8} />
            <h2 className="text-[13.5px] font-semibold text-ink-primary">
              Tổng kết &amp; Gợi ý kế hoạch tuần mới
            </h2>
            <span className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[10.5px] font-semibold text-ocean-primary">
              {review.source === 'ai' ? 'Gemini Coach' : 'Tổng hợp cục bộ'}
            </span>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReview(true)}
            className="inline-flex items-center gap-1 rounded-pill border border-slate-300/85 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary hover:border-ocean-primary/40 hover:text-ocean-primary disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
            Phân tích lại
          </button>
        </div>

        <div className="whitespace-pre-line px-4 py-3.5 text-[13px] leading-relaxed text-ink-primary">
          {review.summaryText}
        </div>
      </section>

      {/* Upcoming 7-Day Workload Distribution (FR-18 + FR-19 Overload highlight) */}
      <section className="settings-group-card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200/90 bg-slate-50/75 px-4 py-3">
          <CalendarClock className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
          <h2 className="text-[13.5px] font-semibold text-ink-primary">
            Phân bổ khối lượng 7 ngày tới
          </h2>
        </div>

        <div className="space-y-2.5 px-4 py-3.5">
          {review.upcomingDistribution.map((day) => {
            const pct = Math.min(100, Math.round((day.taskCount / maxDayCount) * 100))
            return (
              <div key={day.date} className="flex items-center gap-3 text-[12px]">
                <div className="w-40 shrink-0 truncate font-medium tabular-nums text-ink-primary">
                  {day.label}
                </div>
                <div className="h-2.5 flex-1 overflow-hidden rounded-pill bg-slate-100">
                  <div
                    style={{ width: `${day.taskCount > 0 ? Math.max(8, pct) : 0}%` }}
                    className={`h-full rounded-pill transition-all ${
                      day.overloaded ? 'bg-semantic-warning' : 'bg-ocean-primary'
                    }`}
                  />
                </div>
                <div className="flex w-36 shrink-0 items-center justify-end gap-1.5 tabular-nums">
                  <span className="font-semibold text-ink-primary">{day.taskCount} việc</span>
                  {day.totalMinutes > 0 ? (
                    <span className="text-[11px] text-ink-muted">
                      ({(day.totalMinutes / 60).toFixed(1).replace(/\.0$/, '')}h)
                    </span>
                  ) : null}
                  {day.overloaded ? (
                    <span className="rounded-pill bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      Dồn việc
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Overdue Tasks with 1-Click Reschedule */}
      {review.overdueTasks.length > 0 ? (
        <section className="settings-group-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/90 bg-red-50/70 px-4 py-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-semantic-danger" strokeWidth={1.8} />
              <h2 className="text-[13.5px] font-semibold text-ink-primary">
                Việc quá hạn cần xử lý ({review.overdueTasks.length})
              </h2>
            </div>

            <button
              type="button"
              disabled={rescheduling}
              onClick={() => void handleRescheduleAllOverdueToday()}
              className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-ocean-hover disabled:opacity-50"
            >
              {rescheduling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Dời tất cả sang Hôm nay
            </button>
          </div>

          <div className="divide-y divide-slate-200/80">
            {review.overdueTasks.slice(0, 12).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  void setView('overdue').then(() => selectTask(t.id))
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[12.5px] transition hover:bg-slate-50"
              >
                <span className="truncate font-medium text-ink-primary">{t.title}</span>
                <span className="shrink-0 tabular-nums text-[11.5px] font-medium text-semantic-danger">
                  {t.dueDate}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="settings-group-card flex items-center gap-2.5 px-4 py-3 text-[12.5px] font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" strokeWidth={2} />
          Tuyệt vời! Bạn không còn công việc quá hạn nào trong tuần này.
        </div>
      )}

      {/* Stale tasks (>14 days no deadline) */}
      {review.staleTasks.length > 0 ? (
        <section className="settings-group-card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-slate-200/90 bg-slate-50/75 px-4 py-3">
            <Clock className="h-4 w-4 text-ink-secondary" strokeWidth={1.75} />
            <h2 className="text-[13.5px] font-semibold text-ink-primary">
              Việc tồn quá 14 ngày chưa đặt hạn ({review.staleTasks.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-200/80">
            {review.staleTasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  void setView('all').then(() => selectTask(t.id))
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-[12.5px] hover:bg-slate-50"
              >
                <span className="truncate text-ink-primary">{t.title}</span>
                <span className="shrink-0 text-[11px] text-ink-muted">Mở chi tiết &rarr;</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
