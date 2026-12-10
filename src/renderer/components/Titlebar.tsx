import { CircleHelp, Minus, Sparkles, Square, X } from 'lucide-react'

interface TitlebarProps {
  subtitle?: string
  onOpenGuide?: () => void
}

export function Titlebar({ subtitle, onOpenGuide }: TitlebarProps) {
  const handleControl = (action: 'minimize' | 'toggle-maximize' | 'close') => {
    void window.taskmate?.controlWindow(action)
  }

  return (
    <header className="app-drag-region flex h-10 shrink-0 items-center justify-between border-b border-slate-300/65 bg-white/75 px-3.5 backdrop-blur-md">
      <div className="flex items-center gap-2.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-ocean-primary text-white shadow-sm">
          <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
        </div>
        <span className="text-[13px] font-semibold tracking-tight text-ink-primary">Taskmate</span>
        {subtitle ? (
          <span className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[11px] font-medium text-ocean-primary">
            {subtitle}
          </span>
        ) : null}
      </div>

      <div className="app-no-drag flex items-center gap-1">
        {onOpenGuide ? (
          <button
            type="button"
            onClick={onOpenGuide}
            title="Mở Cẩm nang hướng dẫn sử dụng nhanh (F1)"
            className="mr-1.5 inline-flex h-7 items-center gap-1 rounded-pill border border-ocean-primary/25 bg-ocean-tint/80 px-2.5 text-[11.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
          >
            <CircleHelp className="h-3.5 w-3.5" strokeWidth={1.85} />
            <span>Hướng dẫn</span>
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Thu nhỏ"
          title="Thu nhỏ xuống thanh tác vụ"
          onClick={() => handleControl('minimize')}
          className="flex h-7 w-8 items-center justify-center rounded-control text-ink-secondary transition-colors hover:bg-slate-900/5 hover:text-ink-primary"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Phóng to / Khôi phục"
          title="Phóng to / Khôi phục kích thước"
          onClick={() => handleControl('toggle-maximize')}
          className="flex h-7 w-8 items-center justify-center rounded-control text-ink-secondary transition-colors hover:bg-slate-900/5 hover:text-ink-primary"
        >
          <Square className="h-3 w-3" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Đóng cửa sổ"
          title="Thu gọn xuống khay hệ thống (System Tray) để tiếp tục chạy nhắc việc"
          onClick={() => handleControl('close')}
          className="flex h-7 w-8 items-center justify-center rounded-control text-ink-secondary transition-colors hover:bg-semantic-danger hover:text-white"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  )
}
