import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  CircleHelp,
  ExternalLink,
  FileText,
  KeyRound,
  ListChecks,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { formatVietnameseDeadline, getTodayFloatingDate, isFloatingDateOverdue } from '@shared/date-format'
import type {
  NaturalLanguageSearchResultDTO,
  TaskDTO,
  TaskPriority,
  WorkloadInsightsDTO,
  WorkspaceDTO
} from '@shared/ipc-schemas'
import { extractSafeUrls } from '@shared/url-linkify'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import { InboxView } from '@renderer/features/inbox/InboxView'
import { WeeklyReviewView } from '@renderer/features/review/WeeklyReviewView'
import { SettingsView } from '@renderer/features/settings/SettingsView'
import { DailyBriefingCard } from '@renderer/features/tasks/DailyBriefingCard'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

interface VirtualizedTaskListProps {
  searchInputRef: React.RefObject<HTMLInputElement>
  quickAddInputRef: React.RefObject<HTMLInputElement>
  onOpenGuide?: () => void
  onOpenActionExtractor?: () => void
}

const VIEW_TITLES: Record<string, string> = {
  today: 'Hôm nay',
  upcoming: 'Sắp tới (7 ngày)',
  overdue: 'Quá hạn',
  inbox: 'Inbox',
  all: 'Tất cả công việc',
  weekly_review: 'Tổng kết tuần',
  settings: 'Cài đặt'
}

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp'
}

export function VirtualizedTaskList({
  searchInputRef,
  quickAddInputRef,
  onOpenGuide,
  onOpenActionExtractor
}: VirtualizedTaskListProps) {
  const initialized = useTaskmateStore((s) => s.initialized)
  const hasGeminiApiKey = useTaskmateStore((s) => s.hasGeminiApiKey)
  const quickCaptureShortcut = useTaskmateStore((s) => s.quickCaptureShortcut)
  const activeView = useTaskmateStore((s) => s.activeView)
  const activeWorkspaceId = useTaskmateStore((s) => s.activeWorkspaceId)
  const workspaces = useTaskmateStore((s) => s.workspaces)
  const tasks = useTaskmateStore((s) => s.tasks)
  const inboxCaptures = useTaskmateStore((s) => s.inboxCaptures)
  const selectedTaskId = useTaskmateStore((s) => s.selectedTaskId)
  const filters = useTaskmateStore((s) => s.filters)
  const availableTags = useTaskmateStore((s) => s.availableTags)

  const setFilters = useTaskmateStore((s) => s.setFilters)
  const resetFilters = useTaskmateStore((s) => s.resetFilters)
  const selectTask = useTaskmateStore((s) => s.selectTask)
  const createTask = useTaskmateStore((s) => s.createTask)
  const toggleTaskDone = useTaskmateStore((s) => s.toggleTaskDone)
  const dismissTaskReview = useTaskmateStore((s) => s.dismissTaskReview)

  const [quickTitle, setQuickTitle] = useState('')
  const [nlMode, setNlMode] = useState(false)
  const [nlQueryInput, setNlQueryInput] = useState('')
  const [nlSearching, setNlSearching] = useState(false)
  const [nlResult, setNlResult] = useState<NaturalLanguageSearchResultDTO | null>(null)
  const [workloadInsights, setWorkloadInsights] = useState<WorkloadInsightsDTO | null>(null)
  const [dismissedApiKeyHint, setDismissedApiKeyHint] = useState(false)
  const scrollParentRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (activeView === 'today' || activeView === 'upcoming') {
      void window.taskmate
        ?.getWorkloadInsights()
        .then((res) => setWorkloadInsights(res))
        .catch(() => {})
    }
  }, [activeView, tasks.length])

  const displayedTasks = nlMode && nlResult ? nlResult.tasks : tasks

  const workspaceMap = useMemo(() => {
    const map = new Map<string, WorkspaceDTO>()
    for (const ws of workspaces) {
      map.set(ws.id, ws)
    }
    return map
  }, [workspaces])

  const activeWorkspace = activeWorkspaceId ? workspaceMap.get(activeWorkspaceId) : undefined
  const headerTitle =
    activeView === 'workspace'
      ? (activeWorkspace?.name ?? 'Workspace')
      : (VIEW_TITLES[activeView] ?? 'Công việc')

  const todayDate = getTodayFloatingDate()
  const todayFriendly = formatVietnameseDeadline(todayDate, null)

  const virtualizer = useVirtualizer({
    count: displayedTasks.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 82,
    overscan: 10
  })

  const hasActiveFilters = Boolean(
    filters.priority ||
      filters.status ||
      filters.tag ||
      filters.search.trim() ||
      filters.includeDone
  )

  const statusSelectValue = useMemo(() => {
    if (filters.status === 'todo') return 'todo'
    if (filters.status === 'doing') return 'doing'
    if (filters.status === 'done') return 'done'
    return filters.includeDone ? 'all' : 'active'
  }, [filters.status, filters.includeDone])

  const statusSelectOptions: OceanSelectOption[] = useMemo(
    () => [
      { value: 'active', label: 'Chưa xong' },
      { value: 'all', label: 'Mọi trạng thái' },
      { value: 'todo', label: 'Cần làm', dotColor: '#64748B' },
      { value: 'doing', label: 'Đang làm', dotColor: '#007AFF' },
      { value: 'done', label: 'Đã xong', dotColor: '#10B981' }
    ],
    []
  )

  const tagSelectOptions: OceanSelectOption[] = useMemo(
    () => [
      { value: '__all__', label: 'Tất cả tag' },
      ...availableTags.map((tg) => ({ value: tg, label: `#${tg}` }))
    ],
    [availableTags]
  )

  const handleStatusSelectChange = (val: string) => {
    switch (val) {
      case 'active':
        void setFilters({ status: undefined, includeDone: false })
        break
      case 'all':
        void setFilters({ status: undefined, includeDone: true })
        break
      case 'todo':
        void setFilters({ status: 'todo', includeDone: false })
        break
      case 'doing':
        void setFilters({ status: 'doing', includeDone: false })
        break
      case 'done':
        void setFilters({ status: 'done', includeDone: true })
        break
    }
  }

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanTitle = quickTitle.trim()
    if (!cleanTitle) return

    const defaultDueDate = activeView === 'today' ? todayDate : null
    const targetWsId =
      activeView === 'workspace' && activeWorkspaceId ? activeWorkspaceId : undefined

    try {
      await createTask({
        title: cleanTitle,
        workspaceId: targetWsId,
        dueDate: defaultDueDate
      })
      setQuickTitle('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo task')
    }
  }

  const handleRunNaturalLanguageSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!window.taskmate) return
    const q = nlQueryInput.trim()
    if (q.length < 2) return
    setNlSearching(true)
    try {
      const res = await window.taskmate.searchNaturalLanguage(q)
      setNlResult(res)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tìm kiếm ngôn ngữ tự nhiên')
    } finally {
      setNlSearching(false)
    }
  }

  const isTaskListView =
    activeView !== 'inbox' && activeView !== 'settings' && activeView !== 'weekly_review'

  return (
    <main className="flex min-w-0 flex-1 flex-col gap-2.5">
      {/* Sticky Structural Frosted Glass Header */}
      <div className="glass-panel flex flex-col gap-2.5 rounded-card px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[18px] font-semibold tracking-tight text-ink-primary">
                {headerTitle}
              </h1>
              {activeView !== 'settings' && activeView !== 'weekly_review' ? (
                <span className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[11.5px] font-semibold tabular-nums text-ocean-primary">
                  {activeView === 'inbox' ? inboxCaptures.length : displayedTasks.length}
                </span>
              ) : null}
            </div>
            {activeView === 'settings' ? (
              <p className="text-[12px] text-ink-secondary">
                Thiết lập trợ lý AI, đồng bộ lịch Google, thông báo nhắc việc, phím tắt và sao lưu dữ liệu
              </p>
            ) : activeView === 'workspace' && activeWorkspace?.context ? (
              <p className="truncate text-[12px] text-ink-secondary">{activeWorkspace.context}</p>
            ) : (
              <p className="text-[12px] text-ink-secondary tabular-nums">
                {todayFriendly?.replace(' (cả ngày)', '') ?? todayDate}
              </p>
            )}
          </div>

          {/* Instant Local SQLite Keyword Search (Ctrl+F) + FR-20 Natural Language Search */}
          {isTaskListView ? (
            <div className="flex items-center gap-1.5">
              <form
                onSubmit={(e) => {
                  if (nlMode) {
                    void handleRunNaturalLanguageSearch(e)
                  } else {
                    e.preventDefault()
                  }
                }}
                className="relative flex w-72 items-center"
              >
                {nlSearching ? (
                  <Loader2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 animate-spin text-ocean-primary" />
                ) : nlMode ? (
                  <Sparkles
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ocean-primary"
                    strokeWidth={1.85}
                  />
                ) : (
                  <Search
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-secondary"
                    strokeWidth={1.75}
                  />
                )}
                <input
                  ref={searchInputRef}
                  type="text"
                  value={nlMode ? nlQueryInput : filters.search}
                  onChange={(e) => {
                    if (nlMode) {
                      setNlQueryInput(e.target.value)
                    } else {
                      void setFilters({ search: e.target.value })
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      if (nlMode && (nlQueryInput || nlResult)) {
                        setNlQueryInput('')
                        setNlResult(null)
                      } else if (filters.search) {
                        void setFilters({ search: '' })
                      } else {
                        e.currentTarget.blur()
                      }
                    }
                  }}
                  placeholder={
                    nlMode
                      ? 'Hỏi tự nhiên rồi Enter (VD: tuần sau việc gấp)...'
                      : 'Tìm tiêu đề, mô tả, tag...'
                  }
                  className="w-full rounded-control border border-slate-300/85 bg-white/95 py-1.5 pl-8 pr-14 text-[12.5px] text-ink-primary shadow-sm outline-none transition placeholder:text-ink-muted hover:border-slate-400/80 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
                />
                {(nlMode ? nlQueryInput || nlResult : filters.search) ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={() => {
                      if (nlMode) {
                        setNlQueryInput('')
                        setNlResult(null)
                      } else {
                        void setFilters({ search: '' })
                      }
                    }}
                    className="absolute right-2 rounded p-0.5 text-ink-muted hover:text-ink-primary"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                ) : (
                  <kbd className="pointer-events-none absolute right-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink-secondary ring-1 ring-slate-200/80">
                    {nlMode ? 'Enter' : 'Ctrl+F'}
                  </kbd>
                )}
              </form>

              <button
                type="button"
                title="Chuyển giữa Tìm từ khóa tức thì và Tìm kiếm ngôn ngữ tự nhiên (FR-20)"
                onClick={() => {
                  const next = !nlMode
                  setNlMode(next)
                  setNlResult(null)
                  requestAnimationFrame(() => searchInputRef.current?.focus())
                }}
                className={`inline-flex items-center gap-1 rounded-control px-2.5 py-1.5 text-[11.5px] font-semibold transition ${
                  nlMode
                    ? 'bg-ocean-primary text-white shadow-sm'
                    : 'border border-slate-300/85 bg-white/95 text-ink-secondary hover:border-ocean-primary/40 hover:text-ocean-primary'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
                Hỏi AI
              </button>
            </div>
          ) : null}
        </div>

        {/* Pill Filter & Sort Bar */}
        {isTaskListView ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            {/* Priority Pills */}
            {(['high', 'medium', 'low'] as TaskPriority[]).map((prio) => {
              const active = filters.priority === prio
              return (
                <button
                  key={prio}
                  type="button"
                  onClick={() =>
                    void setFilters({ priority: active ? undefined : prio })
                  }
                  className={`rounded-pill px-2.5 py-1 font-medium transition ${
                    active
                      ? 'bg-ocean-primary text-white shadow-sm'
                      : 'border border-slate-300/85 bg-white/95 text-ink-secondary shadow-sm hover:border-slate-400/80 hover:bg-white hover:text-ink-primary'
                  }`}
                >
                  {PRIORITY_LABELS[prio]}
                </button>
              )
            })}

            {/* Unified Status Filter (OceanSelect) */}
            <OceanSelect
              variant="pill"
              ariaLabel="Lọc theo trạng thái"
              value={statusSelectValue}
              onValueChange={handleStatusSelectChange}
              options={statusSelectOptions}
            />

            {/* Unified Tag Filter (OceanSelect) */}
            {availableTags.length > 0 ? (
              <OceanSelect
                variant="pill"
                ariaLabel="Lọc theo tag"
                value={filters.tag ?? '__all__'}
                onValueChange={(val) =>
                  void setFilters({ tag: val === '__all__' ? undefined : val })
                }
                options={tagSelectOptions}
              />
            ) : null}

            {/* Sort Toggle */}
            <button
              type="button"
              onClick={() =>
                void setFilters({
                  sortBy: filters.sortBy === 'deadline' ? 'priority' : 'deadline'
                })
              }
              className="inline-flex items-center gap-1 rounded-pill border border-slate-300/85 bg-white/95 px-2.5 py-1 font-medium text-ink-secondary shadow-sm transition hover:border-slate-400/80 hover:bg-white hover:text-ink-primary"
            >
              <ArrowUpDown className="h-3 w-3 text-ocean-primary" strokeWidth={1.75} />
              {filters.sortBy === 'deadline' ? 'Xếp: Deadline' : 'Xếp: Ưu tiên'}
            </button>

            {/* Done Toggle (Synced 2-way with Status Filter) */}
            <button
              type="button"
              onClick={() => {
                if (filters.status === 'done') {
                  void setFilters({ status: undefined, includeDone: false })
                } else {
                  void setFilters({ status: undefined, includeDone: !filters.includeDone })
                }
              }}
              className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-1 font-medium transition ${
                filters.includeDone || filters.status === 'done'
                  ? 'border border-ocean-primary/30 bg-ocean-tint font-semibold text-ocean-primary'
                  : 'border border-slate-300/85 bg-white/95 text-ink-secondary shadow-sm hover:border-slate-400/80 hover:bg-white'
              }`}
            >
              <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
              Hiện đã xong
            </button>

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => void resetFilters()}
                className="inline-flex items-center gap-1 rounded-pill px-2 py-1 font-medium text-ink-secondary hover:text-ocean-primary"
              >
                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                Đặt lại
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Quick Inline Task Creation Bar (Ctrl+N) */}
        {isTaskListView ? (
          <form onSubmit={(e) => void handleQuickCreate(e)} className="relative flex items-center">
            <Plus
              className="pointer-events-none absolute left-3 h-4 w-4 text-ocean-primary"
              strokeWidth={1.75}
            />
            <input
              ref={quickAddInputRef}
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder={
                activeView === 'today'
                  ? 'Thêm việc cho Hôm nay (nhấn Enter để lưu)...'
                  : `Thêm việc vào "${headerTitle}" (nhấn Enter để lưu)...`
              }
              className="w-full rounded-control border border-slate-300/85 bg-white/95 py-2 pl-9 pr-16 text-[13px] text-ink-primary shadow-sm outline-none transition placeholder:text-ink-muted hover:border-slate-400/80 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
            />
            {quickTitle.trim() ? (
              <button
                type="submit"
                className="absolute right-1.5 rounded-lg bg-ocean-primary px-2.5 py-1 text-[11.5px] font-semibold text-white transition hover:bg-ocean-hover"
              >
                Lưu
              </button>
            ) : null}
          </form>
        ) : null}
      </div>

      {/* First-Time Helper Banner When Gemini API Key Is Not Yet Set */}
      {isTaskListView && initialized && !hasGeminiApiKey && !dismissedApiKeyHint ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-ocean-primary/25 bg-ocean-tint/60 px-4 py-2 text-[12px] text-ink-primary">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0 text-ocean-primary" strokeWidth={1.85} />
            <span>
              <strong>Chưa kết nối khóa Gemini AI miễn phí:</strong> Bạn vẫn có thể thêm việc thủ công,
              hoặc kết nối khóa AI trong 30 giây để gõ tiếng Việt tự nhiên &amp; thu âm giọng nói.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {onOpenGuide ? (
              <button
                type="button"
                onClick={onOpenGuide}
                className="rounded-control bg-ocean-primary px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-ocean-hover"
              >
                Thiết lập nhanh
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Ẩn thông báo gợi ý"
              onClick={() => setDismissedApiKeyHint(true)}
              className="rounded p-1 text-ink-muted hover:bg-white/60 hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* V0.2 Overdue Backup Banner (>3 days) & Today Daily Briefing (<=120 words) */}
      {isTaskListView ? <DailyBriefingCard showBriefing={activeView === 'today'} /> : null}

      {/* FR-19: Deadline Overload Warning Banner on Today / Upcoming */}
      {isTaskListView &&
      (activeView === 'today' || activeView === 'upcoming') &&
      workloadInsights &&
      workloadInsights.overloadedDays.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-amber-300/85 bg-amber-50/90 px-4 py-2 text-[12px] text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-semantic-warning" strokeWidth={2} />
            <span>
              <strong>Cảnh báo dồn deadline:</strong>{' '}
              {workloadInsights.overloadedDays
                .slice(0, 2)
                .map((d) => `${d.date} (${d.reason})`)
                .join(' • ')}
            </span>
          </div>
          <span className="text-[11px] font-medium text-amber-800">
            Mở &ldquo;Tổng kết tuần&rdquo; để cân đối lại lịch
          </span>
        </div>
      ) : null}

      {/* FR-20: Natural Language Search Active Chips & Matching Raw Captures */}
      {isTaskListView && nlMode && nlResult ? (
        <div className="glass-panel space-y-2 rounded-card px-4 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-ocean-primary">{nlResult.appliedSummary}</span>
              {nlResult.chips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[11px] font-medium text-ocean-primary"
                >
                  {chip}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setNlResult(null)
                setNlQueryInput('')
              }}
              className="text-[11.5px] font-semibold text-ink-secondary hover:text-ocean-primary"
            >
              Xóa kết quả
            </button>
          </div>

          {nlResult.captures.length > 0 ? (
            <div className="border-t border-slate-200/80 pt-1.5">
              <div className="mb-1 text-[11px] font-semibold text-ink-muted">
                Ghi chú gốc liên quan ({nlResult.captures.length}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {nlResult.captures.slice(0, 4).map((c) => (
                  <span
                    key={c.id}
                    className="max-w-xs truncate rounded-control border border-slate-200 bg-white/90 px-2 py-1 text-[11.5px] text-ink-secondary"
                    title={c.rawText}
                  >
                    &ldquo;{c.rawText}&rdquo;
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Main Content Area: Weekly Review, Settings View, Inbox View, OR Virtualized 60 FPS Task List */}
      {activeView === 'weekly_review' ? (
        <WeeklyReviewView />
      ) : activeView === 'settings' ? (
        <SettingsView />
      ) : activeView === 'inbox' ? (
        <InboxView />
      ) : displayedTasks.length === 0 ? (
        <div className="task-card-surface flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-pill bg-ocean-tint text-ocean-primary">
            <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-[15px] font-semibold text-ink-primary">
            {hasActiveFilters || (nlMode && nlResult)
              ? 'Không tìm thấy công việc phù hợp'
              : 'Danh sách đang trống — sẵn sàng cho ngày làm việc gọn gàng!'}
          </h2>
          <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-ink-secondary">
            {hasActiveFilters || (nlMode && nlResult)
              ? 'Thử đặt lại bộ lọc hoặc xóa từ khóa tìm kiếm để xem toàn bộ danh sách công việc.'
              : 'Bạn có thể gõ trực tiếp vào ô "Thêm việc..." phía trên (Ctrl+N), hoặc dùng trợ lý AI để tách nhiều việc cùng lúc bằng tiếng Việt tự nhiên:'}
          </p>

          {!hasActiveFilters && !(nlMode && nlResult) ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void window.taskmate?.openCaptureWindow()}
                className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3.5 py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover"
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.85} />
                Ghi nhanh bằng AI ({quickCaptureShortcut})
              </button>

              {onOpenActionExtractor ? (
                <button
                  type="button"
                  onClick={onOpenActionExtractor}
                  className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-2 text-[12.5px] font-medium text-ink-primary shadow-xs transition hover:border-ocean-primary/40 hover:text-ocean-primary"
                >
                  <FileText className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Dán biên bản / Email
                </button>
              ) : null}

              {onOpenGuide ? (
                <button
                  type="button"
                  onClick={onOpenGuide}
                  className="inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/30 bg-ocean-tint/70 px-3 py-2 text-[12.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
                >
                  <CircleHelp className="h-3.5 w-3.5" strokeWidth={1.85} />
                  Xem hướng dẫn 1 phút
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div ref={scrollParentRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative'
            }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const task = displayedTasks[virtualRow.index]
              if (!task) return null

              return (
                <div
                  key={task.id}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`
                  }}
                  className="pb-2"
                >
                  <TaskCardRow
                    task={task}
                    workspace={workspaceMap.get(task.workspaceId)}
                    isSelected={selectedTaskId === task.id}
                    todayDate={todayDate}
                    onSelect={() => selectTask(task.id)}
                    onToggleDone={() => void toggleTaskDone(task.id)}
                    onDismissReview={() => {
                      void dismissTaskReview(task.id)
                      toast.success('Đã xác nhận thông tin task')
                    }}
                  />
                </div>
              )
            })}
          </div>
        </div>
      )}
    </main>
  )
}

interface TaskCardRowProps {
  task: TaskDTO
  workspace?: WorkspaceDTO
  isSelected: boolean
  todayDate: string
  onSelect: () => void
  onToggleDone: () => void
  onDismissReview: () => void
}

function TaskCardRow({
  task,
  workspace,
  isSelected,
  todayDate,
  onSelect,
  onToggleDone,
  onDismissReview
}: TaskCardRowProps) {
  const isDone = task.status === 'done'
  const isOverdue = !isDone && isFloatingDateOverdue(task.dueDate, todayDate)
  const deadlineLabel = formatVietnameseDeadline(task.dueDate, task.dueTime)
  const completedSubtasks = task.subtasks.filter((st) => st.done).length
  const safeUrls = useMemo(() => extractSafeUrls(task.description), [task.description])

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
      className={`task-card-surface flex cursor-pointer items-start gap-3 px-4 py-3 outline-none ${
        isSelected ? 'border-ocean-primary/60 bg-white ring-2 ring-ocean-tint' : ''
      }`}
    >
      {/* Apple Reminders-style Circular Checkbox */}
      <button
        type="button"
        aria-label={isDone ? 'Đánh dấu chưa xong' : 'Đánh dấu hoàn thành'}
        data-checked={isDone}
        onClick={(e) => {
          e.stopPropagation()
          onToggleDone()
        }}
        className="ocean-checkbox mt-0.5"
      >
        {isDone ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p
            className={`text-[13.5px] font-medium leading-snug ${
              isDone ? 'text-ink-muted line-through' : 'text-ink-primary'
            }`}
          >
            {task.title}
          </p>

          {task.status === 'doing' ? (
            <span className="shrink-0 rounded-pill bg-ocean-tint px-2 py-0.5 text-[10.5px] font-semibold text-ocean-primary">
              Đang làm
            </span>
          ) : task.status === 'done' ? (
            <span className="shrink-0 rounded-pill bg-semantic-success/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
              Đã xong
            </span>
          ) : null}
        </div>

        {/* Needs Review Callout Pill with 1-Click "Ổn" Dismissal */}
        {task.needsReview ? (
          <div className="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-control border border-semantic-warning/30 bg-semantic-warning/10 px-2.5 py-1 text-[11.5px] text-amber-800">
            <span className="inline-flex items-center gap-1 font-medium">
              <AlertTriangle className="h-3 w-3 text-semantic-warning" strokeWidth={1.75} />
              {task.reviewReason || 'Cần xem lại thông tin'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onDismissReview()
              }}
              className="rounded-pill bg-white px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 shadow-sm transition hover:bg-amber-50"
            >
              Ổn
            </button>
          </div>
        ) : null}

        {/* Metadata Pills Row */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {deadlineLabel ? (
            <span
              className={`tabular-nums font-medium ${
                isOverdue ? 'text-semantic-danger' : 'text-ink-secondary'
              }`}
            >
              {deadlineLabel}
            </span>
          ) : null}

          {task.durationMinutes ? (
            <span className="tabular-nums text-ink-muted">• {task.durationMinutes}p</span>
          ) : null}

          {task.priority === 'high' ? (
            <span className="rounded-pill bg-semantic-danger/10 px-2 py-0.5 font-medium text-semantic-danger">
              Cao
            </span>
          ) : task.priority === 'low' ? (
            <span className="rounded-pill bg-slate-100 px-2 py-0.5 font-medium text-ink-secondary">
              Thấp
            </span>
          ) : null}

          {workspace ? (
            <span
              style={{
                backgroundColor: `${workspace.color}16`,
                color: workspace.color
              }}
              className="rounded-pill px-2 py-0.5 font-medium"
            >
              {workspace.name}
            </span>
          ) : null}

          {task.subtasks.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-pill bg-slate-100 px-2 py-0.5 font-medium tabular-nums text-ink-secondary">
              <ListChecks className="h-3 w-3" strokeWidth={1.75} />
              {completedSubtasks}/{task.subtasks.length}
            </span>
          ) : null}

          {task.tags.map((tg) => (
            <span
              key={tg}
              className="inline-flex items-center gap-0.5 rounded-pill bg-white/90 px-2 py-0.5 font-medium text-ink-secondary ring-1 ring-slate-200/70"
            >
              <Tag className="h-2.5 w-2.5 text-ocean-primary" strokeWidth={1.75} />
              {tg}
            </span>
          ))}

          {safeUrls.length > 0 ? (
            <button
              type="button"
              title={`Mở ${safeUrls[0]}`}
              onClick={(e) => {
                e.stopPropagation()
                const firstUrl = safeUrls[0]
                if (firstUrl) {
                  void window.taskmate?.openExternalUrl(firstUrl)
                }
              }}
              className="inline-flex items-center gap-1 rounded-pill bg-ocean-tint px-2 py-0.5 font-medium text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
            >
              <ExternalLink className="h-2.5 w-2.5" strokeWidth={1.75} />
              {safeUrls.length > 1 ? `${safeUrls.length} link` : 'Mở link'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
