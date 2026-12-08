import { describe, expect, it, vi } from 'vitest'
import { AiTransientNetworkError, type DraftRefinementInput, type TaskParser } from '@main/ai/types'
import { VietnameseRuleTaskParser } from '@main/ai/vietnamese-rule-parser'
import { submitQuickCapture } from '@main/capture/capture-service'
import { InboxAutoRetryQueue } from '@main/capture/inbox-queue'
import {
  answerCaptureQuestions,
  convertCaptureToManualTask,
  deleteInboxCapture,
  skipCaptureQuestionsAndCommit
} from '@main/capture/inbox-service'
import { createDatabaseConnection } from '@main/db/connection'
import { countInboxCaptures, getCaptureById } from '@main/db/repositories/capture-repo'
import { setSetting } from '@main/db/repositories/settings-repo'
import { listTasks } from '@main/db/repositories/task-repo'
import { getDefaultWorkspace } from '@main/db/repositories/workspace-repo'
import { SETTING_KEYS } from '@shared/constants'

const ANCHOR_NOW = new Date('2026-12-08T10:00:00+07:00')

describe('Stage 5 — Ask-Back Flow (0ms Local Resolution), Skip & Save, and Inbox Auto-Retry Queue', () => {
  it('executes Spec Section 5.3 flow: draft_payload -> 0ms suggestion pill click (0 AI calls) -> atomic 3-task commit', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()
    const refineSpy = vi.fn()
    const parserWithSpy: TaskParser = {
      parse: (input) => ruleParser.parse(input),
      refineDraft: refineSpy
    }

    try {
      // Round 1: 3 tasks, 3rd is a meeting missing time -> stored in draft_payload (0 tasks in DB yet!)
      const round1 = await submitQuickCapture(
        ctx,
        {
          rawText: 'mai gửi báo giá cho anh Minh, check lại số liệu Q3 trước, thứ 6 họp team design',
          selectedWorkspaceId: null
        },
        { taskParser: parserWithSpy, now: ANCHOR_NOW }
      )

      expect(round1.mode).toBe('needs_answer')
      expect(round1.capture.status).toBe('needs_answer')
      expect(round1.capture.draftPayload).toBeTruthy()
      expect(round1.draft?.tasks).toHaveLength(3)
      expect(round1.draft?.questions).toHaveLength(1)
      expect(round1.draft?.questions[0]?.field).toBe('due_time')
      expect(round1.draft?.questions[0]?.suggestions).toEqual(['09:00', '14:00', '15:00'])

      // Verify ZERO tasks were prematurely inserted before user answers
      expect(
        listTasks(ctx, {
          view: 'all',
          includeDone: true,
          sortBy: 'deadline',
          todayDate: '2026-12-08'
        })
      ).toHaveLength(0)

      // User clicks suggestion button #2 ("14:00") -> 0ms local resolution, ZERO Gemini calls!
      const committed = await answerCaptureQuestions(
        ctx,
        {
          captureId: round1.capture.id,
          answers: [{ questionIndex: 0, value: '14:00', fromSuggestion: true }]
        },
        { taskParser: parserWithSpy, now: ANCHOR_NOW }
      )

      expect(committed.usedAiRefinement).toBe(false)
      expect(refineSpy).not.toHaveBeenCalled()
      expect(committed.createdTasks).toHaveLength(3)
      expect(committed.capture.status).toBe('parsed')
      expect(committed.capture.draftPayload).toBeNull()
      expect(countInboxCaptures(ctx)).toBe(0)

      const meetingTask = committed.createdTasks.find((t) => /họp/i.test(t.title))
      expect(meetingTask?.dueDate).toBe('2026-12-11')
      expect(meetingTask?.dueTime).toBe('14:00')

      // All 3 tasks share the same source_capture_id for 10s Undo
      expect(
        committed.createdTasks.every((t) => t.sourceCaptureId === round1.capture.id)
      ).toBe(true)
    } finally {
      ctx.close()
    }
  })

  it('asks BOTH recipient and 18:00/06:00 for "gửi demo thuyết trình lúc 6 giờ ngày mai" and resolves locally in 0ms', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()
    const refineSpy = vi.fn()
    const parserWithSpy: TaskParser = {
      parse: (input) => ruleParser.parse(input),
      refineDraft: refineSpy
    }

    try {
      const round1 = await submitQuickCapture(
        ctx,
        {
          rawText: 'gửi demo thuyết trình lúc 6 giờ ngày mai',
          selectedWorkspaceId: null
        },
        { taskParser: parserWithSpy, now: ANCHOR_NOW }
      )

      expect(round1.mode).toBe('needs_answer')
      expect(round1.draft?.tasks).toHaveLength(1)
      expect(round1.draft?.tasks[0]?.due_date).toBe('2026-12-09')
      expect(round1.draft?.tasks[0]?.due_time).toBeNull()

      const timeQIdx = round1.draft?.questions.findIndex((q) => q.field === 'due_time') ?? -1
      const personQIdx =
        round1.draft?.questions.findIndex((q) => q.field === 'target_person') ?? -1

      expect(timeQIdx).toBeGreaterThanOrEqual(0)
      expect(personQIdx).toBeGreaterThanOrEqual(0)
      expect(round1.draft?.questions[timeQIdx]?.suggestions).toEqual(['18:00', '06:00'])

      const committed = await answerCaptureQuestions(
        ctx,
        {
          captureId: round1.capture.id,
          answers: [
            { questionIndex: timeQIdx, value: '18:00', fromSuggestion: true },
            { questionIndex: personQIdx, value: 'Duyên', fromSuggestion: false }
          ]
        },
        { taskParser: parserWithSpy, now: ANCHOR_NOW }
      )

      expect(committed.usedAiRefinement).toBe(false)
      expect(refineSpy).not.toHaveBeenCalled()
      expect(committed.createdTasks).toHaveLength(1)
      expect(committed.createdTasks[0]?.title).toBe('Gửi demo thuyết trình cho Duyên')
      expect(committed.createdTasks[0]?.dueDate).toBe('2026-12-09')
      expect(committed.createdTasks[0]?.dueTime).toBe('18:00')
    } finally {
      ctx.close()
    }
  })

  it('calls refineDraft at most once for complex free-text answers and never creates duplicate tasks', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()
    const refineSpy = vi.fn(async ({ draftPayload }: DraftRefinementInput) => {
      const updated = draftPayload.tasks.map((t) => ({
        ...t,
        due_date: '2026-12-14',
        due_time: '15:30',
        priority: 'high' as const
      }))
      return { tasks: updated, questions: [] }
    })

    const parserWithRefine: TaskParser = {
      parse: (input) => ruleParser.parse(input),
      refineDraft: refineSpy
    }

    try {
      const r1 = await submitQuickCapture(
        ctx,
        { rawText: 'thứ 6 họp với team design', selectedWorkspaceId: null },
        { taskParser: parserWithRefine, now: ANCHOR_NOW }
      )
      expect(r1.mode).toBe('needs_answer')

      const res = await answerCaptureQuestions(
        ctx,
        {
          captureId: r1.capture.id,
          answers: [
            {
              questionIndex: 0,
              value: 'dời sang chiều thứ 2 tuần sau lúc 15:30 và đổi ưu tiên cao',
              fromSuggestion: false
            }
          ]
        },
        { taskParser: parserWithRefine, now: ANCHOR_NOW }
      )

      expect(refineSpy).toHaveBeenCalledTimes(1)
      expect(res.usedAiRefinement).toBe(true)
      expect(res.createdTasks).toHaveLength(1)
      expect(res.createdTasks[0]?.dueDate).toBe('2026-12-14')
      expect(res.createdTasks[0]?.dueTime).toBe('15:30')
      expect(res.createdTasks[0]?.priority).toBe('high')
    } finally {
      ctx.close()
    }
  })

  it('handles "Bỏ qua, lưu tạm" by committing draft in 1 transaction with needs_review=true and default "Cá nhân" workspace', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()

    try {
      const r1 = await submitQuickCapture(
        ctx,
        { rawText: 'gửi cho anh ấy file thiết kế', selectedWorkspaceId: null },
        { taskParser: ruleParser, now: ANCHOR_NOW }
      )
      expect(r1.mode).toBe('needs_answer')

      const skipped = skipCaptureQuestionsAndCommit(ctx, r1.capture.id)
      const defaultWs = getDefaultWorkspace(ctx)

      expect(skipped.createdTasks).toHaveLength(1)
      expect(skipped.createdTasks[0]?.needsReview).toBe(true)
      expect(skipped.createdTasks[0]?.reviewReason).toContain('Chưa làm rõ')
      expect(skipped.createdTasks[0]?.workspaceId).toBe(defaultWs.id)
      expect(skipped.capture.status).toBe('parsed')
      expect(countInboxCaptures(ctx)).toBe(0)
    } finally {
      ctx.close()
    }
  })

  it('supports Inbox manual conversion and deletion for skipped captures', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()

    try {
      const cap1 = await submitQuickCapture(
        ctx,
        { rawText: 'https://docs.google.com/document/d/spec', selectedWorkspaceId: null },
        { taskParser: ruleParser, now: ANCHOR_NOW }
      )
      const cap2 = await submitQuickCapture(
        ctx,
        { rawText: 'ừm', selectedWorkspaceId: null },
        { taskParser: ruleParser, now: ANCHOR_NOW }
      )

      expect(countInboxCaptures(ctx)).toBe(2)

      // Convert bare URL capture into manual task
      const converted = convertCaptureToManualTask(ctx, cap1.capture.id)
      expect(converted.createdTasks).toHaveLength(1)
      expect(converted.createdTasks[0]?.title).toBe('https://docs.google.com/document/d/spec')
      expect(converted.capture.status).toBe('parsed')
      expect(countInboxCaptures(ctx)).toBe(1)

      // Delete "ừm" capture
      deleteInboxCapture(ctx, cap2.capture.id)
      expect(getCaptureById(ctx, cap2.capture.id)).toBeNull()
      expect(countInboxCaptures(ctx)).toBe(0)
    } finally {
      ctx.close()
    }
  })

  it('processes offline -> pending captures via InboxAutoRetryQueue at max 1 req / 2s on reconnect and respects auto_process_inbox setting', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const ruleParser = new VietnameseRuleTaskParser()
    let isOnline = false

    const toggleableParser: TaskParser = {
      parse: async (input) => {
        if (!isOnline) {
          throw new AiTransientNetworkError('Offline - no internet connection')
        }
        return ruleParser.parse(input)
      }
    }

    try {
      // 3 captures created while offline -> all saved safely as `pending` in Inbox
      await submitQuickCapture(
        ctx,
        { rawText: 'mai nộp báo cáo', selectedWorkspaceId: null },
        { taskParser: toggleableParser, now: ANCHOR_NOW }
      )
      await submitQuickCapture(
        ctx,
        { rawText: 'tối nay ôn thi SWE', selectedWorkspaceId: null },
        { taskParser: toggleableParser, now: ANCHOR_NOW }
      )
      await submitQuickCapture(
        ctx,
        { rawText: 'cuối tháng nộp học phí', selectedWorkspaceId: null },
        { taskParser: toggleableParser, now: ANCHOR_NOW }
      )

      expect(countInboxCaptures(ctx)).toBe(3)

      const sleepIntervals: number[] = []
      const queue = new InboxAutoRetryQueue({
        dbCtx: ctx,
        taskParser: toggleableParser,
        minIntervalMs: 2000,
        sleepFn: async (ms) => {
          sleepIntervals.push(ms)
        },
        now: () => ANCHOR_NOW
      })

      // If disabled in Settings, queue does nothing
      isOnline = true
      setSetting(ctx, SETTING_KEYS.AUTO_PROCESS_INBOX, 'false')
      const disabledRun = await queue.processPendingQueue()
      expect(disabledRun.processed).toBe(0)
      expect(countInboxCaptures(ctx)).toBe(3)

      // Enable auto-process and trigger reconnect run
      setSetting(ctx, SETTING_KEYS.AUTO_PROCESS_INBOX, 'true')
      const onlineRun = await queue.processPendingQueue()

      expect(onlineRun.processed).toBe(3)
      expect(onlineRun.succeeded).toBe(3)
      expect(onlineRun.stoppedDueToNetwork).toBe(false)
      // Rate-limited strictly at 2000ms between consecutive requests (2 sleeps for 3 items)
      expect(sleepIntervals).toEqual([2000, 2000])
      expect(countInboxCaptures(ctx)).toBe(0)

      const committedTasks = listTasks(ctx, {
        view: 'all',
        includeDone: false,
        sortBy: 'deadline',
        todayDate: '2026-12-08'
      })
      expect(committedTasks).toHaveLength(3)
    } finally {
      ctx.close()
    }
  })
})
