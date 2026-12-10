import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  CornerDownLeft,
  Loader2,
  Mic,
  Pin,
  ShieldOff,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import type { AiParseOutput } from '@shared/ai-schemas'
import type { WorkspaceDTO } from '@shared/ipc-schemas'
import { WorkspaceIcon } from '@renderer/components/WorkspaceIcon'
import { AskBackPanel } from './AskBackPanel'

function detectInlineRawPrefix(text: string): boolean {
  const trimmed = text.trimStart()
  return /^\/raw(?=\s|$)/i.test(trimmed) || trimmed.startsWith('!')
}

interface MentionQueryState {
  active: boolean
  query: string
  triggerStart: number
  triggerEnd: number
}

function extractActiveMention(text: string, selectionStart: number): MentionQueryState {
  const beforeCursor = text.slice(0, selectionStart)
  const atIndex = beforeCursor.lastIndexOf('@')
  if (atIndex === -1) {
    return { active: false, query: '', triggerStart: -1, triggerEnd: -1 }
  }

  // Only trigger @ mention if '@' is at start of input or preceded by whitespace
  if (atIndex > 0 && !/\s/.test(beforeCursor[atIndex - 1] ?? '')) {
    return { active: false, query: '', triggerStart: -1, triggerEnd: -1 }
  }

  const fragment = beforeCursor.slice(atIndex + 1)
  if (fragment.includes('\n')) {
    return { active: false, query: '', triggerStart: -1, triggerEnd: -1 }
  }

  return {
    active: true,
    query: fragment.normalize('NFC').toLocaleLowerCase('vi-VN'),
    triggerStart: atIndex,
    triggerEnd: selectionStart
  }
}

export function QuickCaptureApp() {
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null)
  const [rawText, setRawText] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  const [highlightIndex, setHighlightIndex] = useState(0)
  const [mentionDismissedAt, setMentionDismissedAt] = useState<number | null>(null)
  const [isPinned, setIsPinned] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null)
  const [undoCaptureId, setUndoCaptureId] = useState<string | null>(null)
  const [activeAskBack, setActiveAskBack] = useState<{
    captureId: string
    draft: AiParseOutput
  } | null>(null)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const recordIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const loadWorkspaces = useCallback(async () => {
    if (!window.taskmate) return
    const list = await window.taskmate.listWorkspaces({ includeArchived: false })
    setWorkspaces(list)
  }, [])

  useEffect(() => {
    void loadWorkspaces()
    textareaRef.current?.focus()

    const unsubFocus = window.taskmate?.onCaptureFocused(() => {
      void loadWorkspaces()
      setFeedbackBanner(null)
      requestAnimationFrame(() => {
        textareaRef.current?.focus()
      })
    })

    const unsubData = window.taskmate?.onDataChanged(() => {
      void loadWorkspaces()
    })

    return () => {
      unsubFocus?.()
      unsubData?.()
    }
  }, [loadWorkspaces])

  // Auto-resize Electron BrowserWindow height to hug the Spotlight glass card
  useEffect(() => {
    const el = containerRef.current
    if (!el || !window.taskmate) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const targetHeight = Math.min(600, Math.max(152, Math.ceil(entry.contentRect.height + 24)))
      void window.taskmate?.setCaptureHeight(targetHeight)
    })

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Auto-grow textarea height smoothly
  useEffect(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(156, Math.max(46, ta.scrollHeight))}px`
  }, [rawText])

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId) ?? null,
    [workspaces, selectedWorkspaceId]
  )

  const mention = useMemo(
    () => extractActiveMention(rawText, cursorPos),
    [rawText, cursorPos]
  )

  const matchingWorkspaces = useMemo(() => {
    if (!mention.active || mentionDismissedAt === mention.triggerStart) {
      return []
    }
    return workspaces.filter((ws) => {
      const nameNorm = ws.name.normalize('NFC').toLocaleLowerCase('vi-VN')
      return nameNorm.includes(mention.query)
    })
  }, [mention, workspaces, mentionDismissedAt])

  useEffect(() => {
    setHighlightIndex(0)
  }, [mention.query, mention.triggerStart])

  // Detect whether current input will bypass AI (either /raw, !, or no_ai workspace)
  const isManualNoAiMode = useMemo(() => {
    if (detectInlineRawPrefix(rawText)) return true
    if (selectedWorkspace?.noAi) return true

    // Also check if an inline @WorkspaceName matches a no_ai workspace
    const lowerText = rawText.normalize('NFC').toLocaleLowerCase('vi-VN')
    return workspaces.some(
      (ws) =>
        ws.noAi &&
        lowerText.includes(`@${ws.name.normalize('NFC').toLocaleLowerCase('vi-VN')}`)
    )
  }, [rawText, selectedWorkspace, workspaces])

  const applyWorkspaceMention = (ws: WorkspaceDTO) => {
    setSelectedWorkspaceId(ws.id)
    if (mention.active && mention.triggerStart >= 0) {
      const before = rawText.slice(0, mention.triggerStart)
      const after = rawText.slice(mention.triggerEnd).replace(/^\s+/, '')
      const nextText = `${before}${after}`
      setRawText(nextText)
      requestAnimationFrame(() => {
        textareaRef.current?.focus()
        textareaRef.current?.setSelectionRange(before.length, before.length)
        setCursorPos(before.length)
      })
    } else {
      textareaRef.current?.focus()
    }
  }

  const togglePinned = async () => {
    const next = !isPinned
    setIsPinned(next)
    await window.taskmate?.setCapturePinned(next)
    textareaRef.current?.focus()
  }

  const handleClose = async () => {
    setIsPinned(false)
    setActiveAskBack(null)
    setFeedbackBanner(null)
    await window.taskmate?.hideCaptureWindow()
  }

  const handleSubmit = async () => {
    const trimmed = rawText.trim()
    if (!trimmed || isSubmitting || !window.taskmate) return

    setIsSubmitting(true)
    setFeedbackBanner(null)
    setActiveAskBack(null)
    try {
      const res = await window.taskmate.submitCapture({
        rawText: trimmed,
        selectedWorkspaceId
      })

      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current)
        undoTimerRef.current = null
      }

      // FR-06: Expand inline Ask-Back dialog directly inside Spotlight!
      if (res.mode === 'needs_answer' && res.draft && res.draft.questions.length > 0) {
        setActiveAskBack({
          captureId: res.capture.id,
          draft: res.draft
        })
        setUndoCaptureId(null)
        return
      }

      setRawText('')
      setCursorPos(0)

      if (isPinned) {
        if (res.mode === 'manual_created' || res.mode === 'ai_parsed') {
          setFeedbackBanner(
            res.mode === 'manual_created'
              ? 'Đã tạo task thủ công'
              : `AI đã lưu ${res.createdTasks.length} công việc`
          )
          setUndoCaptureId(res.capture.id)
          undoTimerRef.current = setTimeout(() => {
            setUndoCaptureId(null)
          }, 10000)
        } else if (res.mode === 'skipped_inbox') {
          setFeedbackBanner('Chưa rõ hành động (đã đưa vào Inbox)')
          setUndoCaptureId(null)
        } else {
          setFeedbackBanner('Đã lưu an toàn vào Inbox')
          setUndoCaptureId(null)
        }
        requestAnimationFrame(() => textareaRef.current?.focus())
      } else {
        await window.taskmate.hideCaptureWindow()
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (matchingWorkspaces.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHighlightIndex((prev) => (prev + 1) % matchingWorkspaces.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightIndex((prev) =>
          prev === 0 ? matchingWorkspaces.length - 1 : prev - 1
        )
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const picked = matchingWorkspaces[highlightIndex]
        if (picked) {
          e.preventDefault()
          applyWorkspaceMention(picked)
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMentionDismissedAt(mention.triggerStart)
        return
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
      e.preventDefault()
      if (isRecording) {
        stopVoiceRecordingAndSubmit()
      } else {
        void startVoiceRecording()
      }
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      void handleClose()
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSubmit()
    }
  }

  const stopVoiceRecordingAndSubmit = () => {
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current)
      recordIntervalRef.current = null
    }
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
    setIsRecording(false)
  }

  const startVoiceRecording = async () => {
    if (isSubmitting || isRecording || !window.taskmate) return
    if (selectedWorkspace?.noAi) {
      setFeedbackBanner('Workspace này bật không gửi AI — không thể gửi ghi âm')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setFeedbackBanner('Thiết bị không hỗ trợ thu âm microphone')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm'
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime })
      audioChunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data)
        }
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(audioChunksRef.current, { type: preferredMime })
        if (blob.size < 200) {
          setFeedbackBanner('Đoạn ghi âm quá ngắn, vui lòng thử lại')
          return
        }

        setIsSubmitting(true)
        setFeedbackBanner(null)
        try {
          const base64Audio = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onloadend = () => {
              const dataUrl = String(reader.result ?? '')
              const comma = dataUrl.indexOf(',')
              resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl)
            }
            reader.onerror = () => reject(new Error('Không thể đọc dữ liệu âm thanh'))
            reader.readAsDataURL(blob)
          })

          const res = await window.taskmate!.submitVoiceCapture({
            audioBase64: base64Audio,
            mimeType: preferredMime.split(';')[0] || 'audio/webm',
            selectedWorkspaceId: selectedWorkspaceId ?? null
          })

          if (res.mode === 'needs_answer' && res.draft) {
            setRawText(res.transcript)
            setActiveAskBack({ captureId: res.capture.id, draft: res.draft })
            return
          }

          if (res.mode === 'failed_inbox' || res.mode === 'skipped_inbox') {
            setFeedbackBanner(
              res.mode === 'failed_inbox'
                ? 'Không phân tích được ghi âm — đã lưu vào Inbox'
                : 'Không thấy công việc rõ ràng — đã lưu vào Inbox'
            )
            return
          }

          setRawText('')
          if (isPinned) {
            setFeedbackBanner(
              res.createdTasks.length === 1
                ? `Đã tạo từ giọng nói: "${res.createdTasks[0]?.title}"`
                : `Đã tách ${res.createdTasks.length} việc từ giọng nói`
            )
            setUndoCaptureId(res.capture.id)
            undoTimerRef.current = setTimeout(() => setUndoCaptureId(null), 10000)
          } else {
            await window.taskmate?.hideCaptureWindow()
          }
        } catch (err) {
          setFeedbackBanner(
            err instanceof Error ? err.message : 'Lỗi xử lý ghi âm giọng nói'
          )
        } finally {
          setIsSubmitting(false)
        }
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setIsRecording(true)
      setRecordSeconds(0)
      setFeedbackBanner(null)
      recordIntervalRef.current = setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 89) {
            stopVoiceRecordingAndSubmit()
            return 90
          }
          return s + 1
        })
      }, 1000)
    } catch {
      setFeedbackBanner('Chưa được cấp quyền Microphone hoặc không tìm thấy mic')
    }
  }

  return (
    <div className="flex w-full justify-center bg-transparent px-4 py-2.5">
      <div
        ref={containerRef}
        className={`glass-spotlight w-[560px] overflow-hidden text-ink-primary transition-all ${
          isSubmitting ? 'ocean-ai-shimmer' : ''
        }`}
      >
        {/* Top Spotlight Header Bar */}
        <div className="app-drag-region flex items-center justify-between border-b border-white/70 px-3.5 py-2">
          <div className="app-no-drag flex flex-wrap items-center gap-1.5">
            <div className="flex h-5 w-5 items-center justify-center rounded-md bg-ocean-primary text-white">
              <Sparkles className="h-3 w-3" strokeWidth={1.75} />
            </div>

            {/* Workspace Pill Selector */}
            {selectedWorkspace ? (
              <span
                style={{
                  backgroundColor: `${selectedWorkspace.color}1A`,
                  color: selectedWorkspace.color
                }}
                className="inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-[11.5px] font-semibold"
              >
                <WorkspaceIcon iconName={selectedWorkspace.icon} className="h-3 w-3" />
                @{selectedWorkspace.name}
                <button
                  type="button"
                  aria-label="Bỏ chọn workspace"
                  onClick={() => {
                    setSelectedWorkspaceId(null)
                    textareaRef.current?.focus()
                  }}
                  className="rounded-full p-0.5 opacity-75 hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" strokeWidth={2} />
                </button>
              </span>
            ) : (
              <span className="text-[11.5px] font-medium text-ink-secondary">
                Gõ <kbd className="rounded bg-slate-200/70 px-1 py-0.5 text-[10.5px]">@</kbd> chọn
                nhóm việc •{' '}
                <kbd className="rounded bg-slate-200/70 px-1 py-0.5 text-[10.5px]">/raw</kbd> lưu
                riêng tư (không qua AI)
              </span>
            )}

            {/* Explicit No-AI Privacy Badge */}
            {isManualNoAiMode ? (
              <span className="inline-flex items-center gap-1 rounded-pill border border-semantic-warning/35 bg-semantic-warning/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                <ShieldOff className="h-3 w-3 text-semantic-warning" strokeWidth={1.75} />
                Thủ công (không gửi AI)
              </span>
            ) : null}
          </div>

          <div className="app-no-drag flex items-center gap-1">
            <button
              type="button"
              title={isPinned ? 'Bỏ ghim cửa sổ' : 'Ghim để nhập liên tiếp'}
              onClick={() => void togglePinned()}
              className={`flex h-6 w-6 items-center justify-center rounded-control transition ${
                isPinned
                  ? 'bg-ocean-tint text-ocean-primary'
                  : 'text-ink-muted hover:bg-slate-900/5 hover:text-ink-primary'
              }`}
            >
              <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Đóng (Esc)"
              onClick={() => void handleClose()}
              className="flex h-6 w-6 items-center justify-center rounded-control text-ink-muted transition hover:bg-slate-900/5 hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Multiline Input Area */}
        <div className="px-4 py-3">
          <textarea
            ref={textareaRef}
            rows={1}
            disabled={isSubmitting}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value)
              setCursorPos(e.target.selectionStart ?? e.target.value.length)
              setMentionDismissedAt(null)
              if (feedbackBanner) setFeedbackBanner(null)
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={handleKeyDown}
            placeholder="Ghi nhanh công việc tự nhiên... (VD: mai gửi báo giá cho anh Minh, thứ 6 họp team design)"
            className="w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-ink-primary outline-none placeholder:text-ink-muted disabled:opacity-65"
          />

          {/* @workspace Autocomplete Dropdown */}
          {matchingWorkspaces.length > 0 ? (
            <div className="mt-2 max-h-44 overflow-y-auto rounded-control border border-white/85 bg-white/92 p-1 shadow-sm">
              <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                Chọn Workspace (↑↓ &amp; Enter)
              </div>
              {matchingWorkspaces.map((ws, idx) => {
                const active = idx === highlightIndex
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onClick={() => applyWorkspaceMention(ws)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium transition ${
                      active
                        ? 'bg-ocean-tint text-ocean-primary'
                        : 'text-ink-primary hover:bg-slate-100/70'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        style={{
                          backgroundColor: `${ws.color}1A`,
                          color: ws.color
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded-md"
                      >
                        <WorkspaceIcon iconName={ws.icon} className="h-3.5 w-3.5" />
                      </span>
                      <span>{ws.name}</span>
                    </span>

                    {ws.noAi ? (
                      <span className="inline-flex items-center gap-1 rounded-pill bg-semantic-warning/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800">
                        <ShieldOff className="h-2.5 w-2.5 text-semantic-warning" strokeWidth={1.75} />
                        Thủ công (không gửi AI)
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>

        {/* Inline Expanded Ask-Back Dialog (FR-06, 1/2/3 shortcuts, 0ms local resolution) */}
        {activeAskBack ? (
          <AskBackPanel
            compact
            captureId={activeAskBack.captureId}
            draft={activeAskBack.draft}
            workspaces={workspaces}
            onCommitted={({ captureId, taskCount }) => {
              setActiveAskBack(null)
              setRawText('')
              setCursorPos(0)

              if (isPinned) {
                setFeedbackBanner(`Đã lưu ${taskCount} công việc`)
                setUndoCaptureId(captureId)
                undoTimerRef.current = setTimeout(() => {
                  setUndoCaptureId(null)
                }, 10000)
                requestAnimationFrame(() => textareaRef.current?.focus())
              } else {
                void window.taskmate?.hideCaptureWindow()
              }
            }}
            onDefer={() => {
              setActiveAskBack(null)
              setRawText('')
              setCursorPos(0)
              if (isPinned) {
                setFeedbackBanner('Đã giữ bản nháp trong Inbox để trả lời sau')
                requestAnimationFrame(() => textareaRef.current?.focus())
              } else {
                void window.taskmate?.hideCaptureWindow()
              }
            }}
          />
        ) : (
          /* Bottom Status & Action Footer */
          <div className="flex items-center justify-between border-t border-white/65 bg-white/40 px-3.5 py-2 text-[11.5px]">
          <div className="flex items-center gap-2 text-ink-secondary">
            {isSubmitting ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-ocean-primary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                {isManualNoAiMode ? 'Đang lưu thủ công...' : 'Đang phân tích...'}
              </span>
            ) : feedbackBanner ? (
              <span className="inline-flex items-center gap-2 font-medium text-semantic-success">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{feedbackBanner}</span>
                {undoCaptureId ? (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = undoCaptureId
                      setUndoCaptureId(null)
                      void window.taskmate?.undoCapture(targetId).then(() => {
                        setFeedbackBanner('Đã hoàn tác ghi chú vừa lưu')
                      })
                    }}
                    className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[10.5px] font-semibold text-ocean-primary transition hover:bg-ocean-primary hover:text-white"
                  >
                    Hoàn tác
                  </button>
                ) : null}
              </span>
            ) : (
              <span>
                <kbd className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary shadow-sm">
                  Enter
                </kbd>{' '}
                gửi •{' '}
                <kbd className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary shadow-sm">
                  Shift+Enter
                </kbd>{' '}
                xuống dòng •{' '}
                <kbd className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary shadow-sm">
                  Ctrl+M
                </kbd>{' '}
                thu âm •{' '}
                <kbd className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary shadow-sm">
                  Esc
                </kbd>{' '}
                đóng
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isSubmitting || Boolean(selectedWorkspace?.noAi)}
              title={
                isRecording
                  ? 'Dừng ghi âm và phân tích bằng AI (Ctrl+M)'
                  : 'Đọc công việc bằng giọng nói (Ctrl+M)'
              }
              onClick={() => {
                if (isRecording) {
                  stopVoiceRecordingAndSubmit()
                } else {
                  void startVoiceRecording()
                }
              }}
              className={`inline-flex items-center gap-1 rounded-control px-2.5 py-1 text-[12px] font-semibold shadow-sm transition disabled:opacity-45 ${
                isRecording
                  ? 'bg-semantic-danger text-white animate-pulse'
                  : 'border border-slate-300/85 bg-white text-ink-primary hover:border-ocean-primary/50 hover:text-ocean-primary'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span className="tabular-nums">
                    0:{String(recordSeconds).padStart(2, '0')}
                  </span>
                </>
              ) : (
                <Mic className="h-3.5 w-3.5 text-ocean-primary" strokeWidth={1.85} />
              )}
            </button>

            <button
              type="button"
              disabled={!rawText.trim() || isSubmitting || isRecording}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-45"
            >
              <span>{isManualNoAiMode ? 'Lưu thủ công' : 'Ghi nhận'}</span>
              <CornerDownLeft className="h-3 w-3" strokeWidth={2} />
            </button>
          </div>
          </div>
        )}
      </div>
    </div>
  )
}
