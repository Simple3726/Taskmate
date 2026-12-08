import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GeminiTaskParser } from '@main/ai/gemini-parser'
import { buildDynamicTaskParserPrompt } from '@main/ai/prompt'
import type { TaskParser } from '@main/ai/types'
import { VietnameseRuleTaskParser } from '@main/ai/vietnamese-rule-parser'
import { submitQuickCapture } from '@main/capture/capture-service'
import { createDatabaseConnection } from '@main/db/connection'
import { listAiRunsForCapture, purgeExpiredAiRuns } from '@main/db/repositories/ai-run-repo'
import { getCaptureById } from '@main/db/repositories/capture-repo'
import { listTasks, undoCaptureTasks } from '@main/db/repositories/task-repo'
import { createWorkspace } from '@main/db/repositories/workspace-repo'
import { loadLocalDotEnv } from '@main/env-loader'
import { DpapiSecretStore } from '@main/secrets/secret-store'

loadLocalDotEnv()

// Anchor clock per Spec v1.1 Section 11: Tuesday, 08/12/2026, 10:00 (UTC+7)
const ANCHOR_NOW = new Date('2026-12-08T10:00:00+07:00')

interface CanonicalEvaluationCase {
  id: number
  note: string
  check: (result: Awaited<ReturnType<typeof submitQuickCapture>>) => boolean
}

const CANONICAL_14_VIETNAMESE_CASES: CanonicalEvaluationCase[] = [
  {
    id: 1,
    note: 'mai nộp báo cáo',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-09' &&
      r.createdTasks[0]?.dueTime === null
  },
  {
    id: 2,
    note: 'tối nay ôn thi SWE',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-08' &&
      r.createdTasks[0]?.dueTime === '19:00'
  },
  {
    id: 3,
    note: 'thứ 6 họp với team design',
    check: (r) =>
      r.mode === 'needs_answer' &&
      r.createdTasks.length === 0 &&
      r.draft !== null &&
      r.draft.tasks.length === 1 &&
      r.draft.tasks[0]?.is_event === true &&
      r.draft.tasks[0]?.due_date === '2026-12-11' &&
      r.draft.tasks[0]?.due_time === null &&
      r.draft.questions.some((q) => q.field === 'due_time')
  },
  {
    id: 4,
    note: 'thứ 6 tuần sau 3h chiều gặp thầy',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-18' &&
      r.createdTasks[0]?.dueTime === '15:00'
  },
  {
    id: 5,
    note: 'đầu tuần sau deploy bản beta',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-14' &&
      r.createdTasks[0]?.dueTime === null
  },
  {
    id: 6,
    note: 'cuối tháng nộp học phí',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-31' &&
      r.createdTasks[0]?.dueTime === null
  },
  {
    id: 7,
    note: 'thứ 2 nộp bài',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2026-12-14' &&
      r.createdTasks[0]?.dueTime === null
  },
  {
    id: 8,
    note: '5/1 đăng ký môn kỳ mới',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.dueDate === '2027-01-05' &&
      r.createdTasks[0]?.dueTime === null
  },
  {
    id: 9,
    note: '5/12 nộp bài tập lớn',
    check: (r) =>
      r.mode === 'needs_answer' &&
      r.createdTasks.length === 0 &&
      Boolean(r.draft?.questions.some((q) => q.field === 'due_date'))
  },
  {
    id: 10,
    note: 'gửi cho anh ấy file thiết kế',
    check: (r) =>
      r.mode === 'needs_answer' &&
      r.createdTasks.length === 0 &&
      Boolean(r.draft?.questions.some((q) => q.field === 'target_person'))
  },
  {
    id: 11,
    note: 'mai, thứ 6 họp',
    check: (r) =>
      r.mode === 'needs_answer' &&
      r.createdTasks.length === 0 &&
      Boolean(r.draft?.questions.some((q) => q.field === 'due_date'))
  },
  {
    id: 12,
    note: 'mua sữa, giặt đồ, gọi mẹ',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 3 &&
      r.createdTasks.every((t) => t.dueDate === null && t.dueTime === null)
  },
  {
    id: 13,
    note: 'gấp: fix bug login trước khi demo',
    check: (r) =>
      r.mode === 'ai_parsed' &&
      r.createdTasks.length === 1 &&
      r.createdTasks[0]?.priority === 'high'
  },
  {
    id: 14,
    note: 'https://docs.google.com/abc',
    check: (r) =>
      r.mode === 'skipped_inbox' &&
      r.createdTasks.length === 0 &&
      r.capture.status === 'skipped'
  }
]

async function runCanonical14Suite(parserFactory: (ctx: ReturnType<typeof createDatabaseConnection>) => TaskParser) {
  const ctx = createDatabaseConnection(':memory:')
  try {
    createWorkspace(ctx, {
      name: 'Học tập SWE',
      color: '#6366F1',
      icon: 'graduation-cap',
      context: 'Môn SWE, bài tập lớn, đăng ký môn, gặp thầy',
      noAi: false
    })

    const parser = parserFactory(ctx)
    let passed = 0
    const failedNotes: string[] = []

    for (const tc of CANONICAL_14_VIETNAMESE_CASES) {
      const res = await submitQuickCapture(
        ctx,
        { rawText: tc.note, selectedWorkspaceId: null },
        { taskParser: parser, now: ANCHOR_NOW }
      )
      if (tc.check(res)) {
        passed++
      } else {
        failedNotes.push(`#${tc.id} "${tc.note}" -> mode=${res.mode}`)
      }
    }

    // Also verify "ừm" variant of Case 14 routes to skipped
    const fillerRes = await submitQuickCapture(
      ctx,
      { rawText: 'ừm', selectedWorkspaceId: null },
      { taskParser: parser, now: ANCHOR_NOW }
    )
    expect(fillerRes.mode).toBe('skipped_inbox')
    expect(fillerRes.capture.status).toBe('skipped')

    return { passed, total: CANONICAL_14_VIETNAMESE_CASES.length, failedNotes }
  } finally {
    ctx.close()
  }
}

describe('Stage 4 — Vietnamese AI TaskParser, 14 Canonical Test Cases, Resilience & Atomic Undo', () => {
  it('passes >= 90% (14/14 = 100%) of the canonical Vietnamese test suite anchored at 08/12/2026 10:00', async () => {
    const summary = await runCanonical14Suite(() => new VietnameseRuleTaskParser())
    expect(summary.failedNotes).toEqual([])
    expect(summary.passed / summary.total).toBeGreaterThanOrEqual(0.9)
    expect(summary.passed).toBe(14)
  })

  it('excludes no_ai workspaces from dynamic Gemini prompt and injects 21-day Vietnamese calendar', () => {
    const prompt = buildDynamicTaskParserPrompt({
      captureId: 'cap-1',
      rawNote: 'thứ 6 tuần sau 3h chiều gặp thầy',
      now: ANCHOR_NOW,
      eligibleWorkspaces: [
        { id: 'ws-1', name: 'Cá nhân', context: 'Đời sống' },
        { id: 'ws-2', name: 'Đồ án SWE', context: 'SE104' }
      ]
    })

    expect(prompt).toContain('2026-12-08')
    expect(prompt).toContain('2026-12-18: Thứ 6 (tuần sau)')
    expect(prompt).toContain('Đồ án SWE')
  })

  it('GeminiTaskParser retries HTTP 429 with exponential backoff (up to 3 retries) and logs ai_runs', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const backoffDelays: number[] = []
    let callCount = 0

    try {
      const geminiParser = new GeminiTaskParser({
        dbCtx: ctx,
        getApiKey: () => 'test-key-not-logged',
        baseBackoffMs: 10,
        sleepFn: async (ms) => {
          backoffDelays.push(ms)
        },
        transportFn: async () => {
          callCount++
          if (callCount <= 2) {
            const err = new Error('Resource exhausted') as Error & { status?: number }
            err.status = 429
            throw err
          }
          return JSON.stringify({
            tasks: [
              {
                title: 'Ôn thi SWE',
                description: '',
                due_date: '2026-12-08',
                due_time: '19:00',
                duration_minutes: 90,
                priority: 'medium',
                workspace_id: null,
                tags: ['SWE'],
                subtasks: [],
                is_event: false,
                confidence: 0.52,
                review_reason: null
              }
            ],
            questions: []
          })
        }
      })

      const res = await submitQuickCapture(
        ctx,
        { rawText: 'tối nay ôn thi SWE', selectedWorkspaceId: null },
        { taskParser: geminiParser, now: ANCHOR_NOW }
      )

      expect(callCount).toBe(3)
      expect(backoffDelays).toEqual([10, 20])
      expect(res.mode).toBe('ai_parsed')
      expect(res.createdTasks).toHaveLength(1)
      // confidence 0.52 < 0.6 threshold -> automatically flagged needsReview = true!
      expect(res.createdTasks[0]?.needsReview).toBe(true)
      expect(res.createdTasks[0]?.reviewReason).toBeTruthy()

      const runs = listAiRunsForCapture(ctx, res.capture.id)
      expect(runs).toHaveLength(3)
      expect(runs.some((r) => r.inputJson.includes('test-key-not-logged'))).toBe(false)

      // Test 30-day retention purge on ai_runs
      const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()
      ctx.sqlite.prepare('UPDATE ai_runs SET created_at = ?').run(oldDate)
      expect(purgeExpiredAiRuns(ctx, 30)).toBe(3)
    } finally {
      ctx.close()
    }
  })

  it('GeminiTaskParser retries malformed schema once then marks capture as failed; timeouts stay pending', async () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      let malformedCalls = 0
      const malformedParser = new GeminiTaskParser({
        dbCtx: ctx,
        getApiKey: () => 'test-key',
        transportFn: async () => {
          malformedCalls++
          return '{"invalid_json_schema": true}'
        }
      })

      const failedRes = await submitQuickCapture(
        ctx,
        { rawText: 'mai nộp báo cáo', selectedWorkspaceId: null },
        { taskParser: malformedParser, now: ANCHOR_NOW }
      )

      // 1 initial attempt + 1 schema retry = 2 calls, then status = 'failed'
      expect(malformedCalls).toBe(2)
      expect(failedRes.mode).toBe('failed_inbox')
      expect(getCaptureById(ctx, failedRes.capture.id)?.status).toBe('failed')

      // 20s timeout / AbortSignal -> status = 'pending' in Inbox
      const timeoutParser = new GeminiTaskParser({
        dbCtx: ctx,
        getApiKey: () => 'test-key',
        timeoutMs: 25,
        transportFn: ({ abortSignal }) =>
          new Promise((_resolve, reject) => {
            abortSignal.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted')
              abortErr.name = 'AbortError'
              reject(abortErr)
            })
          })
      })

      const pendingRes = await submitQuickCapture(
        ctx,
        { rawText: 'cuối tháng nộp học phí', selectedWorkspaceId: null },
        { taskParser: timeoutParser, now: ANCHOR_NOW }
      )

      expect(pendingRes.mode).toBe('queued_inbox')
      expect(getCaptureById(ctx, pendingRes.capture.id)?.status).toBe('pending')
    } finally {
      ctx.close()
    }
  })

  it('commits multi-task captures in 1 transaction and reverts all tasks atomically via 10s Undo', async () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      const res = await submitQuickCapture(
        ctx,
        { rawText: 'mua sữa, giặt đồ, gọi mẹ', selectedWorkspaceId: null },
        { taskParser: new VietnameseRuleTaskParser(), now: ANCHOR_NOW }
      )

      expect(res.mode).toBe('ai_parsed')
      expect(res.createdTasks).toHaveLength(3)
      expect(
        listTasks(ctx, {
          view: 'all',
          includeDone: false,
          sortBy: 'deadline',
          todayDate: '2026-12-08'
        })
      ).toHaveLength(3)

      const deletedCount = undoCaptureTasks(ctx, res.capture.id)
      expect(deletedCount).toBe(3)
      expect(
        listTasks(ctx, {
          view: 'all',
          includeDone: false,
          sortBy: 'deadline',
          todayDate: '2026-12-08'
        })
      ).toHaveLength(0)
      expect(getCaptureById(ctx, res.capture.id)).toBeNull()
    } finally {
      ctx.close()
    }
  })

  it('encrypts secrets via Windows DPAPI wrapper without writing plaintext to disk', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'taskmate-dpapi-'))
    const secretFile = join(tempDir, 'secrets.enc.json')

    try {
      const mockDpapi = {
        isEncryptionAvailable: () => true,
        encryptString: (plain: string) =>
          Buffer.from(plain.split('').reverse().join(''), 'utf-8'),
        decryptString: (buf: Buffer) => buf.toString('utf-8').split('').reverse().join('')
      }

      const store = new DpapiSecretStore(secretFile, mockDpapi)
      store.setSecret('gemini_api_key', 'AIzaSySecretKey12345')

      const rawDiskText = readFileSync(secretFile, 'utf-8')
      expect(rawDiskText).not.toContain('AIzaSySecretKey12345')
      expect(store.getSecret('gemini_api_key')).toBe('AIzaSySecretKey12345')

      store.deleteSecret('gemini_api_key')
      expect(store.hasSecret('gemini_api_key')).toBe(false)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  describe.runIf(
    Boolean(process.env['GEMINI_API_KEY']) && process.env['RUN_LIVE_GEMINI_EVAL'] === '1'
  )(
    'Live Gemini Flash API Evaluation (14 Canonical Vietnamese Cases)',
    () => {
      it(
        'passes >= 90% of the 14 canonical Vietnamese test cases against live Gemini API',
        async () => {
          const summary = await runCanonical14Suite(
            (ctx) =>
              new GeminiTaskParser({
                dbCtx: ctx,
                getApiKey: () => process.env['GEMINI_API_KEY'] ?? null
              })
          )
          console.log(
            `[Live Gemini Eval] Passed ${summary.passed}/${summary.total}`,
            summary.failedNotes
          )
          expect(summary.passed / summary.total).toBeGreaterThanOrEqual(0.9)
        },
        120_000
      )
    }
  )
})
