import { useMemo, useState } from 'react'
import {
  CheckSquare,
  FileText,
  Loader2,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type { ExtractedActionItemDTO } from '@shared/ipc-schemas'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

interface ActionExtractorDialogProps {
  open: boolean
  onClose: () => void
}

interface SelectableActionRow extends ExtractedActionItemDTO {
  selected: boolean
}

export function ActionExtractorDialog({ open, onClose }: ActionExtractorDialogProps) {
  const workspaces = useTaskmateStore((s) => s.workspaces)
  const refreshTasksAndMeta = useTaskmateStore((s) => s.refreshTasksAndMeta)

  const [documentText, setDocumentText] = useState('')
  const [targetWorkspace, setTargetWorkspace] = useState<string>('__auto__')
  const [extracting, setExtracting] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [captureId, setCaptureId] = useState<string | null>(null)
  const [summary, setSummary] = useState('')
  const [rows, setRows] = useState<SelectableActionRow[]>([])

  const workspaceOptions: OceanSelectOption[] = useMemo(
    () => [
      { value: '__auto__', label: 'Tự động phân loại Workspace' },
      ...workspaces
        .filter((ws) => !ws.noAi && !ws.archived)
        .map((ws) => ({
          value: ws.id,
          label: ws.name,
          dotColor: ws.color
        }))
    ],
    [workspaces]
  )

  if (!open) return null

  const handleExtract = async () => {
    if (!window.taskmate) return
    const clean = documentText.trim()
    if (clean.length < 5) {
      toast.error('Vui lòng dán nội dung biên bản họp hoặc email')
      return
    }

    setExtracting(true)
    try {
      const res = await window.taskmate.extractActionItems({
        documentText: clean,
        sourceLabel: 'Biên bản / Email',
        workspaceId: targetWorkspace === '__auto__' ? null : targetWorkspace
      })
      setCaptureId(res.captureId)
      setSummary(res.summary)
      setRows(res.items.map((item) => ({ ...item, selected: true })))
      if (res.items.length === 0) {
        toast.info('Không tìm thấy đầu việc hành động nào trong đoạn văn bản này')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể phân tích biên bản')
    } finally {
      setExtracting(false)
    }
  }

  const selectedRows = rows.filter((r) => r.selected)

  const handleCommit = async () => {
    if (!window.taskmate || !captureId || selectedRows.length === 0) return
    setCommitting(true)
    try {
      const created = await window.taskmate.commitExtractedActions({
        captureId,
        items: selectedRows.map(({ selected: _s, ...item }) => item)
      })
      await refreshTasksAndMeta()
      toast.success(`Đã lưu ${created.length} công việc từ biên bản/email`)
      setDocumentText('')
      setCaptureId(null)
      setSummary('')
      setRows([])
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu các công việc đã chọn')
    } finally {
      setCommitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm">
      <div className="glass-spotlight flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-[20px]">
        <div className="flex items-center justify-between border-b border-slate-200/90 bg-white/75 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ocean-tint text-ocean-primary">
              <FileText className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink-primary">
                Trích xuất Action Items từ Biên bản họp / Email
              </h2>
              <p className="text-[11.5px] text-ink-muted">
                Dán nội dung dài để AI lọc ra các việc cần làm và cho phép duyệt trước khi lưu
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-control p-1 text-ink-secondary hover:bg-slate-200/70 hover:text-ink-primary"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[12px] font-semibold text-ink-secondary">
                Nội dung biên bản họp / Email / Tin nhắn nhóm
              </label>
              <div className="w-56">
                <OceanSelect
                  ariaLabel="Chọn Workspace đích"
                  value={targetWorkspace}
                  onValueChange={setTargetWorkspace}
                  options={workspaceOptions}
                />
              </div>
            </div>

            <textarea
              rows={6}
              value={documentText}
              onChange={(e) => setDocumentText(e.target.value)}
              placeholder="Dán nội dung biên bản cuộc họp, email từ giảng viên/khách hàng hoặc đoạn chat team vào đây..."
              className="w-full resize-y rounded-control border border-slate-300/90 bg-white px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
            />

            <div className="flex items-center justify-between">
              <span className="text-[11px] tabular-nums text-ink-muted">
                {documentText.length.toLocaleString('vi-VN')} / 25.000 ký tự
              </span>
              <button
                type="button"
                disabled={extracting || documentText.trim().length < 5}
                onClick={() => void handleExtract()}
                className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-45"
              >
                {extracting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={1.85} />
                )}
                {extracting ? 'Đang trích xuất...' : 'Phân tích & Lọc việc cần làm'}
              </button>
            </div>
          </div>

          {rows.length > 0 ? (
            <div className="space-y-2 rounded-control border border-slate-200/95 bg-white/95 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[12.5px] font-semibold text-ink-primary">
                    Danh sách Action Items đề xuất ({selectedRows.length}/{rows.length})
                  </div>
                  {summary ? <p className="text-[11.5px] text-ink-secondary">{summary}</p> : null}
                </div>
              </div>

              <div className="divide-y divide-slate-200/80">
                {rows.map((row, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 py-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, selected: !item.selected } : item
                          )
                        )
                      }
                      className="mt-0.5 text-ocean-primary"
                    >
                      {row.selected ? (
                        <CheckSquare className="h-4 w-4" strokeWidth={2} />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" strokeWidth={1.75} />
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <input
                        type="text"
                        value={row.title}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, title: e.target.value } : item
                            )
                          )
                        }
                        className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-semibold text-ink-primary outline-none hover:border-slate-300 focus:border-ocean-primary focus:bg-white"
                      />
                      {row.description ? (
                        <p className="px-1 text-[11.5px] text-ink-secondary">{row.description}</p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] tabular-nums text-ink-muted">
                        <input
                          type="date"
                          value={row.dueDate ?? ''}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, dueDate: e.target.value || null } : item
                              )
                            )
                          }
                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-ink-primary"
                        />
                        {row.dueTime ? <span>• {row.dueTime}</span> : null}
                        <span
                          className={`rounded-pill px-2 py-0.5 font-medium ${
                            row.priority === 'high'
                              ? 'bg-semantic-danger/10 text-semantic-danger'
                              : 'bg-slate-100 text-ink-secondary'
                          }`}
                        >
                          {row.priority === 'high'
                            ? 'Cao'
                            : row.priority === 'low'
                              ? 'Thấp'
                              : 'Trung bình'}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200/90 bg-white/80 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-control border border-slate-300/85 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-ink-secondary hover:bg-slate-50"
          >
            Đóng
          </button>
          {rows.length > 0 ? (
            <button
              type="button"
              disabled={committing || selectedRows.length === 0}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm hover:bg-ocean-hover disabled:opacity-45"
            >
              {committing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Lưu {selectedRows.length} công việc đã chọn
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
