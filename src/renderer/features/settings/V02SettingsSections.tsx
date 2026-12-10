import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileUp,
  HelpCircle,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  AppSettingsDTO,
  BackupSnapshotDTO,
  CalendarStatusDTO,
  DictionaryEntryItemDTO,
  ImportConflictStrategyDTO,
  PickImportJsonResultDTO,
  SettingsUpdatePayload
} from '@shared/ipc-schemas'
import { OceanSelect, type OceanSelectOption } from '@renderer/components/OceanSelect'
import { OceanSwitch } from '@renderer/components/OceanSwitch'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

const REMINDER_LEAD_OPTIONS: OceanSelectOption[] = [
  { value: '0', label: 'Đúng giờ đến hạn' },
  { value: '5', label: 'Trước 5 phút' },
  { value: '10', label: 'Trước 10 phút' },
  { value: '15', label: 'Trước 15 phút (Mặc định)' },
  { value: '30', label: 'Trước 30 phút' },
  { value: '60', label: 'Trước 1 giờ' }
]

const CONFLICT_STRATEGY_OPTIONS: OceanSelectOption[] = [
  { value: 'keep_newer', label: 'Giữ bản mới hơn (Khuyên dùng)' },
  { value: 'overwrite', label: 'Ghi đè bằng dữ liệu từ file nhập vào' },
  { value: 'keep_local', label: 'Giữ nguyên dữ liệu hiện có trên máy, chỉ thêm mục mới' }
]

interface V02BackupExtensionProps {
  onDataRestoredOrMerged: () => Promise<void>
}

export function V02BackupExtension({ onDataRestoredOrMerged }: V02BackupExtensionProps) {
  const [snapshots, setSnapshots] = useState<BackupSnapshotDTO[]>([])
  const [showSnapshotList, setShowSnapshotList] = useState(false)
  const [confirmRestorePath, setConfirmRestorePath] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)

  const [importPreview, setImportPreview] = useState<
    NonNullable<PickImportJsonResultDTO['preview']> | null
  >(null)
  const [importStrategy, setImportStrategy] = useState<ImportConflictStrategyDTO>('keep_newer')
  const [applyingImport, setApplyingImport] = useState(false)

  const loadSnapshots = useCallback(async () => {
    if (!window.taskmate) return
    const list = await window.taskmate.listBackupSnapshots()
    setSnapshots(list)
  }, [])

  useEffect(() => {
    void loadSnapshots()
    const unsub = window.taskmate?.onDataChanged(() => {
      void loadSnapshots()
    })
    return () => unsub?.()
  }, [loadSnapshots])

  const handlePickImportJson = async () => {
    if (!window.taskmate) return
    try {
      const res = await window.taskmate.pickImportJsonFile()
      if (!res.canceled && res.preview) {
        setImportPreview(res.preview)
        setImportStrategy('keep_newer')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'File JSON không hợp lệ')
    }
  }

  const handleApplyImport = async () => {
    if (!window.taskmate || !importPreview) return
    setApplyingImport(true)
    try {
      const res = await window.taskmate.applyImportJsonMerge(
        importPreview.filePath,
        importStrategy
      )
      setImportPreview(null)
      await onDataRestoredOrMerged()
      toast.success(
        `Đã nhập xong: +${res.importedTasks} việc mới, cập nhật ${res.updatedTasks} việc, +${res.importedDictionary} từ viết tắt`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Nhập file dự phòng thất bại')
    } finally {
      setApplyingImport(false)
    }
  }

  const handleConfirmRestore = async (filePath: string) => {
    if (!window.taskmate) return
    setRestoring(true)
    try {
      await window.taskmate.restoreBackupSnapshot(filePath)
      toast.success('Đang khôi phục dữ liệu và khởi động lại Taskmate...')
    } catch (err) {
      setRestoring(false)
      setConfirmRestorePath(null)
      toast.error(err instanceof Error ? err.message : 'Khôi phục thất bại')
    }
  }

  return (
    <div className="space-y-3 border-t border-slate-200/90 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-ink-primary">
            Nhập dữ liệu từ máy khác &amp; Khôi phục bản cũ
          </div>
          <p className="text-[11.5px] text-ink-muted">
            Bạn có thể gộp dữ liệu từ file <code>.json</code> hoặc quay về một thời điểm trước đó an
            toàn.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handlePickImportJson()}
            className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-semibold text-ink-primary shadow-sm transition hover:border-ocean-primary/50 hover:text-ocean-primary"
          >
            <FileUp className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
            Nhập từ file JSON...
          </button>

          {snapshots.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowSnapshotList((v) => !v)}
              className="inline-flex items-center gap-1 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-secondary shadow-sm transition hover:bg-slate-50 hover:text-ink-primary"
            >
              {showSnapshotList ? (
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              {showSnapshotList
                ? 'Ẩn danh sách bản sao lưu'
                : `Khôi phục bản cũ (${snapshots.length})`}
            </button>
          ) : null}
        </div>
      </div>

      {importPreview ? (
        <div className="space-y-2.5 rounded-control border border-ocean-primary/35 bg-ocean-tint/45 p-3 text-[12px]">
          <div>
            <div className="font-semibold text-ink-primary">Kiểm tra trước khi nhập dữ liệu</div>
            <div className="mt-0.5 text-[11.5px] tabular-nums text-ink-secondary">
              Tìm thấy {importPreview.totalWorkspaces} nhóm việc (Workspace),{' '}
              {importPreview.totalTasks} công việc và {importPreview.totalDictionaryEntries} từ viết
              tắt.
            </div>
            {importPreview.conflictingTasksCount > 0 ||
            importPreview.conflictingWorkspacesCount > 0 ? (
              <div className="mt-1 inline-flex items-center gap-1 font-medium text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 text-semantic-warning" strokeWidth={1.75} />
                Có {importPreview.conflictingTasksCount} công việc trùng với dữ liệu đang có trên
                máy — hãy chọn cách xử lý bên dưới:
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="min-w-[260px] flex-1">
              <OceanSelect
                ariaLabel="Cách xử lý khi trùng công việc"
                value={importStrategy}
                onValueChange={(v) => setImportStrategy(v as ImportConflictStrategyDTO)}
                options={CONFLICT_STRATEGY_OPTIONS}
              />
            </div>

            <button
              type="button"
              disabled={applyingImport}
              onClick={() => void handleApplyImport()}
              className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-50"
            >
              {applyingImport ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Xác nhận nhập
            </button>

            <button
              type="button"
              onClick={() => setImportPreview(null)}
              className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-slate-50"
            >
              Hủy
            </button>
          </div>
        </div>
      ) : null}

      {showSnapshotList && snapshots.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[11.5px] text-ink-muted">
            Trước khi quay về bản cũ, Taskmate luôn tự chụp lại một bản dự phòng hiện tại để bạn
            không bao giờ lo mất dữ liệu mới.
          </p>
          <div className="max-h-52 divide-y divide-slate-200/80 overflow-y-auto rounded-control border border-slate-200/90 bg-white/90">
            {snapshots.slice(0, 14).map((snap) => {
              const isConfirming = confirmRestorePath === snap.filePath
              const kb = Math.max(1, Math.round(snap.sizeBytes / 1024))
              return (
                <div
                  key={snap.filePath}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold tabular-nums text-ink-primary">
                        {new Date(snap.createdAt).toLocaleString('vi-VN')}
                      </span>
                      <span
                        className={`rounded-pill px-2 py-0.5 text-[10px] font-semibold ${
                          snap.kind === 'pre-restore'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-ink-secondary'
                        }`}
                      >
                        {snap.kind === 'pre-restore'
                          ? 'Bản lưu trước khi khôi phục'
                          : 'Sao lưu tự động'}
                      </span>
                    </div>
                    <div className="truncate text-[11px] tabular-nums text-ink-muted">
                      {snap.fileName} • {kb} KB
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={() => void handleConfirmRestore(snap.filePath)}
                        className="inline-flex items-center gap-1 rounded-control bg-semantic-danger px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
                      >
                        {restoring ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        Khôi phục &amp; Khởi động lại
                      </button>
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={() => setConfirmRestorePath(null)}
                        className="rounded-control border border-slate-300 bg-white px-2 py-1 text-[11.5px] text-ink-secondary"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRestorePath(snap.filePath)}
                      className="inline-flex items-center gap-1 rounded-control border border-slate-300/85 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-primary shadow-xs transition hover:border-ocean-primary/50 hover:text-ocean-primary"
                    >
                      <RotateCcw className="h-3 w-3 text-ocean-primary" strokeWidth={1.75} />
                      Quay về bản này
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function PersonalDictionarySection() {
  const workspaces = useTaskmateStore((s) => s.workspaces)

  const [entries, setEntries] = useState<DictionaryEntryItemDTO[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [termInput, setTermInput] = useState('')
  const [meaningInput, setMeaningInput] = useState('')
  const [scopeValue, setScopeValue] = useState<string>('__global__')

  const loadDictionary = useCallback(async () => {
    if (!window.taskmate) return
    const list = await window.taskmate.listDictionaryEntries()
    setEntries(list)
  }, [])

  useEffect(() => {
    void loadDictionary()
    const unsub = window.taskmate?.onDataChanged(() => {
      void loadDictionary()
    })
    return () => unsub?.()
  }, [loadDictionary])

  const dictionaryScopeOptions: OceanSelectOption[] = useMemo(
    () => [
      { value: '__global__', label: 'Dùng cho mọi nhóm việc' },
      ...workspaces
        .filter((ws) => !ws.noAi && !ws.archived)
        .map((ws) => ({
          value: ws.id,
          label: `Chỉ nhóm: ${ws.name}`,
          dotColor: ws.color
        }))
    ],
    [workspaces]
  )

  const workspaceNameMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const ws of workspaces) {
      map.set(ws.id, ws.name)
    }
    return map
  }, [workspaces])

  const handleSaveDictionary = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!window.taskmate) return
    const cleanTerm = termInput.trim()
    const cleanMeaning = meaningInput.trim()
    if (!cleanTerm || !cleanMeaning) {
      toast.error('Vui lòng nhập cả từ viết tắt và nghĩa đầy đủ')
      return
    }
    try {
      await window.taskmate.upsertDictionaryEntry({
        id: editingId ?? undefined,
        term: cleanTerm,
        meaning: cleanMeaning,
        workspaceId: scopeValue === '__global__' ? null : scopeValue
      })
      setEditingId(null)
      setTermInput('')
      setMeaningInput('')
      await loadDictionary()
      toast.success(
        editingId ? 'Đã cập nhật từ viết tắt' : `Đã dạy AI ghi nhớ "${cleanTerm}"`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu từ viết tắt')
    }
  }

  const handleDeleteDictionary = async (id: string) => {
    if (!window.taskmate) return
    await window.taskmate.deleteDictionaryEntry(id)
    if (editingId === id) {
      setEditingId(null)
      setTermInput('')
      setMeaningInput('')
    }
    await loadDictionary()
    toast.success('Đã xóa khỏi từ điển')
  }

  return (
    <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
      <div className="flex items-center justify-between bg-slate-50/75 px-4 py-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
          <h2 className="text-[13.5px] font-semibold text-ink-primary">
            Từ điển tên riêng &amp; viết tắt của bạn
          </h2>
        </div>
        <span className="rounded-pill bg-ocean-tint px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-ocean-primary">
          {entries.length} từ đã nhớ
        </span>
      </div>

      <div className="space-y-3 px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-ink-secondary">
            Dạy AI hiểu các từ viết tắt quen thuộc của bạn (ví dụ gõ <strong>anh M</strong> thì AI
            tự điền <strong>anh Minh - khách hàng ABC</strong>).
          </p>
          {entries.length === 0 && !termInput ? (
            <button
              type="button"
              onClick={() => {
                setTermInput('anh M')
                setMeaningInput('anh Minh (khách hàng)')
              }}
              className="rounded-pill border border-ocean-primary/25 bg-ocean-tint/70 px-2.5 py-0.5 text-[11px] font-semibold text-ocean-primary hover:bg-ocean-primary hover:text-white"
            >
              + Điền thử ví dụ mẫu
            </button>
          ) : null}
        </div>

        <form
          onSubmit={(e) => void handleSaveDictionary(e)}
          className="grid grid-cols-1 gap-2 sm:grid-cols-12"
        >
          <input
            type="text"
            value={termInput}
            onChange={(e) => setTermInput(e.target.value)}
            placeholder="Cách bạn hay gõ (VD: anh M)"
            className="rounded-control border border-slate-300/85 bg-white px-2.5 py-1.5 text-[12.5px] text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint sm:col-span-3"
          />
          <input
            type="text"
            value={meaningInput}
            onChange={(e) => setMeaningInput(e.target.value)}
            placeholder="Tên / nghĩa đầy đủ (VD: anh Minh, phòng Kinh doanh)"
            className="rounded-control border border-slate-300/85 bg-white px-2.5 py-1.5 text-[12.5px] text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint sm:col-span-5"
          />
          <div className="flex items-center gap-1.5 sm:col-span-4">
            <div className="min-w-0 flex-1">
              <OceanSelect
                ariaLabel="Phạm vi áp dụng từ điển"
                value={scopeValue}
                onValueChange={setScopeValue}
                options={dictionaryScopeOptions}
              />
            </div>
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded-control bg-ocean-primary px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              {editingId ? 'Lưu' : 'Thêm'}
            </button>
            {editingId ? (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null)
                  setTermInput('')
                  setMeaningInput('')
                }}
                className="rounded-control border border-slate-300 bg-white px-2 py-1.5 text-[12px] text-ink-secondary"
              >
                Hủy
              </button>
            ) : null}
          </div>
        </form>

        {entries.length > 0 ? (
          <div className="max-h-48 divide-y divide-slate-200/80 overflow-y-auto rounded-control border border-slate-200/90 bg-white/95">
            {entries.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-ink-primary">{item.term}</span>
                  <span className="mx-2 text-ink-muted">&rarr;</span>
                  <span className="text-ink-secondary">{item.meaning}</span>
                  <span className="ml-2 rounded-pill bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-ink-secondary">
                    {item.workspaceId
                      ? (workspaceNameMap.get(item.workspaceId) ?? 'Nhóm riêng')
                      : 'Mọi nhóm việc'}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title="Chỉnh sửa"
                    onClick={() => {
                      setEditingId(item.id)
                      setTermInput(item.term)
                      setMeaningInput(item.meaning)
                      setScopeValue(item.workspaceId ?? '__global__')
                    }}
                    className="rounded p-1 text-ink-secondary hover:bg-slate-100 hover:text-ocean-primary"
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    title="Xóa"
                    onClick={() => void handleDeleteDictionary(item.id)}
                    className="rounded p-1 text-ink-secondary hover:bg-semantic-danger/10 hover:text-semantic-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}

interface CalendarAndRemindersSectionProps {
  settings: AppSettingsDTO
  patchSettings: (patch: SettingsUpdatePayload, successToast?: string) => Promise<void>
}

export function CalendarAndRemindersSection({
  settings,
  patchSettings
}: CalendarAndRemindersSectionProps) {
  const [calStatus, setCalStatus] = useState<CalendarStatusDTO | null>(null)
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false)
  const [clientIdInput, setClientIdInput] = useState('')
  const [clientSecretInput, setClientSecretInput] = useState('')
  const [connectingCal, setConnectingCal] = useState(false)
  const [syncingCal, setSyncingCal] = useState(false)

  const loadCalendarStatus = useCallback(async () => {
    if (!window.taskmate) return
    const calendarSt = await window.taskmate.getCalendarStatus()
    setCalStatus(calendarSt)
    setClientIdInput((prev) => (prev ? prev : calendarSt.clientId))
  }, [])

  useEffect(() => {
    void loadCalendarStatus()
    const unsub = window.taskmate?.onDataChanged(() => {
      void loadCalendarStatus()
    })
    return () => unsub?.()
  }, [loadCalendarStatus])

  const handleSaveCalendarClient = async () => {
    if (!window.taskmate) return
    const cleanId = clientIdInput.trim()
    const cleanSecret = clientSecretInput.trim()
    if (!cleanId) {
      toast.error('Vui lòng nhập Client ID')
      return
    }
    if (cleanId.startsWith('GOCSPX-')) {
      toast.error(
        'Bạn đang dán nhầm Client Secret (GOCSPX-...) vào ô Client ID! Ô bên trái phải kết thúc bằng .apps.googleusercontent.com.'
      )
      return
    }
    if (!cleanId.endsWith('.apps.googleusercontent.com')) {
      toast.error('Client ID chưa đúng định dạng (.apps.googleusercontent.com).')
      return
    }
    if (!cleanSecret && !calStatus?.hasClientSecret) {
      toast.error('Vui lòng nhập kèm Client Secret (GOCSPX-...) hoặc chọn file credentials.json.')
      return
    }
    try {
      const updated = await window.taskmate.saveCalendarClientConfig({
        clientId: cleanId,
        clientSecret: cleanSecret ? cleanSecret : undefined
      })
      setCalStatus(updated)
      setClientSecretInput('')
      setShowAdvancedOAuth(false)
      toast.success('Đã lưu cấu hình Google OAuth riêng')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu cấu hình')
    }
  }

  const handleClearCustomOAuth = async () => {
    if (!window.taskmate) return
    const updated = await window.taskmate.clearCustomCalendarConfig()
    setCalStatus(updated)
    setClientIdInput('')
    setClientSecretInput('')
    setShowAdvancedOAuth(false)
    toast.success('Đã quay về cấu hình Đăng nhập Google mặc định')
  }

  const handleImportCredentialsFile = async () => {
    if (!window.taskmate) return
    try {
      const res = await window.taskmate.importCalendarCredentialsFile()
      if (!res.canceled && res.status) {
        setCalStatus(res.status)
        setClientIdInput(res.status.clientId)
        setClientSecretInput('')
        setShowAdvancedOAuth(false)
        toast.success('Đã nạp cấu hình từ file credentials.json!')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đọc file credentials.json')
    }
  }

  const handleConnectCalendar = async () => {
    if (!window.taskmate) return
    setConnectingCal(true)
    try {
      const updated = await window.taskmate.connectGoogleCalendar()
      setCalStatus(updated)
      toast.success('Đã kết nối Google Calendar thành công!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kết nối Google Calendar chưa hoàn tất')
    } finally {
      setConnectingCal(false)
    }
  }

  const handleDisconnectCalendar = async () => {
    if (!window.taskmate) return
    const updated = await window.taskmate.disconnectGoogleCalendar()
    setCalStatus(updated)
    toast.success('Đã ngắt kết nối tài khoản Google Calendar')
  }

  const handleSyncCalendarNow = async () => {
    if (!window.taskmate) return
    setSyncingCal(true)
    try {
      const res = await window.taskmate.syncGoogleCalendarNow()
      await loadCalendarStatus()
      toast.success(
        res.processed > 0
          ? `Đã đồng bộ xong ${res.succeeded}/${res.processed} công việc lên lịch`
          : 'Mọi công việc đều đã được đồng bộ mới nhất'
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Đồng bộ thất bại')
    } finally {
      setSyncingCal(false)
    }
  }

  const canConnectGoogle = Boolean(
    calStatus?.hasBuiltinOAuthClient || (calStatus?.usingCustomClient && calStatus.clientId)
  )

  return (
    <div className="space-y-4">
      {/* Reminders & Morning Briefing */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <div className="flex items-center gap-2 bg-slate-50/75 px-4 py-3">
          <Bell className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
          <h2 className="text-[13.5px] font-semibold text-ink-primary">
            Thông báo nhắc việc &amp; Bản tin buổi sáng
          </h2>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">
              Hiện thông báo nhắc việc góc phải màn hình
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Khi sắp tới giờ hẹn, thẻ thông báo nhỏ sẽ hiện lên để bạn bấm <strong>Xong</strong>{' '}
              hoặc <strong>Nhắc lại sau (+10p, +1g, Sáng mai)</strong> ngay lập tức.
            </p>
          </div>
          <OceanSwitch
            ariaLabel="Bật thông báo nhắc việc"
            checked={settings.remindersEnabled}
            onCheckedChange={(checked) =>
              void patchSettings(
                { remindersEnabled: checked },
                checked ? 'Đã bật nhắc việc' : 'Đã tắt nhắc việc'
              )
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 px-4 py-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
              Nhắc trước giờ hẹn bao lâu?
            </label>
            <OceanSelect
              ariaLabel="Thời gian nhắc trước hạn"
              value={String(settings.reminderLeadMinutes)}
              onValueChange={(val) =>
                void patchSettings(
                  { reminderLeadMinutes: Number(val) },
                  'Đã lưu thời gian nhắc trước hạn'
                )
              }
              options={REMINDER_LEAD_OPTIONS}
            />
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
              Giờ nhắc cho việc &ldquo;Cả ngày&rdquo; (không có giờ cụ thể)
            </label>
            <input
              type="time"
              value={settings.reminderAllDayTime}
              onChange={(e) => {
                if (e.target.value) {
                  void patchSettings(
                    { reminderAllDayTime: e.target.value },
                    `Đã đặt giờ nhắc việc cả ngày lúc ${e.target.value}`
                  )
                }
              }}
              className="w-full rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12.5px] tabular-nums text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-primary">
              <Sparkles className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.75} />
              Tóm tắt công việc đầu ngày tại mục &ldquo;Hôm nay&rdquo;
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Điểm nhanh số việc trong ngày, việc ưu tiên cao và việc trễ hạn bằng đoạn tóm tắt ngắn
              dễ đọc (hoạt động cả khi không có mạng).
            </p>
          </div>
          <OceanSwitch
            ariaLabel="Hiển thị tóm tắt công việc đầu ngày"
            checked={settings.dailyBriefingEnabled}
            onCheckedChange={(checked) =>
              void patchSettings(
                { dailyBriefingEnabled: checked },
                checked ? 'Đã bật tóm tắt đầu ngày' : 'Đã tắt tóm tắt đầu ngày'
              )
            }
          />
        </div>
      </section>

      {/* Google Calendar 1-Click */}
      <section className="settings-group-card divide-y divide-slate-200/90 overflow-hidden">
        <div className="flex items-center justify-between bg-slate-50/75 px-4 py-3">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-ocean-primary" strokeWidth={1.75} />
            <h2 className="text-[13.5px] font-semibold text-ink-primary">
              Đồng bộ Lịch Google (Google Calendar)
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {calStatus && calStatus.pendingQueueCount > 0 ? (
              <span className="rounded-pill bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-amber-800">
                {calStatus.pendingQueueCount} việc chờ đồng bộ
              </span>
            ) : null}
            <span
              className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                calStatus?.connected
                  ? 'bg-semantic-success/15 text-emerald-700'
                  : 'bg-slate-200/80 text-ink-secondary'
              }`}
            >
              {calStatus?.connected ? 'Đã kết nối' : 'Chưa kết nối'}
            </span>
          </div>
        </div>

        <div className="space-y-3 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-slate-200/95 bg-slate-50/85 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-primary">
                {calStatus?.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" strokeWidth={2} />
                    Đã liên kết với Google Calendar của bạn
                  </>
                ) : (
                  'Đưa công việc có giờ hẹn lên lịch điện thoại & máy tính'
                )}
              </div>
              <p className="mt-0.5 text-[12px] text-ink-secondary">
                {calStatus?.connected
                  ? 'Mẹo: Bấm vào một công việc có ngày + giờ bất kỳ và bật nút "Đồng bộ lên Google Calendar" ở cột bên phải.'
                  : 'Chỉ cần đăng nhập tài khoản Google 1 lần trên trình duyệt — không cần cấu hình phức tạp.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!calStatus?.connected ? (
                <button
                  type="button"
                  disabled={!canConnectGoogle || connectingCal}
                  onClick={() => void handleConnectCalendar()}
                  className="inline-flex items-center gap-2 rounded-control bg-ocean-primary px-4 py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-50"
                >
                  {connectingCal ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Link2 className="h-4 w-4" strokeWidth={2} />
                  )}
                  Đăng nhập với Google
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={syncingCal}
                    onClick={() => void handleSyncCalendarNow()}
                    className="inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/30 bg-ocean-tint px-3 py-1.5 text-[12px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncingCal ? 'animate-spin' : ''}`}
                      strokeWidth={1.75}
                    />
                    Đồng bộ ngay
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDisconnectCalendar()}
                    className="inline-flex items-center gap-1.5 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-medium text-semantic-danger transition hover:bg-semantic-danger/10"
                  >
                    <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Ngắt kết nối
                  </button>
                </>
              )}
            </div>
          </div>

          {calStatus?.lastSyncError ? (
            <div className="rounded-control border border-amber-300/80 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900">
              Chưa đồng bộ được lần gần nhất (sẽ tự thử lại khi có mạng): {calStatus.lastSyncError}
            </div>
          ) : null}

          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShowAdvancedOAuth((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-ink-muted transition hover:text-ocean-primary"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
              {showAdvancedOAuth
                ? 'Ẩn cấu hình OAuth riêng'
                : calStatus?.usingCustomClient
                  ? 'Đang dùng OAuth Client ID riêng (bấm để đổi hoặc về mặc định)'
                  : 'Tùy chọn nâng cao: Dùng Google Cloud Client ID riêng'}
            </button>

            {showAdvancedOAuth || !canConnectGoogle ? (
              <div className="mt-2 space-y-2 rounded-control border border-slate-200/90 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-secondary">
                  <span>
                    Dành cho nhà phát triển tự tạo OAuth Client (loại <strong>Desktop app</strong>)
                    trên{' '}
                    <button
                      type="button"
                      onClick={() =>
                        void window.taskmate?.openExternalUrl(
                          'https://console.cloud.google.com/apis/credentials'
                        )
                      }
                      className="inline-flex items-center gap-0.5 font-semibold text-ocean-primary underline"
                    >
                      Google Cloud Console
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </span>
                  {calStatus?.usingCustomClient && calStatus.hasBuiltinOAuthClient ? (
                    <button
                      type="button"
                      onClick={() => void handleClearCustomOAuth()}
                      className="text-[11px] font-semibold text-ocean-primary underline"
                    >
                      Quay về mặc định của Taskmate
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder="Client ID (*.apps.googleusercontent.com)"
                    className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                  />
                  <input
                    type="password"
                    value={clientSecretInput}
                    onChange={(e) => setClientSecretInput(e.target.value)}
                    placeholder="Client Secret (GOCSPX-...)"
                    className="rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] text-ink-primary shadow-sm outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleImportCredentialsFile()}
                    className="inline-flex items-center gap-1.5 rounded-control border border-ocean-primary/35 bg-ocean-tint px-3 py-1.5 text-[11.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
                  >
                    <FileUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Chọn file credentials.json...
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveCalendarClient()}
                    className="rounded-control bg-ocean-primary px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-sm hover:bg-ocean-hover"
                  >
                    Lưu cấu hình riêng
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink-primary">
              Đưa lịch họp trên Google Calendar vào bản tóm tắt buổi sáng
            </div>
            <p className="text-[11.5px] text-ink-muted">
              Giúp bạn nhìn thấy cả các cuộc họp có sẵn trên lịch Google ngay trong màn hình Hôm nay.
            </p>
          </div>
          <OceanSwitch
            ariaLabel="Đọc lịch họp Google Calendar cho bản tóm tắt sáng"
            checked={settings.calendarReadForBriefing}
            onCheckedChange={(checked) =>
              void patchSettings({ calendarReadForBriefing: checked })
            }
          />
        </div>
      </section>
    </div>
  )
}
