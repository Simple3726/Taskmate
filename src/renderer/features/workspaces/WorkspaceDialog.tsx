import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Archive, ArchiveRestore, ShieldAlert, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { WORKSPACE_COLOR_PALETTE, WORKSPACE_ICON_OPTIONS } from '@shared/constants'
import type { WorkspaceDTO } from '@shared/ipc-schemas'
import { WorkspaceIcon } from '@renderer/components/WorkspaceIcon'
import { OCEAN_SPRING } from '@renderer/lib/utils'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

interface WorkspaceDialogProps {
  open: boolean
  editingWorkspace: WorkspaceDTO | null
  onClose: () => void
}

export function WorkspaceDialog({ open, editingWorkspace, onClose }: WorkspaceDialogProps) {
  const createWorkspace = useTaskmateStore((s) => s.createWorkspace)
  const updateWorkspace = useTaskmateStore((s) => s.updateWorkspace)
  const deleteWorkspace = useTaskmateStore((s) => s.deleteWorkspace)

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(WORKSPACE_COLOR_PALETTE[0])
  const [icon, setIcon] = useState<string>('folder')
  const [context, setContext] = useState('')
  const [noAi, setNoAi] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (editingWorkspace) {
      setName(editingWorkspace.name)
      setColor(editingWorkspace.color)
      setIcon(editingWorkspace.icon)
      setContext(editingWorkspace.context)
      setNoAi(editingWorkspace.noAi)
    } else {
      setName('')
      setColor(WORKSPACE_COLOR_PALETTE[0])
      setIcon('folder')
      setContext('')
      setNoAi(false)
    }
  }, [editingWorkspace, open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      toast.error('Vui lòng nhập tên workspace')
      return
    }

    setSubmitting(true)
    try {
      if (editingWorkspace) {
        await updateWorkspace({
          id: editingWorkspace.id,
          name: editingWorkspace.isDefault ? undefined : name.trim(),
          color,
          icon,
          context: context.trim(),
          noAi
        })
        toast.success(`Đã cập nhật workspace "${editingWorkspace.name}"`)
      } else {
        const created = await createWorkspace({
          name: name.trim(),
          color,
          icon,
          context: context.trim(),
          noAi
        })
        if (created) {
          toast.success(`Đã tạo workspace "${created.name}"`)
        }
      }
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu workspace')
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggleArchive = async () => {
    if (!editingWorkspace || editingWorkspace.isDefault) return
    try {
      const nextArchived = !editingWorkspace.archived
      await updateWorkspace({
        id: editingWorkspace.id,
        archived: nextArchived
      })
      toast.success(
        nextArchived
          ? `Đã lưu trữ workspace "${editingWorkspace.name}"`
          : `Đã khôi phục workspace "${editingWorkspace.name}"`
      )
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đổi trạng thái lưu trữ')
    }
  }

  const handleDelete = async () => {
    if (!editingWorkspace || editingWorkspace.isDefault) return
    try {
      await deleteWorkspace(editingWorkspace.id)
      toast.success(
        `Đã xóa workspace "${editingWorkspace.name}" (các task đã chuyển về "Cá nhân")`
      )
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xóa workspace')
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-4 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={OCEAN_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="glass-spotlight w-full max-w-[460px] p-5 text-ink-primary"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight">
                  {editingWorkspace ? 'Chỉnh sửa Workspace' : 'Tạo Workspace mới'}
                </h2>
                <p className="text-[12px] text-ink-secondary">
                  Phân tách công việc theo dự án, môn học và ngữ cảnh cho AI
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng"
                className="flex h-7 w-7 items-center justify-center rounded-control text-ink-secondary hover:bg-slate-900/5 hover:text-ink-primary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                  Tên Workspace
                </label>
                <input
                  type="text"
                  value={name}
                  disabled={Boolean(editingWorkspace?.isDefault)}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Đồ án SWE, Thực tập, Freelance..."
                  className="w-full rounded-control border border-slate-200/90 bg-white/90 px-3 py-2 text-[13.5px] text-ink-primary outline-none transition focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint disabled:cursor-not-allowed disabled:opacity-65"
                />
                {editingWorkspace?.isDefault ? (
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Workspace mặc định &ldquo;Cá nhân&rdquo; không thể đổi tên hoặc xóa.
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-secondary">
                    Màu nhận diện
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WORKSPACE_COLOR_PALETTE.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Chọn màu ${swatch}`}
                        onClick={() => setColor(swatch)}
                        style={{ backgroundColor: swatch }}
                        className={`h-6 w-6 rounded-pill transition-transform ${
                          color === swatch
                            ? 'scale-110 ring-2 ring-ocean-primary ring-offset-2'
                            : 'opacity-85 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-secondary">
                    Biểu tượng
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WORKSPACE_ICON_OPTIONS.map((iconOpt) => (
                      <button
                        key={iconOpt}
                        type="button"
                        aria-label={`Chọn icon ${iconOpt}`}
                        onClick={() => setIcon(iconOpt)}
                        className={`flex h-7 w-7 items-center justify-center rounded-control border transition ${
                          icon === iconOpt
                            ? 'border-ocean-primary bg-ocean-tint text-ocean-primary'
                            : 'border-white/80 bg-white/75 text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        <WorkspaceIcon iconName={iconOpt} className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                  Ngữ cảnh dự án / môn học (hỗ trợ AI gán đúng workspace)
                </label>
                <textarea
                  rows={3}
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="Ví dụ: Môn Kỹ thuật phần mềm SE104, nhóm 4 người, thầy Hùng hướng dẫn, sprint demo..."
                  className="w-full resize-none rounded-control border border-slate-200/90 bg-white/90 px-3 py-2 text-[12.5px] leading-relaxed text-ink-primary outline-none transition focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                />
              </div>

              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-control border border-white/80 bg-white/75 p-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-primary">
                    <ShieldAlert className="h-3.5 w-3.5 text-semantic-warning" strokeWidth={1.75} />
                    Không gửi dữ liệu lên AI (Chế độ riêng tư)
                  </div>
                  <p className="text-[11.5px] leading-snug text-ink-secondary">
                    Khi chọn trước workspace này, ghi chú sẽ tạo task thủ công trực tiếp và không
                    gửi nội dung lên Gemini.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={noAi}
                  onChange={(e) => setNoAi(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-ocean-primary"
                />
              </label>

              <div className="flex items-center justify-between pt-2">
                {editingWorkspace && !editingWorkspace.isDefault ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleArchive()}
                      className="inline-flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary transition hover:bg-slate-900/5 hover:text-ink-primary"
                    >
                      {editingWorkspace.archived ? (
                        <>
                          <ArchiveRestore className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Bỏ lưu trữ
                        </>
                      ) : (
                        <>
                          <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Lưu trữ
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      className="inline-flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-[12px] font-medium text-semantic-danger transition hover:bg-semantic-danger/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Xóa
                    </button>
                  </div>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-control px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary transition hover:bg-slate-900/5 hover:text-ink-primary"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-60"
                  >
                    {editingWorkspace ? 'Lưu thay đổi' : 'Tạo Workspace'}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  )
}
