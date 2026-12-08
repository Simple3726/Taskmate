import { useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FilePlus2,
  HelpCircle,
  Inbox,
  Loader2,
  MessageSquareMore,
  RefreshCw,
  Trash2
} from 'lucide-react'
import { toast } from 'sonner'
import { AiParseOutputSchema, type AiParseOutput } from '@shared/ai-schemas'
import type { CaptureDTO, CaptureStatus, WorkspaceDTO } from '@shared/ipc-schemas'
import { AskBackPanel } from '@renderer/features/capture/AskBackPanel'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

const STATUS_BADGES: Record<
  CaptureStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  pending: {
    label: 'Chờ phân tích (Offline / Hàng đợi)',
    className: 'bg-ocean-tint text-ocean-primary',
    icon: Clock
  },
  needs_answer: {
    label: 'Cần trả lời câu hỏi',
    className: 'bg-semantic-warning/15 text-amber-800',
    icon: HelpCircle
  },
  failed: {
    label: 'AI gặp lỗi',
    className: 'bg-semantic-danger/10 text-semantic-danger',
    icon: AlertCircle
  },
  skipped: {
    label: 'Chưa rõ hành động',
    className: 'bg-slate-100 text-ink-secondary',
    icon: Inbox
  },
  parsed: {
    label: 'Đã xử lý',
    className: 'bg-semantic-success/15 text-semantic-success',
    icon: CheckCircle2
  }
}

function parseCaptureDraft(capture: CaptureDTO): AiParseOutput | null {
  if (!capture.draftPayload) return null
  try {
    return AiParseOutputSchema.parse(JSON.parse(capture.draftPayload))
  } catch {
    return null
  }
}

export function InboxView() {
  const inboxCaptures = useTaskmateStore((s) => s.inboxCaptures)
  const workspaces = useTaskmateStore((s) => s.workspaces)
  const refreshTasksAndMeta = useTaskmateStore((s) => s.refreshTasksAndMeta)

  const [expandedCaptureId, setExpandedCaptureId] = useState<string | null>(null)
  const [busyCaptureId, setBusyCaptureId] = useState<string | null>(null)
  const [isBatchRetrying, setIsBatchRetrying] = useState(false)

  const workspaceMap = useMemo(() => {
    const map = new Map<string, WorkspaceDTO>()
    for (const ws of workspaces) {
      map.set(ws.id, ws)
    }
    return map
  }, [workspaces])

  const retryableCount = useMemo(
    () => inboxCaptures.filter((c) => c.status === 'pending' || c.status === 'failed').length,
    [inboxCaptures]
  )

  const handleRetryOne = async (captureId: string) => {
    if (!window.taskmate) return
    setBusyCaptureId(captureId)
    try {
      const res = await window.taskmate.retryInboxCapture(captureId)
      await refreshTasksAndMeta()

      if (res.mode === 'ai_parsed' || res.mode === 'manual_created') {
        toast.success(`Đã phân tích và tạo ${res.createdTasks.length} công việc`)
      } else if (res.mode === 'needs_answer') {
        setExpandedCaptureId(captureId)
        toast.info('AI cần làm rõ thêm một vài thông tin')
      } else if (res.mode === 'skipped_inbox') {
        toast.info('Ghi chú chưa có hành động cụ thể — bạn có thể chuyển thành task thủ công')
      } else {
        toast.error(res.capture.error || 'Chưa thể kết nối Gemini, giữ lại trong Inbox')
      }
    } finally {
      setBusyCaptureId(null)
    }
  }

  const handleRetryAll = async () => {
    if (!window.taskmate || retryableCount === 0 || isBatchRetrying) return
    setIsBatchRetrying(true)
    try {
      const summary = await window.taskmate.retryAllInboxCaptures()
      await refreshTasksAndMeta()
      toast.success(
        `Đã xử lý ${summary.total} mục: ${summary.parsed} hoàn tất, ${summary.needsAnswer} cần trả lời, ${summary.stillPending + summary.failed} còn lại`
      )
    } finally {
      setIsBatchRetrying(false)
    }
  }

  const handleConvertManual = async (captureId: string) => {
    if (!window.taskmate) return
    setBusyCaptureId(captureId)
    try {
      await window.taskmate.convertInboxCaptureToManual(captureId)
      await refreshTasksAndMeta()
      toast.success('Đã chuyển thành công việc thủ công')
    } finally {
      setBusyCaptureId(null)
    }
  }

  const handleDelete = async (captureId: string) => {
    if (!window.taskmate) return
    setBusyCaptureId(captureId)
    try {
      await window.taskmate.deleteInboxCapture(captureId)
      if (expandedCaptureId === captureId) setExpandedCaptureId(null)
      await refreshTasksAndMeta()
      toast.success('Đã xóa ghi chú khỏi Inbox')
    } finally {
      setBusyCaptureId(null)
    }
  }

  if (inboxCaptures.length === 0) {
    return (
      <div className="task-card-surface flex flex-1 flex-col items-center justify-center p-8 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-pill bg-ocean-tint text-ocean-primary">
          <Inbox className="h-6 w-6" strokeWidth={1.75} />
        </div>
        <h2 className="text-[15px] font-semibold text-ink-primary">Hộp thư Inbox sạch sẽ</h2>
        <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-ink-secondary">
          Mọi ghi chú mất mạng, câu hỏi chưa kịp trả lời hoặc ghi chú rời rạc sẽ được giữ an toàn
          tại đây để không bao giờ mất dữ liệu.
        </p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {/* Inbox Batch Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px]">
        <span className="text-ink-secondary">
          Hàng đợi tự động xử lý các mục chờ khi có mạng (tối đa 1 yêu cầu / 2 giây).
        </span>
        {retryableCount > 0 ? (
          <button
            type="button"
            disabled={isBatchRetrying}
            onClick={() => void handleRetryAll()}
            className="inline-flex items-center gap-1.5 rounded-pill bg-ocean-primary px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-55"
          >
            {isBatchRetrying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            Phân tích lại tất cả ({retryableCount})
          </button>
        ) : null}
      </div>

      {/* Inbox Cards List */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
        {inboxCaptures.map((cap) => {
          const badge = STATUS_BADGES[cap.status]
          const BadgeIcon = badge.icon
          const hintedWs = cap.workspaceHintId ? workspaceMap.get(cap.workspaceHintId) : null
          const parsedDraft = cap.status === 'needs_answer' ? parseCaptureDraft(cap) : null
          const isExpanded = expandedCaptureId === cap.id && parsedDraft !== null
          const isBusy = busyCaptureId === cap.id

          return (
            <div key={cap.id} className="task-card-surface space-y-3 px-4 py-3.5">
              {/* Top Metadata Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 font-semibold ${badge.className}`}
                  >
                    <BadgeIcon className="h-3 w-3" strokeWidth={1.75} />
                    {badge.label}
                  </span>

                  {hintedWs ? (
                    <span
                      style={{
                        backgroundColor: `${hintedWs.color}16`,
                        color: hintedWs.color
                      }}
                      className="rounded-pill px-2 py-0.5 font-medium"
                    >
                      @{hintedWs.name}
                    </span>
                  ) : null}
                </div>

                <span className="tabular-nums text-ink-muted">
                  {new Date(cap.createdAt).toLocaleString('vi-VN', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
              </div>

              {/* Quoted Raw Capture Text */}
              <blockquote className="selectable-text rounded-control border-l-2 border-ocean-primary/50 bg-slate-50/80 px-3 py-2 text-[13.5px] font-medium leading-relaxed text-ink-primary whitespace-pre-wrap">
                {cap.rawText}
              </blockquote>

              {cap.error ? (
                <p className="text-[11.5px] text-semantic-danger">{cap.error}</p>
              ) : null}

              {/* Inline Ask-Back Panel when "Tiếp tục trả lời" is active */}
              {isExpanded && parsedDraft ? (
                <AskBackPanel
                  captureId={cap.id}
                  draft={parsedDraft}
                  workspaces={workspaces}
                  onCommitted={() => {
                    setExpandedCaptureId(null)
                    void refreshTasksAndMeta()
                  }}
                  onDefer={() => setExpandedCaptureId(null)}
                />
              ) : null}

              {/* Action Buttons Row (FR-07) */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {cap.status === 'needs_answer' && parsedDraft ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      setExpandedCaptureId(isExpanded ? null : cap.id)
                    }
                    className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-50"
                  >
                    <MessageSquareMore className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {isExpanded ? 'Thu gọn câu hỏi' : `Tiếp tục trả lời (${parsedDraft.questions.length})`}
                  </button>
                ) : null}

                {cap.status !== 'needs_answer' ? (
                  <button
                    type="button"
                    disabled={isBusy || isBatchRetrying}
                    onClick={() => void handleRetryOne(cap.id)}
                    className="inline-flex items-center gap-1.5 rounded-control bg-ocean-tint px-3 py-1.5 text-[12px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    Phân tích lại AI
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleConvertManual(cap.id)}
                  className="inline-flex items-center gap-1.5 rounded-control border border-slate-200/90 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-primary transition hover:border-ocean-primary/40 hover:bg-slate-50 disabled:opacity-50"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Chuyển thành task thủ công
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDelete(cap.id)}
                  className="ml-auto inline-flex items-center gap-1 rounded-control px-2.5 py-1.5 text-[12px] font-medium text-ink-muted transition hover:bg-semantic-danger/10 hover:text-semantic-danger disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Xóa
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
