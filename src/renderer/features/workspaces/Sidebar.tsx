import {
  Archive,
  BarChart3,
  CalendarDays,
  CircleHelp,
  Clock,
  FileText,
  Inbox,
  Layers,
  Pencil,
  Plus,
  Settings,
  ShieldOff,
  Sparkles,
  Sun
} from 'lucide-react'
import type { SmartViewType, WorkspaceDTO } from '@shared/ipc-schemas'
import { WorkspaceIcon } from '@renderer/components/WorkspaceIcon'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

interface SidebarProps {
  onCreateWorkspace: () => void
  onEditWorkspace: (workspace: WorkspaceDTO) => void
  onFocusQuickAdd: () => void
  onOpenActionExtractor: () => void
  onOpenGuide?: () => void
}

export function Sidebar({
  onCreateWorkspace,
  onEditWorkspace,
  onFocusQuickAdd,
  onOpenActionExtractor,
  onOpenGuide
}: SidebarProps) {
  const workspaces = useTaskmateStore((s) => s.workspaces)
  const showArchived = useTaskmateStore((s) => s.showArchivedWorkspaces)
  const setShowArchived = useTaskmateStore((s) => s.setShowArchivedWorkspaces)
  const activeView = useTaskmateStore((s) => s.activeView)
  const activeWorkspaceId = useTaskmateStore((s) => s.activeWorkspaceId)
  const viewCounts = useTaskmateStore((s) => s.viewCounts)
  const quickCaptureShortcut = useTaskmateStore((s) => s.quickCaptureShortcut)
  const setView = useTaskmateStore((s) => s.setView)

  const smartViews: {
    id: Exclude<SmartViewType, 'workspace' | 'settings'>
    label: string
    icon: typeof Sun
    count: number
    highlightDanger?: boolean
  }[] = [
    { id: 'today', label: 'Hôm nay', icon: Sun, count: viewCounts.today },
    { id: 'upcoming', label: 'Sắp tới (7 ngày)', icon: CalendarDays, count: viewCounts.upcoming },
    {
      id: 'overdue',
      label: 'Quá hạn',
      icon: Clock,
      count: viewCounts.overdue,
      highlightDanger: viewCounts.overdue > 0
    },
    { id: 'inbox', label: 'Inbox', icon: Inbox, count: viewCounts.inbox },
    { id: 'all', label: 'Tất cả', icon: Layers, count: viewCounts.all },
    { id: 'weekly_review', label: 'Tổng kết tuần', icon: BarChart3, count: -1 }
  ]

  return (
    <aside className="glass-panel flex w-[236px] shrink-0 flex-col justify-between rounded-card p-3">
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        {/* Quick Actions */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => void window.taskmate?.openCaptureWindow()}
            title={`Mở khung Ghi nhanh bằng AI (${quickCaptureShortcut})`}
            className="flex w-full items-center justify-between gap-1.5 rounded-control bg-ocean-primary px-2.5 py-2 text-left text-[12.5px] font-semibold text-white shadow-sm transition-colors hover:bg-ocean-hover"
          >
            <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
              <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              Ghi nhanh AI
            </span>
            <kbd className="max-w-[96px] truncate rounded bg-white/22 px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums">
              {quickCaptureShortcut}
            </kbd>
          </button>

          <button
            type="button"
            onClick={onFocusQuickAdd}
            className="flex w-full items-center justify-between rounded-control border border-slate-300/80 bg-white/95 px-2.5 py-1.5 text-left text-[12.5px] font-medium text-ink-primary shadow-sm transition hover:border-slate-400/80 hover:bg-white"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <Plus className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
              Thêm việc mới
            </span>
            <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink-secondary ring-1 ring-slate-200/80">
              Ctrl+N
            </kbd>
          </button>

          <button
            type="button"
            onClick={onOpenActionExtractor}
            className="flex w-full items-center justify-between rounded-control border border-slate-300/80 bg-white/95 px-2.5 py-1.5 text-left text-[12px] font-medium text-ink-primary shadow-sm transition hover:border-ocean-primary/40 hover:bg-white hover:text-ocean-primary"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <FileText className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
              Trích biên bản / Email
            </span>
          </button>
        </div>

        {/* Smart Views */}
        <nav className="space-y-0.5" aria-label="Chế độ xem thông minh">
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Chế độ xem
          </div>
          {smartViews.map((item) => {
            const Icon = item.icon
            const isActive = activeView === item.id

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void setView(item.id)}
                className={`flex w-full items-center justify-between rounded-control px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-ocean-tint text-ocean-primary'
                    : 'text-ink-secondary hover:bg-white/60 hover:text-ink-primary'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${
                      item.highlightDanger && !isActive ? 'text-semantic-danger' : ''
                    }`}
                    strokeWidth={1.75}
                  />
                  {item.label}
                </span>
                {item.count >= 0 ? (
                  <span
                    className={`rounded-pill px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      item.highlightDanger
                        ? 'bg-semantic-danger/15 text-semantic-danger'
                        : isActive
                          ? 'bg-ocean-primary/15 text-ocean-primary'
                          : 'bg-white/95 text-ink-secondary ring-1 ring-slate-200/85'
                    }`}
                  >
                    {item.count}
                  </span>
                ) : null}
              </button>
            )
          })}
        </nav>

        {/* Workspaces Section */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Nhóm việc
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title={showArchived ? 'Ẩn workspace lưu trữ' : 'Hiện workspace lưu trữ'}
                onClick={() => void setShowArchived(!showArchived)}
                className={`flex h-5 w-5 items-center justify-center rounded-md transition ${
                  showArchived
                    ? 'bg-ocean-tint text-ocean-primary'
                    : 'text-ink-muted hover:bg-white/60 hover:text-ink-primary'
                }`}
              >
                <Archive className="h-3 w-3" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                title="Thêm Workspace mới"
                onClick={onCreateWorkspace}
                className="flex h-5 w-5 items-center justify-center rounded-md text-ink-secondary transition hover:bg-white/60 hover:text-ocean-primary"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
            {workspaces.map((ws) => {
              const isSelected = activeView === 'workspace' && activeWorkspaceId === ws.id
              const count = viewCounts.byWorkspace[ws.id] ?? 0

              return (
                <div
                  key={ws.id}
                  className={`group flex items-center justify-between rounded-control px-2 py-1.5 text-[13px] font-medium transition-colors ${
                    isSelected
                      ? 'bg-ocean-tint text-ocean-primary'
                      : 'text-ink-secondary hover:bg-white/60 hover:text-ink-primary'
                  } ${ws.archived ? 'opacity-65' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => void setView('workspace', ws.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      style={{
                        backgroundColor: `${ws.color}1A`,
                        color: ws.color
                      }}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                    >
                      <WorkspaceIcon iconName={ws.icon} className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate">{ws.name}</span>
                    {ws.noAi ? (
                      <span
                        title="Chế độ riêng tư: Không gửi dữ liệu lên AI"
                        className="shrink-0 text-semantic-warning"
                      >
                        <ShieldOff className="h-3 w-3" strokeWidth={1.75} />
                      </span>
                    ) : null}
                  </button>

                  <div className="ml-1 flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Chỉnh sửa workspace ${ws.name}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onEditWorkspace(ws)
                      }}
                      className="hidden h-5 w-5 items-center justify-center rounded text-ink-muted hover:bg-slate-900/5 hover:text-ink-primary group-hover:flex"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                    <span className="rounded-pill bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary ring-1 ring-slate-200/85">
                      {count}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Footer Guide & Settings */}
      <div className="mt-2 space-y-0.5 border-t border-slate-200/70 pt-2">
        {onOpenGuide ? (
          <button
            type="button"
            onClick={onOpenGuide}
            className="flex w-full items-center justify-between rounded-control px-2.5 py-1.5 text-[12.5px] font-medium text-ink-secondary transition-colors hover:bg-white/60 hover:text-ocean-primary"
          >
            <span className="flex items-center gap-2.5">
              <CircleHelp className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
              Hướng dẫn sử dụng
            </span>
            <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink-muted ring-1 ring-slate-200/80">
              F1
            </kbd>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void setView('settings')}
          className={`flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-[13px] font-medium transition-colors ${
            activeView === 'settings'
              ? 'bg-ocean-tint text-ocean-primary'
              : 'text-ink-secondary hover:bg-white/60 hover:text-ink-primary'
          }`}
        >
          <Settings className="h-4 w-4" strokeWidth={1.75} />
          Cài đặt
        </button>
      </div>
    </aside>
  )
}
