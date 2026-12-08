import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, HelpCircle, Loader2, SkipForward, Sparkles } from 'lucide-react'
import type { AiParseOutput } from '@shared/ai-schemas'
import { formatVietnameseDeadline } from '@shared/date-format'
import { FLOATING_DATE_REGEX, type WorkspaceDTO } from '@shared/ipc-schemas'

interface AskBackPanelProps {
  captureId: string
  draft: AiParseOutput
  workspaces: WorkspaceDTO[]
  onCommitted: (info: { captureId: string; taskCount: number; usedAiRefinement: boolean }) => void
  onDefer: () => void
  compact?: boolean
}

interface LocalAnswerState {
  value: string
  fromSuggestion: boolean
}

function formatSuggestionDisplay(raw: string, field: string): string {
  if (field === 'due_date' && FLOATING_DATE_REGEX.test(raw)) {
    return formatVietnameseDeadline(raw, null)?.replace(' (cả ngày)', '') ?? raw
  }
  return raw
}

export function AskBackPanel({
  captureId,
  draft,
  workspaces,
  onCommitted,
  onDefer,
  compact = false
}: AskBackPanelProps) {
  const [answers, setAnswers] = useState<Record<number, LocalAnswerState>>({})
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const eligibleWorkspaces = useMemo(
    () => workspaces.filter((ws) => !ws.noAi && !ws.archived),
    [workspaces]
  )

  // Compute effective suggestions for each question (auto-populate workspaces if field === 'workspace_id')
  const questionSuggestions = useMemo(
    () =>
      draft.questions.map((q) => {
        if (q.suggestions.length > 0) {
          return q.suggestions.slice(0, 4).map((val) => ({
            value: val,
            label: formatSuggestionDisplay(val, q.field)
          }))
        }
        if (q.field === 'workspace_id') {
          return eligibleWorkspaces.slice(0, 3).map((ws) => ({
            value: ws.id,
            label: ws.name
          }))
        }
        return []
      }),
    [draft.questions, eligibleWorkspaces]
  )

  const submitAnswersPayload = useCallback(
    async (answerMap: Record<number, LocalAnswerState>) => {
      if (!window.taskmate || submitting) return
      setSubmitting(true)
      setErrorMsg(null)
      try {
        const formatted = draft.questions.map((_, qIdx) => ({
          questionIndex: qIdx,
          value: answerMap[qIdx]?.value ?? '',
          fromSuggestion: answerMap[qIdx]?.fromSuggestion ?? false
        }))

        const result = await window.taskmate.answerCaptureQuestions({
          captureId,
          answers: formatted
        })

        onCommitted({
          captureId: result.capture.id,
          taskCount: result.createdTasks.length,
          usedAiRefinement: result.usedAiRefinement
        })
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu câu trả lời')
      } finally {
        setSubmitting(false)
      }
    },
    [captureId, draft.questions, onCommitted, submitting]
  )

  const handleSelectSuggestion = useCallback(
    (qIdx: number, value: string) => {
      const nextMap: Record<number, LocalAnswerState> = {
        ...answers,
        [qIdx]: { value, fromSuggestion: true }
      }
      setAnswers(nextMap)

      // 1-click / 1-key 0ms local commit when there is only 1 question!
      if (draft.questions.length === 1) {
        void submitAnswersPayload(nextMap)
      }
    },
    [answers, draft.questions.length, submitAnswersPayload]
  )

  const handleSkipAndSave = async () => {
    if (!window.taskmate || submitting) return
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const result = await window.taskmate.skipCaptureQuestions(captureId)
      onCommitted({
        captureId: result.capture.id,
        taskCount: result.createdTasks.length,
        usedAiRefinement: false
      })
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể bỏ qua và lưu tạm')
    } finally {
      setSubmitting(false)
    }
  }

  // Keyboard shortcuts `1`, `2`, `3` for quick suggestion pills of the first unanswered question
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (submitting) return
      const activeTag = document.activeElement?.tagName.toLowerCase()
      if (activeTag === 'input' || activeTag === 'textarea') return

      if (event.key === '1' || event.key === '2' || event.key === '3') {
        const optionIdx = Number(event.key) - 1
        const targetQuestionIdx = draft.questions.findIndex(
          (_q, idx) => !answers[idx]?.value?.trim()
        )
        const activeQIdx = targetQuestionIdx === -1 ? 0 : targetQuestionIdx
        const suggestions = questionSuggestions[activeQIdx] ?? []
        const picked = suggestions[optionIdx]
        if (picked) {
          event.preventDefault()
          handleSelectSuggestion(activeQIdx, picked.value)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [answers, draft.questions, handleSelectSuggestion, questionSuggestions, submitting])

  const hasAnyAnswer = draft.questions.some((_, idx) => Boolean(answers[idx]?.value?.trim()))

  return (
    <div
      className={`space-y-3 ${
        compact ? 'border-t border-white/75 bg-white/55 px-4 py-3' : 'rounded-control border border-ocean-primary/20 bg-white/80 p-3.5'
      }`}
    >
      {/* Draft Preview Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ocean-primary">
          <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Làm rõ {draft.questions.length} thông tin trước khi lưu</span>
        </div>
        <span className="rounded-pill bg-ocean-tint px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ocean-primary">
          {draft.tasks.length} công việc sẵn sàng
        </span>
      </div>

      {/* Extracted Draft Task Pills */}
      {draft.tasks.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {draft.tasks.map((t, idx) => (
            <span
              key={idx}
              className="inline-flex items-center gap-1 rounded-pill border border-white/90 bg-white/85 px-2.5 py-0.5 text-[11.5px] font-medium text-ink-secondary shadow-sm"
            >
              <Sparkles className="h-2.5 w-2.5 text-ocean-primary" strokeWidth={1.75} />
              <span className="max-w-[220px] truncate">{t.title}</span>
              {t.due_date ? (
                <span className="tabular-nums text-[10.5px] text-ink-muted">
                  • {formatVietnameseDeadline(t.due_date, t.due_time)?.replace(' (cả ngày)', '')}
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {/* Unified Questions List (Max 3) */}
      <div className="space-y-2.5">
        {draft.questions.map((question, qIdx) => {
          const suggestions = questionSuggestions[qIdx] ?? []
          const currentAnswer = answers[qIdx]

          return (
            <div
              key={qIdx}
              className="space-y-2 rounded-control border border-white/90 bg-white/90 p-2.5 shadow-sm"
            >
              <p className="text-[12.5px] font-semibold text-ink-primary">{question.question}</p>

              {/* Quick Suggestion Pills with 1, 2, 3 Keyboard Shortcut Badges */}
              {suggestions.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((opt, optIdx) => {
                    const isPicked =
                      currentAnswer?.fromSuggestion && currentAnswer.value === opt.value
                    return (
                      <button
                        key={`${opt.value}-${optIdx}`}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleSelectSuggestion(qIdx, opt.value)}
                        className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-[12px] font-medium transition ${
                          isPicked
                            ? 'bg-ocean-primary text-white shadow-sm'
                            : 'border border-ocean-primary/25 bg-ocean-tint text-ocean-primary hover:bg-ocean-primary hover:text-white'
                        }`}
                      >
                        {optIdx < 3 ? (
                          <kbd
                            className={`rounded px-1 text-[10px] font-bold tabular-nums ${
                              isPicked
                                ? 'bg-white/25 text-white'
                                : 'bg-white/90 text-ocean-primary'
                            }`}
                          >
                            {optIdx + 1}
                          </kbd>
                        ) : null}
                        <span className="tabular-nums">{opt.label}</span>
                      </button>
                    )
                  })}
                </div>
              ) : null}

              {/* Free-Text Input */}
              <input
                type="text"
                disabled={submitting}
                value={currentAnswer?.fromSuggestion ? '' : (currentAnswer?.value ?? '')}
                onChange={(e) =>
                  setAnswers((prev) => ({
                    ...prev,
                    [qIdx]: { value: e.target.value, fromSuggestion: false }
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void submitAnswersPayload(answers)
                  }
                }}
                placeholder={
                  question.field === 'due_time'
                    ? 'Hoặc nhập giờ khác (VD: 16:30, 2h chiều)...'
                    : question.field === 'due_date'
                      ? 'Hoặc nhập ngày khác (VD: 15/12)...'
                      : 'Nhập câu trả lời của bạn rồi nhấn Enter...'
                }
                className="w-full rounded-control border border-slate-200/85 bg-white px-2.5 py-1.5 text-[12px] text-ink-primary outline-none transition placeholder:text-ink-muted focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint"
              />
            </div>
          )
        })}
      </div>

      {errorMsg ? (
        <p className="text-[11.5px] font-medium text-semantic-danger">{errorMsg}</p>
      ) : null}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSkipAndSave()}
            className="inline-flex items-center gap-1 rounded-control border border-slate-200/90 bg-white/90 px-2.5 py-1.5 text-[11.5px] font-medium text-ink-secondary transition hover:bg-white hover:text-ink-primary disabled:opacity-50"
          >
            <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} />
            Bỏ qua, lưu tạm
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={onDefer}
            className="rounded-control px-2.5 py-1.5 text-[11.5px] font-medium text-ink-muted transition hover:bg-slate-900/5 hover:text-ink-primary"
          >
            Trả lời sau
          </button>
        </div>

        <button
          type="button"
          disabled={submitting || !hasAnyAnswer}
          onClick={() => void submitAnswersPayload(answers)}
          className="inline-flex items-center gap-1.5 rounded-control bg-ocean-primary px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-ocean-hover disabled:opacity-45"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              Đang lưu...
            </>
          ) : (
            <>
              <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
              Xác nhận &amp; Lưu
            </>
          )}
        </button>
      </div>
    </div>
  )
}
