import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Link2,
  ListChecks,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { formatVietnameseDeadline } from '@shared/date-format'
import { detectDictionaryReplacementCandidate } from '@shared/dictionary-diff'
import type {
  DuplicateCandidateDTO,
  TaskBreakdownSuggestionDTO,
  TaskDTO,
  TaskPriority,
  TaskStatus
} from '@shared/ipc-schemas'
import { extractSafeUrls } from '@shared/url-linkify'
import { LinkifiedText } from '@renderer/components/LinkifiedText'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import { OceanSwitch } from '@renderer/components/OceanSwitch'
import { OCEAN_SPRING } from '@renderer/lib/utils'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

const PRIORITY_SELECT_OPTIONS: OceanSelectOption[] = [
  { value: 'low', label: 'Thấp', dotColor: '#64748B' },
  { value: 'medium', label: 'Trung bình', dotColor: '#007AFF' },
  { value: 'high', label: 'Cao', dotColor: '#EF4444' }
]

const DURATION_SELECT_OPTIONS: OceanSelectOption[] = [
  { value: '__none__', label: 'Không đặt' },
  { value: '15', label: '15 phút' },
  { value: '30', label: '30 phút' },
  { value: '45', label: '45 phút' },
  { value: '60', label: '60 phút' },
  { value: '90', label: '90 phút' },
  { value: '120', label: '2 giờ' }
]

export function TaskDetailDrawer() {
  const tasks = useTaskmateStore((s) => s.tasks)
  const workspaces = useTaskmateStore((s) => s.workspaces)
  const selectedTaskId = useTaskmateStore((s) => s.selectedTaskId)
  const selectTask = useTaskmateStore((s) => s.selectTask)
  const updateTask = useTaskmateStore((s) => s.updateTask)
  const toggleTaskDone = useTaskmateStore((s) => s.toggleTaskDone)
  const dismissTaskReview = useTaskmateStore((s) => s.dismissTaskReview)
  const softDeleteTask = useTaskmateStore((s) => s.softDeleteTask)
  const restoreTask = useTaskmateStore((s) => s.restoreTask)

  const createSubtask = useTaskmateStore((s) => s.createSubtask)
  const updateSubtask = useTaskmateStore((s) => s.updateSubtask)
  const deleteSubtask = useTaskmateStore((s) => s.deleteSubtask)

  const task: TaskDTO | undefined = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId),
    [tasks, selectedTaskId]
  )

  const workspaceOptions: OceanSelectOption[] = useMemo(
    () =>
      workspaces.map((ws) => ({
        value: ws.id,
        label: ws.name,
        dotColor: ws.color
      })),
    [workspaces]
  )

  const [titleDraft, setTitleDraft] = useState('')
  const [descDraft, setDescDraft] = useState('')
  const [newTagInput, setNewTagInput] = useState('')
  const [newSubtaskInput, setNewSubtaskInput] = useState('')
  const [breakingDown, setBreakingDown] = useState(false)
  const [breakdownProposals, setBreakdownProposals] = useState<
    Array<TaskBreakdownSuggestionDTO & { selected: boolean }>
  >([])
  const [duplicateHits, setDuplicateHits] = useState<DuplicateCandidateDTO[]>([])

  useEffect(() => {
    if (task) {
      setTitleDraft(task.title)
      setDescDraft(task.description)
      setNewTagInput('')
      setNewSubtaskInput('')
      setBreakdownProposals([])
      void window.taskmate
        ?.checkTaskDuplicates({
          title: task.title,
          workspaceId: task.workspaceId,
          excludeTaskId: task.id
        })
        .then((hits) => setDuplicateHits(hits ?? []))
        .catch(() => setDuplicateHits([]))
    }
  }, [task?.id, task?.title, task?.description, task?.workspaceId])

  const activeWorkspaceObj = useMemo(
    () => workspaces.find((w) => w.id === task?.workspaceId),
    [workspaces, task?.workspaceId]
  )

  const handleBreakdownWithAi = async () => {
    if (!task || !window.taskmate || breakingDown) return
    setBreakingDown(true)
    try {
      const res = await window.taskmate.breakdownTaskWithAi(task.id)
      setBreakdownProposals(res.subtasks.map((s) => ({ ...s, selected: true })))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể chia nhỏ công việc bằng AI')
    } finally {
      setBreakingDown(false)
    }
  }

  const handleApplyBreakdown = async () => {
    if (!task) return
    const chosen = breakdownProposals.filter((p) => p.selected && p.title.trim().length > 0)
    if (chosen.length === 0) return
    for (const item of chosen) {
      await createSubtask(task.id, item.title.trim())
    }
    setBreakdownProposals([])
    toast.success(`Đã thêm ${chosen.length} việc con từ AI Breakdown`)
  }

  const detectedUrls = useMemo(() => (task ? extractSafeUrls(descDraft) : []), [task, descDraft])

  const commitTitle = async () => {
    if (!task) return
    const clean = titleDraft.trim()
    if (!clean) {
      setTitleDraft(task.title)
      return
    }
    if (clean !== task.title) {
      const previousTitle = task.title
      const targetWs = workspaces.find((w) => w.id === task.workspaceId)
      await updateTask({ id: task.id, title: clean })

      // FR-14: When user edits an AI/captured task title, suggest saving abbreviation expansion to Dictionary
      if (task.sourceCaptureId && !targetWs?.noAi) {
        const candidate = detectDictionaryReplacementCandidate(previousTitle, clean)
        if (candidate) {
          toast(`Lưu "${candidate.term}" = "${candidate.meaning}" vào Từ điển giọng văn?`, {
            duration: 9000,
            action: {
              label: 'Lưu Từ điển',
              onClick: () => {
                void window.taskmate
                  ?.upsertDictionaryEntry({
                    term: candidate.term,
                    meaning: candidate.meaning,
                    workspaceId: null
                  })
                  .then(() => {
                    toast.success(`Đã thêm "${candidate.term}" vào Từ điển giọng văn`)
                  })
              }
            }
          })
        }
      }
    }
  }

  const commitDescription = async () => {
    if (!task) return
    if (descDraft !== task.description) {
      await updateTask({ id: task.id, description: descDraft })
    }
  }

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!task) return
    const candidate = newTagInput.trim().replace(/^#/, '')
    if (!candidate) return
    if (
      !task.tags.some(
        (t) => t.toLocaleLowerCase('vi-VN') === candidate.toLocaleLowerCase('vi-VN')
      )
    ) {
      await updateTask({
        id: task.id,
        tags: [...task.tags, candidate]
      })
    }
    setNewTagInput('')
  }

  const handleRemoveTag = async (tagToRemove: string) => {
    if (!task) return
    await updateTask({
      id: task.id,
      tags: task.tags.filter((t) => t !== tagToRemove)
    })
  }

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!task) return
    const clean = newSubtaskInput.trim()
    if (!clean) return
    await createSubtask(task.id, clean)
    setNewSubtaskInput('')
  }

  const handleSoftDelete = async () => {
    if (!task) return
    const deletedId = task.id
    const deletedTitle = task.title
    await softDeleteTask(deletedId)
    toast(`Đã xóa "${deletedTitle}" (giữ 30 ngày)`, {
      duration: 10000,
      action: {
        label: 'Hoàn tác',
        onClick: () => {
          void restoreTask(deletedId)
        }
      }
    })
  }

  return (
    <AnimatePresence initial={false}>
      {task ? (
        <motion.aside
          key="detail-drawer"
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 24 }}
          transition={OCEAN_SPRING}
          className="glass-panel flex w-[360px] shrink-0 flex-col overflow-hidden rounded-card"
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between border-b border-slate-300/70 bg-white/55 px-4 py-3">
            <div className="flex items-center gap-1 rounded-pill border border-slate-300/80 bg-white/90 p-0.5 text-[11.5px] shadow-sm">
              {(
                [
                  { id: 'todo', label: 'Cần làm' },
                  { id: 'doing', label: 'Đang làm' },
                  { id: 'done', label: 'Đã xong' }
                ] as { id: TaskStatus; label: string }[]
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => void updateTask({ id: task.id, status: st.id })}
                  className={`rounded-pill px-2.5 py-1 font-medium transition ${
                    task.status === st.id
                      ? 'bg-ocean-primary text-white shadow-sm'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Xóa mềm (giữ 30 ngày)"
                onClick={() => void handleSoftDelete()}
                className="flex h-7 w-7 items-center justify-center rounded-control text-ink-secondary transition hover:bg-semantic-danger/10 hover:text-semantic-danger"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                title="Đóng ngăn chi tiết"
                onClick={() => selectTask(null)}
                className="flex h-7 w-7 items-center justify-center rounded-control text-ink-secondary transition hover:bg-slate-900/5 hover:text-ink-primary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* Needs Review Banner */}
            {task.needsReview ? (
              <div className="flex items-start justify-between gap-2 rounded-control border border-semantic-warning/40 bg-semantic-warning/10 p-3 text-[12px] text-amber-900">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle
                      className="h-3.5 w-3.5 text-semantic-warning"
                      strokeWidth={1.75}
                    />
                    Cần xem lại
                  </div>
                  <p className="text-[11.5px] leading-snug text-amber-800">
                    {task.reviewReason || 'AI có độ tự tin thấp ở mục này, vui lòng kiểm tra lại.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void dismissTaskReview(task.id)
                    toast.success('Đã bỏ cờ cần xem lại')
                  }}
                  className="shrink-0 rounded-pill border border-amber-300/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 shadow-sm transition hover:bg-amber-50"
                >
                  Ổn
                </button>
              </div>
            ) : null}

            {/* Title + Circular Checkbox */}
            <div className="flex items-start gap-2.5">
              <button
                type="button"
                aria-label="Đổi trạng thái hoàn thành"
                data-checked={task.status === 'done'}
                onClick={() => void toggleTaskDone(task.id)}
                className="ocean-checkbox mt-1.5"
              >
                {task.status === 'done' ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
              </button>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void commitTitle()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur()
                  }
                }}
                className="w-full rounded-control border border-transparent bg-transparent px-2 py-1 text-[15px] font-semibold text-ink-primary outline-none transition hover:border-slate-300/75 hover:bg-white/85 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
              />
            </div>

            {/* FR-19: Subtle Duplicate Task Notice */}
            {duplicateHits.length > 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-control border border-amber-300/80 bg-amber-50/90 px-2.5 py-1.5 text-[11.5px] text-amber-900">
                <span className="truncate">
                  Có thể trùng với: <strong>{duplicateHits[0]?.title}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const hitId = duplicateHits[0]?.taskId
                    if (hitId) selectTask(hitId)
                  }}
                  className="shrink-0 rounded-pill bg-white px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100"
                >
                  Xem task kia
                </button>
              </div>
            ) : null}

            {/* Description + Safe Auto-Linkify Preview */}
            <div className="space-y-1.5">
              <label className="block text-[11.5px] font-semibold text-ink-secondary">
                Mô tả &amp; Liên kết đính kèm
              </label>
              <textarea
                rows={3}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onBlur={() => void commitDescription()}
                placeholder="Ghi chú thêm chi tiết hoặc dán link GitHub, Figma, Google Docs..."
                className="w-full resize-y rounded-control border border-slate-300/85 bg-white/95 px-3 py-2 text-[12.5px] leading-relaxed text-ink-primary shadow-sm outline-none transition placeholder:text-ink-muted hover:border-slate-400/80 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
              />

              {detectedUrls.length > 0 ? (
                <div className="rounded-control border border-ocean-primary/25 bg-ocean-tint/70 p-2.5 text-[12px]">
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-ocean-primary">
                    <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Mở nhanh liên kết an toàn (http/https)
                  </div>
                  <div className="selectable-text whitespace-pre-wrap text-[12px] leading-relaxed text-ink-secondary">
                    <LinkifiedText text={descDraft} />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Workspace & Priority (Unified OceanSelect) */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold text-ink-secondary">
                  Workspace
                </label>
                <OceanSelect
                  ariaLabel="Chọn Workspace"
                  value={task.workspaceId}
                  onValueChange={(wsId) =>
                    void updateTask({ id: task.id, workspaceId: wsId })
                  }
                  options={workspaceOptions}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] font-semibold text-ink-secondary">
                  Độ ưu tiên
                </label>
                <OceanSelect
                  ariaLabel="Chọn độ ưu tiên"
                  value={task.priority}
                  onValueChange={(prio) =>
                    void updateTask({
                      id: task.id,
                      priority: prio as TaskPriority
                    })
                  }
                  options={PRIORITY_SELECT_OPTIONS}
                />
              </div>
            </div>

            {/* Separated Floating due_date & due_time + Duration */}
            <div className="space-y-2.5 rounded-control border border-slate-300/80 bg-white/90 p-3 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-secondary">
                  <Calendar className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Hạn hoàn thành
                </span>
                {task.dueDate ? (
                  <button
                    type="button"
                    onClick={() =>
                      void updateTask({ id: task.id, dueDate: null, dueTime: null })
                    }
                    className="text-[11px] font-medium text-ink-muted hover:text-semantic-danger"
                  >
                    Xóa hạn
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  aria-label="Ngày hết hạn"
                  value={task.dueDate ?? ''}
                  onChange={(e) => {
                    const nextDate = e.target.value || null
                    void updateTask({
                      id: task.id,
                      dueDate: nextDate,
                      dueTime: nextDate ? task.dueTime : null
                    })
                  }}
                  className="w-full rounded-control border border-slate-300/85 bg-white px-2.5 py-1.5 text-[12px] tabular-nums text-ink-primary outline-none transition hover:border-slate-400/80 focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                />

                <div className="flex items-center gap-1">
                  <input
                    type="time"
                    aria-label="Giờ cụ thể"
                    disabled={!task.dueDate}
                    value={task.dueTime ?? ''}
                    onChange={(e) =>
                      void updateTask({
                        id: task.id,
                        dueTime: e.target.value || null
                      })
                    }
                    className="w-full rounded-control border border-slate-300/85 bg-white px-2 py-1.5 text-[12px] tabular-nums text-ink-primary outline-none transition hover:border-slate-400/80 focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint disabled:opacity-50"
                  />
                  {task.dueTime ? (
                    <button
                      type="button"
                      title="Đặt về cả ngày"
                      onClick={() => void updateTask({ id: task.id, dueTime: null })}
                      className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10.5px] font-medium text-ink-secondary hover:bg-slate-100 hover:text-ink-primary"
                    >
                      Cả ngày
                    </button>
                  ) : null}
                </div>
              </div>

              {task.dueDate ? (
                <p className="text-[11.5px] font-medium tabular-nums text-ocean-primary">
                  {formatVietnameseDeadline(task.dueDate, task.dueTime)}
                </p>
              ) : null}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="flex shrink-0 items-center gap-1.5 text-[11.5px] text-ink-secondary">
                  <Clock className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                  Thời lượng
                </span>
                <div className="w-36">
                  <OceanSelect
                    ariaLabel="Thời lượng dự kiến"
                    value={task.durationMinutes ? String(task.durationMinutes) : '__none__'}
                    onValueChange={(val) =>
                      void updateTask({
                        id: task.id,
                        durationMinutes: val === '__none__' ? null : Number(val)
                      })
                    }
                    options={DURATION_SELECT_OPTIONS}
                  />
                </div>
              </div>

              {task.dueDate && task.dueTime ? (
                <div className="mt-1 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11.5px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-ink-primary">
                      Đồng bộ lên Google Calendar
                    </span>
                    {task.googleEventId ? (
                      <span className="rounded-pill bg-semantic-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Đã đồng bộ
                      </span>
                    ) : null}
                  </div>
                  <OceanSwitch
                    ariaLabel="Đồng bộ công việc lên Google Calendar"
                    checked={task.syncToCalendar}
                    onCheckedChange={(checked) =>
                      void updateTask({
                        id: task.id,
                        syncToCalendar: checked
                      })
                    }
                  />
                </div>
              ) : null}
            </div>

            {/* Tags */}
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-secondary">
                <Tag className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                Tags
              </label>

              <div className="flex flex-wrap gap-1.5">
                {task.tags.map((tg) => (
                  <span
                    key={tg}
                    className="inline-flex items-center gap-1 rounded-pill bg-white px-2.5 py-0.5 text-[11.5px] font-medium text-ink-primary ring-1 ring-slate-300/85"
                  >
                    #{tg}
                    <button
                      type="button"
                      aria-label={`Xóa tag ${tg}`}
                      onClick={() => void handleRemoveTag(tg)}
                      className="text-ink-muted hover:text-semantic-danger"
                    >
                      <X className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </span>
                ))}
              </div>

              <form onSubmit={(e) => void handleAddTag(e)} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  placeholder="Thêm tag rồi nhấn Enter..."
                  className="w-full rounded-control border border-slate-300/85 bg-white/95 px-2.5 py-1.5 text-[12px] text-ink-primary shadow-sm outline-none transition hover:border-slate-400/80 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
                />
              </form>
            </div>

            {/* 1-Level Subtasks Checklist + FR-16 AI Task Breakdown */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-secondary">
                  <ListChecks className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
                  Việc con (Subtasks)
                  {task.subtasks.length > 0 ? (
                    <span className="text-[11px] font-semibold tabular-nums text-ink-muted">
                      ({task.subtasks.filter((s) => s.done).length}/{task.subtasks.length})
                    </span>
                  ) : null}
                </span>

                {!activeWorkspaceObj?.noAi ? (
                  <button
                    type="button"
                    disabled={breakingDown}
                    onClick={() => void handleBreakdownWithAi()}
                    className="inline-flex items-center gap-1 rounded-pill border border-ocean-primary/30 bg-ocean-tint px-2.5 py-0.5 text-[11px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
                  >
                    {breakingDown ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" strokeWidth={1.85} />
                    )}
                    Chia nhỏ bằng AI
                  </button>
                ) : null}
              </div>

              {breakdownProposals.length > 0 ? (
                <div className="space-y-2 rounded-control border border-ocean-primary/30 bg-ocean-tint/40 p-2.5">
                  <div className="text-[11.5px] font-semibold text-ocean-primary">
                    Chọn các bước con muốn thêm:
                  </div>
                  <div className="space-y-1">
                    {breakdownProposals.map((prop, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-[12px]">
                        <button
                          type="button"
                          onClick={() =>
                            setBreakdownProposals((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, selected: !item.selected } : item
                              )
                            )
                          }
                          className="text-ocean-primary"
                        >
                          {prop.selected ? (
                            <CheckSquare className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : (
                            <Square className="h-3.5 w-3.5 text-slate-400" strokeWidth={1.75} />
                          )}
                        </button>
                        <input
                          type="text"
                          value={prop.title}
                          onChange={(e) =>
                            setBreakdownProposals((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, title: e.target.value } : item
                              )
                            )
                          }
                          className="min-w-0 flex-1 rounded bg-white/90 px-2 py-0.5 text-[12px] text-ink-primary outline-none ring-1 ring-slate-200 focus:ring-ocean-primary"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setBreakdownProposals([])}
                      className="rounded-control border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-secondary"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApplyBreakdown()}
                      className="rounded-control bg-ocean-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-ocean-hover"
                    >
                      Thêm {breakdownProposals.filter((p) => p.selected).length} việc con
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1">
                {task.subtasks.map((sub) => (
                  <div
                    key={sub.id}
                    className="group flex items-center gap-2 rounded-control border border-slate-200/90 bg-white/90 px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      data-checked={sub.done}
                      onClick={() => void updateSubtask({ id: sub.id, done: !sub.done })}
                      className="ocean-checkbox h-4 w-4"
                    >
                      {sub.done ? <Check className="h-2.5 w-2.5" strokeWidth={2.5} /> : null}
                    </button>
                    <input
                      type="text"
                      defaultValue={sub.title}
                      key={`${sub.id}-${sub.title}`}
                      onBlur={(e) => {
                        const clean = e.target.value.trim()
                        if (clean && clean !== sub.title) {
                          void updateSubtask({ id: sub.id, title: clean })
                        } else {
                          e.target.value = sub.title
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur()
                        }
                      }}
                      className={`min-w-0 flex-1 bg-transparent text-[12.5px] outline-none ${
                        sub.done ? 'text-ink-muted line-through' : 'text-ink-primary'
                      }`}
                    />
                    <button
                      type="button"
                      aria-label="Xóa việc con"
                      onClick={() => void deleteSubtask(sub.id)}
                      className="text-ink-muted opacity-0 transition hover:text-semantic-danger group-hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </div>

              <form onSubmit={(e) => void handleAddSubtask(e)} className="relative flex items-center">
                <Plus
                  className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ocean-primary"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={newSubtaskInput}
                  onChange={(e) => setNewSubtaskInput(e.target.value)}
                  placeholder="Thêm việc con (nhấn Enter)..."
                  className="w-full rounded-control border border-slate-300/85 bg-white/95 py-1.5 pl-8 pr-3 text-[12px] text-ink-primary shadow-sm outline-none transition hover:border-slate-400/80 focus:border-ocean-primary focus:bg-white focus:ring-2 focus:ring-ocean-tint"
                />
              </form>
            </div>
          </div>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  )
}
