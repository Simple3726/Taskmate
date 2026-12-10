import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Keyboard,
  ListChecks,
  Loader2,
  Mic,
  Search,
  ShieldCheck,
  Sparkles,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

export const ONBOARDING_STORAGE_KEY = 'taskmate_onboarding_completed_v1'

interface OnboardingGuideModalProps {
  open: boolean
  onClose: () => void
  onOpenSettings: () => void
  onOpenActionExtractor: () => void
}

const GUIDE_STEPS = [
  { id: 0, shortTitle: '1. Bắt đầu' },
  { id: 1, shortTitle: '2. Ghi việc nhanh' },
  { id: 2, shortTitle: '3. Tính năng AI' },
  { id: 3, shortTitle: '4. Phím tắt & Mẹo' }
] as const

export function OnboardingGuideModal({
  open,
  onClose,
  onOpenSettings,
  onOpenActionExtractor
}: OnboardingGuideModalProps) {
  const quickCaptureShortcut = useTaskmateStore((s) => s.quickCaptureShortcut)
  const refreshSettingsMeta = useTaskmateStore((s) => s.refreshSettingsMeta)

  const [step, setStep] = useState(0)
  const [hasApiKey, setHasApiKey] = useState<boolean>(false)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [showKeyPlain, setShowKeyPlain] = useState(false)
  const [savingKey, setSavingKey] = useState(false)

  useEffect(() => {
    if (!open || !window.taskmate) return
    void window.taskmate.getSettings().then((s) => {
      setHasApiKey(s.apiKeySource !== 'none')
    })
  }, [open])

  if (!open) return null

  const handleFinish = () => {
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
    } catch {
      // Ignore storage error
    }
    onClose()
  }

  const handleSaveInlineApiKey = async () => {
    const clean = apiKeyDraft.trim()
    if (!clean || !window.taskmate) {
      toast.error('Vui lòng dán khóa Gemini API vào ô trống')
      return
    }
    setSavingKey(true)
    try {
      const updated = await window.taskmate.saveGeminiApiKey(clean)
      setHasApiKey(updated.apiKeySource !== 'none')
      setApiKeyDraft('')
      await refreshSettingsMeta()
      toast.success('Tuyệt vời! Đã kết nối khóa Gemini AI thành công.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu khóa API')
    } finally {
      setSavingKey(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm">
      <div className="glass-spotlight flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[22px]">
        {/* Header + Step Pills */}
        <div className="border-b border-slate-200/90 bg-white/80 px-5 pt-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-ocean-primary text-white shadow-sm">
                <Sparkles className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="text-[15.5px] font-bold tracking-tight text-ink-primary">
                  Làm quen với Taskmate trong 1 phút
                </h2>
                <p className="text-[11.5px] text-ink-secondary">
                  Cẩm nang sử dụng nhanh dành cho người mới • Mở lại bất cứ lúc nào bằng nút{' '}
                  <strong>Hướng dẫn (F1)</strong>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleFinish}
              title="Đóng hướng dẫn"
              className="rounded-control p-1.5 text-ink-secondary transition hover:bg-slate-200/70 hover:text-ink-primary"
            >
              <X className="h-4 w-4" strokeWidth={1.85} />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-4 gap-1.5">
            {GUIDE_STEPS.map((item) => {
              const active = step === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStep(item.id)}
                  className={`rounded-control px-2.5 py-1.5 text-[12px] font-semibold transition ${
                    active
                      ? 'bg-ocean-primary text-white shadow-sm'
                      : 'bg-slate-100/90 text-ink-secondary hover:bg-slate-200/70 hover:text-ink-primary'
                  }`}
                >
                  {item.shortTitle}
                </button>
              )
            })}
          </div>
        </div>

        {/* Body Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-[13px] leading-relaxed text-ink-primary">
          {step === 0 ? (
            <div className="space-y-4">
              <div className="rounded-card border border-ocean-primary/20 bg-ocean-tint/45 p-4">
                <h3 className="text-[14.5px] font-semibold text-ink-primary">
                  Ghi việc tự nhiên như nhắn tin — không cần điền biểu mẫu rườm rà
                </h3>
                <p className="mt-1 text-[12.5px] text-ink-secondary">
                  Thay vì phải chọn từng ô ngày, giờ, mức ưu tiên, bạn chỉ cần gõ hoặc nói một câu
                  tiếng Việt tự nhiên. Taskmate sẽ tự bóc tách thành công việc gọn gàng, nhắc bạn
                  đúng hẹn và lưu trữ <strong>100% trên máy tính của bạn</strong>.
                </p>
              </div>

              {/* Inline Step 1 Setup: Gemini API Key */}
              <div className="rounded-card border border-slate-200/95 bg-white/95 p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-ink-primary">
                    Bước thiết lập duy nhất: Kết nối khóa Gemini AI miễn phí
                  </div>
                  {hasApiKey ? (
                    <span className="inline-flex items-center gap-1 rounded-pill bg-semantic-success/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                      Đã sẵn sàng
                    </span>
                  ) : (
                    <span className="rounded-pill bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                      Chưa nhập khóa
                    </span>
                  )}
                </div>

                {hasApiKey ? (
                  <p className="mt-1.5 text-[12.5px] text-emerald-800">
                    Máy của bạn đã có sẵn khóa Gemini AI. Hãy bấm <strong>Tiếp theo</strong> để xem
                    cách ghi việc siêu tốc!
                  </p>
                ) : (
                  <div className="mt-2.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-secondary">
                      <span>
                        1. Bấm lấy mã miễn phí từ Google &rarr; 2. Dán vào ô bên dưới để kích hoạt
                        AI:
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void window.taskmate?.openExternalUrl(
                            'https://aistudio.google.com/apikey'
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-control border border-ocean-primary/35 bg-ocean-tint px-2.5 py-1 text-[11.5px] font-semibold text-ocean-primary hover:bg-ocean-primary hover:text-white"
                      >
                        Lấy khóa miễn phí tại Google AI Studio
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[220px] flex-1">
                        <input
                          type={showKeyPlain ? 'text' : 'password'}
                          value={apiKeyDraft}
                          onChange={(e) => setApiKeyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && apiKeyDraft.trim()) {
                              void handleSaveInlineApiKey()
                            }
                          }}
                          placeholder="Dán khóa Gemini API (VD: AIzaSy...) vào đây..."
                          className="w-full rounded-control border border-slate-300 bg-white py-1.5 pl-3 pr-9 text-[12.5px] outline-none focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKeyPlain((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                        >
                          {showKeyPlain ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={!apiKeyDraft.trim() || savingKey}
                        onClick={() => void handleSaveInlineApiKey()}
                        className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-ocean-hover disabled:opacity-45"
                      >
                        {savingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Lưu khóa ngay
                      </button>
                    </div>

                    <p className="flex items-center gap-1 text-[11px] text-ink-muted">
                      <ShieldCheck className="h-3.5 w-3.5 text-ocean-primary" />
                      Bạn cũng có thể bỏ qua bước này để tạo việc thủ công trước và nhập khóa sau
                      trong mục Cài đặt.
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-[12px]">
                <div className="rounded-control border border-slate-200/90 bg-white/90 p-3">
                  <div className="font-semibold text-ink-primary">Cột trái: Nhóm việc</div>
                  <p className="mt-0.5 text-[11.5px] text-ink-secondary">
                    Chuyển nhanh giữa <em>Hôm nay</em>, <em>Sắp tới</em>, <em>Quá hạn</em>,{' '}
                    <em>Tổng kết tuần</em> và từng môn học / dự án.
                  </p>
                </div>
                <div className="rounded-control border border-slate-200/90 bg-white/90 p-3">
                  <div className="font-semibold text-ink-primary">Cột giữa: Danh sách</div>
                  <p className="mt-0.5 text-[11.5px] text-ink-secondary">
                    Bấm ô tròn để hoàn thành việc 1 chạm, lọc theo mức ưu tiên / tag hoặc tìm kiếm
                    nhanh.
                  </p>
                </div>
                <div className="rounded-control border border-slate-200/90 bg-white/90 p-3">
                  <div className="font-semibold text-ink-primary">Cột phải: Chi tiết</div>
                  <p className="mt-0.5 text-[11.5px] text-ink-secondary">
                    Bấm vào một công việc bất kỳ để sửa giờ hẹn, thêm việc con, đính link hoặc đồng
                    bộ Google Calendar.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-ocean-primary/25 bg-ocean-tint/45 p-3.5">
                <div>
                  <div className="text-[14px] font-semibold text-ink-primary">
                    Tuyệt chiêu số 1: Khung Ghi nhanh ({quickCaptureShortcut})
                  </div>
                  <p className="text-[12px] text-ink-secondary">
                    Dù đang mở trình duyệt hay Word, bấm{' '}
                    <kbd className="rounded bg-white px-1.5 py-0.5 font-semibold text-ocean-primary shadow-xs">
                      {quickCaptureShortcut}
                    </kbd>{' '}
                    là khung ghi việc nổi lên ngay giữa màn hình.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void window.taskmate?.openCaptureWindow()}
                  className="rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-ocean-hover"
                >
                  Mở thử ngay
                </button>
              </div>

              <div className="space-y-2 rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="text-[12.5px] font-semibold text-ink-primary">
                  Các mẫu câu bạn có thể gõ hoặc đọc bằng giọng nói:
                </div>
                <ul className="space-y-1.5 text-[12px] text-ink-secondary">
                  <li>
                    • <code>&ldquo;chiều mai 3h gửi báo cáo cho anh Minh, tối nay ôn thi SWE&rdquo;</code>{' '}
                    &rarr; Tự tách thành <strong>2 công việc</strong> đúng ngày, đúng giờ!
                  </li>
                  <li>
                    • <code>&ldquo;gấp: thứ 6 tuần sau họp nhóm thiết kế&rdquo;</code> &rarr; Tự đặt
                    ưu tiên <strong>Cao</strong> và lịch sự hỏi lại bạn họp lúc mấy giờ với 3 nút
                    chọn nhanh (bấm phím <code>1</code>, <code>2</code>, <code>3</code>).
                  </li>
                </ul>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-[12px]">
                <div className="rounded-control border border-slate-200/90 bg-white/95 p-3">
                  <div className="flex items-center gap-1.5 font-semibold text-ocean-primary">
                    <Mic className="h-3.5 w-3.5" />
                    Nói bằng giọng nói
                  </div>
                  <p className="mt-1 text-[11.5px] text-ink-secondary">
                    Bấm biểu tượng <strong>Micro</strong> (hoặc <code>Ctrl+M</code>) trong khung Ghi
                    nhanh để đọc công việc thay vì gõ phím.
                  </p>
                </div>

                <div className="rounded-control border border-slate-200/90 bg-white/95 p-3">
                  <div className="font-semibold text-ocean-primary">Gõ @ chọn nhóm việc</div>
                  <p className="mt-1 text-[11.5px] text-ink-secondary">
                    Gõ dấu <code>@</code> (VD: <code>@Cá nhân</code>) để chỉ định sẵn công việc thuộc
                    nhóm nào.
                  </p>
                </div>

                <div className="rounded-control border border-slate-200/90 bg-white/95 p-3">
                  <div className="font-semibold text-amber-800">Gõ /raw cho việc riêng tư</div>
                  <p className="mt-1 text-[11.5px] text-ink-secondary">
                    Bắt đầu bằng <code>/raw </code> hoặc <code>!</code> nếu muốn lưu thẳng thành việc
                    thủ công, <strong>không gửi qua AI</strong>.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-ink-primary">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ocean-tint text-ocean-primary">
                    <ListChecks className="h-3.5 w-3.5" />
                  </span>
                  Chia nhỏ việc lớn bằng AI
                </div>
                <p className="mt-1.5 text-[12px] text-ink-secondary">
                  Gặp đầu việc lớn khó bắt đầu? Bấm vào việc đó &rarr; ở cột chi tiết bên phải bấm{' '}
                  <strong>Chia nhỏ bằng AI</strong> để nhận 3–6 bước nhỏ cụ thể.
                </p>
              </div>

              <div className="rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-ink-primary">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ocean-tint text-ocean-primary">
                      <FileText className="h-3.5 w-3.5" />
                    </span>
                    Lọc việc từ Biên bản / Email
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleFinish()
                      onOpenActionExtractor()
                    }}
                    className="text-[11px] font-semibold text-ocean-primary underline"
                  >
                    Mở thử
                  </button>
                </div>
                <p className="mt-1.5 text-[12px] text-ink-secondary">
                  Bấm nút <strong>Trích biên bản / Email</strong> ở thanh bên trái, dán cả đoạn tin
                  nhắn họp nhóm dài để AI lọc ra danh sách việc cần làm cho bạn duyệt.
                </p>
              </div>

              <div className="rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-ink-primary">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ocean-tint text-ocean-primary">
                    <Search className="h-3.5 w-3.5" />
                  </span>
                  Tìm kiếm bằng câu hỏi (Hỏi AI)
                </div>
                <p className="mt-1.5 text-[12px] text-ink-secondary">
                  Bấm nút <strong>Hỏi AI</strong> cạnh thanh tìm kiếm trên cùng rồi gõ tự nhiên như{' '}
                  <em>&ldquo;tuần sau có việc gì gấp liên quan anh Minh?&rdquo;</em>.
                </p>
              </div>

              <div className="rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-ink-primary">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ocean-tint text-ocean-primary">
                    <Calendar className="h-3.5 w-3.5" />
                  </span>
                  Đồng bộ Lịch Google 1 chạm
                </div>
                <p className="mt-1.5 text-[12px] text-ink-secondary">
                  Vào <strong>Cài đặt &rarr; Lịch &amp; Nhắc việc</strong> bấm{' '}
                  <strong>Đăng nhập với Google</strong>. Sau đó gạt nút đồng bộ ở bất kỳ việc nào có
                  ngày + giờ hẹn.
                </p>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3.5">
              <div className="rounded-card border border-slate-200/95 bg-white/95 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink-primary">
                  <Keyboard className="h-4 w-4 text-ocean-primary" />
                  Bảng phím tắt giúp bạn thao tác nhanh gấp đôi
                </div>

                <div className="divide-y divide-slate-200/80 text-[12px]">
                  {[
                    {
                      keys: quickCaptureShortcut,
                      desc: 'Mở khung Ghi nhanh ở bất kỳ đâu trên Windows'
                    },
                    {
                      keys: 'Ctrl + M',
                      desc: 'Bật / dừng thu âm giọng nói (khi đang mở khung Ghi nhanh)'
                    },
                    { keys: 'Ctrl + N', desc: 'Thêm nhanh công việc mới tại danh sách đang xem' },
                    { keys: 'Ctrl + F', desc: 'Nhảy tới ô tìm kiếm công việc' },
                    {
                      keys: 'Phím 1 / 2 / 3',
                      desc: 'Chọn nhanh đáp án gợi ý khi AI hỏi lại thông tin thiếu'
                    },
                    { keys: 'F1', desc: 'Mở lại Cẩm nang hướng dẫn này bất cứ lúc nào' }
                  ].map((row) => (
                    <div
                      key={row.keys}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <span className="text-ink-secondary">{row.desc}</span>
                      <kbd className="shrink-0 rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11.5px] font-semibold tabular-nums text-ink-primary">
                        {row.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-card border border-ocean-primary/25 bg-ocean-tint/45 p-3.5 text-[12px]">
                <Bell className="mt-0.5 h-4 w-4 shrink-0 text-ocean-primary" />
                <div>
                  <div className="font-semibold text-ink-primary">
                    Mẹo quan trọng: Đóng nút [X] vẫn được nhắc việc đúng giờ!
                  </div>
                  <p className="mt-0.5 text-ink-secondary">
                    Khi bạn bấm nút <strong>X</strong> ở góc trên phải, Taskmate sẽ thu gọn siêu nhẹ
                    xuống <strong>khay hệ thống Windows (góc dưới phải cạnh đồng hồ)</strong> để sẵn
                    sàng bật thông báo nhắc hạn. Muốn thoát hẳn ứng dụng, bạn bấm chuột phải vào
                    biểu tượng Taskmate dưới khay đó và chọn <strong>Thoát</strong>.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer Navigation */}
        <div className="flex items-center justify-between border-t border-slate-200/90 bg-white/85 px-5 py-3">
          <button
            type="button"
            onClick={() => {
              handleFinish()
              onOpenSettings()
            }}
            className="text-[12px] font-semibold text-ink-secondary hover:text-ocean-primary"
          >
            Mở Cài đặt chi tiết
          </button>

          <div className="flex items-center gap-2">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="inline-flex items-center gap-1 rounded-control border border-slate-300/85 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-primary hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Quay lại
              </button>
            ) : null}

            {step < GUIDE_STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(GUIDE_STEPS.length - 1, s + 1))}
                className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm hover:bg-ocean-hover"
              >
                Tiếp theo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-4 py-1.5 text-[12.5px] font-semibold text-white shadow-sm hover:bg-ocean-hover"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Bắt đầu sử dụng Taskmate!
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
