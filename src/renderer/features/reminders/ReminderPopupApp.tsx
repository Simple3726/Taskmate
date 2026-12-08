import React, { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { AlarmClock, Bell, Check, ExternalLink, X } from 'lucide-react'
import { formatVietnameseDeadline } from '@shared/date-format'
import type { DueReminderDTO, ReminderSnoozePreset } from '@shared/ipc-schemas'

export function ReminderPopupApp(): React.ReactElement | null {
  const [reminder, setReminder] = useState<DueReminderDTO | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!window.taskmate) return
    void window.taskmate.getCurrentReminder().then((current) => {
      setReminder(current)
    })

    const unsub = window.taskmate.onReminderPayload((next) => {
      setReminder(next)
      setBusy(false)
    })

    return () => {
      unsub()
    }
  }, [])

  if (!reminder) {
    return null
  }

  const deadlineText =
    formatVietnameseDeadline(reminder.dueDate, reminder.dueTime) ?? reminder.dueDate

  const syncRemainingAfterAction = async () => {
    if (!window.taskmate) return
    const next = await window.taskmate.getCurrentReminder()
    setReminder(next)
  }

  const handleOpenTask = async () => {
    if (busy || !window.taskmate) return
    setBusy(true)
    try {
      await window.taskmate.openReminderTask(reminder.taskId)
      await syncRemainingAfterAction()
    } finally {
      setBusy(false)
    }
  }

  const handleComplete = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (busy || !window.taskmate) return
    setBusy(true)
    try {
      await window.taskmate.completeReminder(reminder.taskId)
      await syncRemainingAfterAction()
    } finally {
      setBusy(false)
    }
  }

  const handleSnooze = async (e: React.MouseEvent, preset: ReminderSnoozePreset) => {
    e.stopPropagation()
    if (busy || !window.taskmate) return
    setBusy(true)
    try {
      await window.taskmate.snoozeReminder(reminder.taskId, preset)
      await syncRemainingAfterAction()
    } finally {
      setBusy(false)
    }
  }

  const handleDismiss = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (busy || !window.taskmate) return
    setBusy(true)
    try {
      await window.taskmate.dismissReminder(reminder.taskId)
      await syncRemainingAfterAction()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app-no-drag pointer-events-auto flex h-screen w-screen items-center justify-center bg-transparent p-2">
      <motion.div
        initial={{ y: 8, scale: 0.98 }}
        animate={{ y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
        onClick={() => void handleOpenTask()}
        title="Bấm để mở chi tiết công việc trong Taskmate"
        className="app-no-drag pointer-events-auto flex h-[136px] w-[342px] cursor-pointer flex-col justify-between rounded-[18px] border border-slate-300/90 bg-white/[0.97] px-4 py-3 shadow-spotlight transition hover:border-ocean-primary/50"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ocean-tint text-ocean-primary">
                <Bell size={12} strokeWidth={2} />
              </span>
              <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-ocean-primary">
                {reminder.isSnoozed ? 'Nhắc lại' : 'Sắp đến hạn'} • {reminder.workspaceName}
              </span>
              <ExternalLink size={11} className="shrink-0 text-slate-400" strokeWidth={1.75} />
            </div>
            <p className="mt-1 line-clamp-1 text-[14px] font-semibold text-slate-900">
              {reminder.title}
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-[12px] font-medium text-slate-600 tabular-nums">
              <AlarmClock size={12} strokeWidth={1.75} className="text-slate-500" />
              <span>{deadlineText}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => void handleDismiss(e)}
            disabled={busy}
            title="Đóng thông báo này"
            className="app-no-drag cursor-pointer rounded-full p-1 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X size={14} strokeWidth={2} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-1.5 pt-1">
          <button
            type="button"
            onClick={(e) => void handleComplete(e)}
            disabled={busy}
            className="app-no-drag inline-flex cursor-pointer items-center gap-1 rounded-full bg-ocean-primary px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-ocean-hover disabled:opacity-50"
          >
            <Check size={12} strokeWidth={2.25} />
            <span>Xong</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => void handleSnooze(e, '10m')}
              disabled={busy}
              className="app-no-drag cursor-pointer rounded-full border border-slate-300/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-primary shadow-sm transition-colors hover:border-ocean-primary/40 hover:bg-ocean-tint hover:text-ocean-primary disabled:opacity-50 tabular-nums"
            >
              +10p
            </button>
            <button
              type="button"
              onClick={(e) => void handleSnooze(e, '1h')}
              disabled={busy}
              className="app-no-drag cursor-pointer rounded-full border border-slate-300/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-primary shadow-sm transition-colors hover:border-ocean-primary/40 hover:bg-ocean-tint hover:text-ocean-primary disabled:opacity-50 tabular-nums"
            >
              +1g
            </button>
            <button
              type="button"
              onClick={(e) => void handleSnooze(e, 'tomorrow_morning')}
              disabled={busy}
              className="app-no-drag cursor-pointer rounded-full border border-slate-300/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-primary shadow-sm transition-colors hover:border-ocean-primary/40 hover:bg-ocean-tint hover:text-ocean-primary disabled:opacity-50"
            >
              Sáng mai
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
