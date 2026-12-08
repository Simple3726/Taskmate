import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SETTING_KEYS } from '@shared/constants'
import {
  analyzeWorkloadInsights,
  computeVietnameseTitleSimilarity,
  findDuplicateCandidatesForTitle
} from '@shared/workload-analyzer'
import {
  commitExtractedActionItems,
  extractActionItemsFromDocument
} from '@main/ai/action-extractor'
import { runNaturalLanguageSearch } from '@main/ai/nl-search'
import { generateTaskBreakdown } from '@main/ai/task-breakdown'
import { submitVoiceCapture } from '@main/ai/voice-parser'
import { generateWeeklyReview, rescheduleTasksBatch } from '@main/ai/weekly-review'
import { resolveEffectiveGoogleOAuthClient } from '@main/calendar/calendar-sync'
import { createDatabaseConnection, type DatabaseContext } from '@main/db/connection'
import { createCaptureRecord, getCaptureById } from '@main/db/repositories/capture-repo'
import { setSetting } from '@main/db/repositories/settings-repo'
import { createTask, getTaskById, updateTask } from '@main/db/repositories/task-repo'
import { createWorkspace } from '@main/db/repositories/workspace-repo'
import { DpapiSecretStore, type EncryptionBackend } from '@main/secrets/secret-store'

function createMockDpapi(): EncryptionBackend {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`dpapi:${plain}`, 'utf-8'),
    decryptString: (buf) => buf.toString('utf-8').replace(/^dpapi:/, '')
  }
}

describe('Taskmate v0.3 Features (FR-11b, FR-15..FR-20)', () => {
  let tempDir: string
  let ctx: DatabaseContext
  let secretStore: DpapiSecretStore

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'taskmate-v03-test-'))
    ctx = createDatabaseConnection(join(tempDir, 'taskmate.db'), {
      backupDir: join(tempDir, 'backups')
    })
    secretStore = new DpapiSecretStore(join(tempDir, 'secrets.enc.json'), createMockDpapi())
  })

  afterEach(() => {
    ctx.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('FR-11b: resolves built-in OAuth client by default and allows custom override', () => {
    const prevId = process.env['GOOGLE_OAUTH_CLIENT_ID']
    const prevSecret = process.env['GOOGLE_OAUTH_CLIENT_SECRET']
    try {
      process.env['GOOGLE_OAUTH_CLIENT_ID'] = 'builtin-id.apps.googleusercontent.com'
      process.env['GOOGLE_OAUTH_CLIENT_SECRET'] = 'GOCSPX-builtin'

      const builtinResolved = resolveEffectiveGoogleOAuthClient(ctx, secretStore)
      expect(builtinResolved.hasBuiltinOAuthClient).toBe(true)
      expect(builtinResolved.usingCustomClient).toBe(false)
      expect(builtinResolved.clientId).toBe('builtin-id.apps.googleusercontent.com')
      expect(builtinResolved.clientSecret).toBe('GOCSPX-builtin')

      // Custom override takes precedence
      setSetting(
        ctx,
        SETTING_KEYS.GOOGLE_OAUTH_CLIENT_ID,
        'custom-id.apps.googleusercontent.com'
      )
      secretStore.setSecret('google_oauth_client_secret', 'GOCSPX-custom')

      const customResolved = resolveEffectiveGoogleOAuthClient(ctx, secretStore)
      expect(customResolved.usingCustomClient).toBe(true)
      expect(customResolved.clientId).toBe('custom-id.apps.googleusercontent.com')
      expect(customResolved.clientSecret).toBe('GOCSPX-custom')
    } finally {
      if (prevId === undefined) delete process.env['GOOGLE_OAUTH_CLIENT_ID']
      else process.env['GOOGLE_OAUTH_CLIENT_ID'] = prevId
      if (prevSecret === undefined) delete process.env['GOOGLE_OAUTH_CLIENT_SECRET']
      else process.env['GOOGLE_OAUTH_CLIENT_SECRET'] = prevSecret
    }
  })

  it('FR-15: transcribes audio into captures, commits parsed tasks atomically, and blocks no_ai workspaces', async () => {
    const privateWs = createWorkspace(ctx, {
      name: 'Bí mật',
      color: '#EF4444',
      icon: 'shield',
      context: '',
      noAi: true
    })

    // Privacy gate: strictly rejects voice upload for no_ai workspace
    await expect(
      submitVoiceCapture(
        ctx,
        {
          audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
          mimeType: 'audio/webm',
          selectedWorkspaceId: privateWs.id
        },
        { apiKey: 'mock-key' }
      )
    ).rejects.toThrow(/không gửi AI/i)

    // Normal voice capture -> transcript stored in captures + task committed
    const res = await submitVoiceCapture(
      ctx,
      {
        audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
        mimeType: 'audio/webm',
        selectedWorkspaceId: null
      },
      {
        apiKey: 'mock-key',
        now: new Date('2026-12-09T09:00:00+07:00'),
        voiceTransportFn: async () =>
          JSON.stringify({
            transcript: 'Chiều mai 3 giờ gửi slide báo cáo cho thầy Hùng',
            tasks: [
              {
                title: 'Gửi slide báo cáo cho thầy Hùng',
                description: '',
                due_date: '2026-12-10',
                due_time: '15:00',
                duration_minutes: 30,
                priority: 'medium',
                workspace_id: null,
                tags: ['báo cáo'],
                subtasks: [],
                is_event: false,
                confidence: 0.94,
                review_reason: null
              }
            ],
            questions: []
          })
      }
    )

    expect(res.mode).toBe('ai_parsed')
    expect(res.transcript).toContain('thầy Hùng')
    expect(res.createdTasks).toHaveLength(1)
    expect(getCaptureById(ctx, res.capture.id)?.rawText).toBe(
      'Chiều mai 3 giờ gửi slide báo cáo cho thầy Hùng'
    )
  })

  it('FR-16: breaks down large tasks into selectable subtasks and blocks no_ai workspaces', async () => {
    const privateWs = createWorkspace(ctx, {
      name: 'Nội bộ',
      color: '#64748B',
      icon: 'shield',
      context: '',
      noAi: true
    })
    const privateTask = createTask(ctx, {
      title: 'Kiểm toán bảng lương',
      workspaceId: privateWs.id
    })
    await expect(
      generateTaskBreakdown(ctx, privateTask.id, { apiKey: 'mock-key' })
    ).rejects.toThrow(/no_ai/)

    const task = createTask(ctx, {
      title: 'Hoàn thiện báo cáo đồ án tốt nghiệp',
      durationMinutes: 180
    })
    const res = await generateTaskBreakdown(ctx, task.id, {
      apiKey: 'mock-key',
      aiTransportFn: async () =>
        JSON.stringify({
          subtasks: [
            { title: 'Rà soát chương 1 và chương 2', estimated_minutes: 45 },
            { title: 'Vẽ lại sơ đồ kiến trúc hệ thống', estimated_minutes: 60 },
            { title: 'Chạy thử demo và xuất file PDF nộp', estimated_minutes: 45 }
          ]
        })
    })
    expect(res.source).toBe('ai')
    expect(res.subtasks).toHaveLength(3)
    expect(res.subtasks[1]?.estimatedMinutes).toBe(60)
  })

  it('FR-17: extracts action items from meeting minutes/email and commits selected items in 1 transaction', async () => {
    const extracted = await extractActionItemsFromDocument(
      ctx,
      {
        documentText:
          'Biên bản họp sprint 4:\n- Anh Minh cần hoàn thành API thanh toán trước thứ 6.\n- Bạn Duyên gửi lại bản thiết kế Figma tối nay.',
        sourceLabel: 'Biên bản họp',
        workspaceId: null
      },
      {
        apiKey: 'mock-key',
        now: new Date('2026-12-09T09:00:00+07:00'),
        aiTransportFn: async () =>
          JSON.stringify({
            summary: 'Cuộc họp Sprint 4 giao 2 đầu việc chính.',
            items: [
              {
                title: 'Hoàn thành API thanh toán',
                description: 'Phụ trách: anh Minh (Biên bản Sprint 4)',
                due_date: '2026-12-11',
                due_time: null,
                duration_minutes: 120,
                priority: 'high',
                workspace_id: null,
                tags: ['sprint4']
              },
              {
                title: 'Gửi bản thiết kế Figma',
                description: 'Phụ trách: Duyên',
                due_date: '2026-12-09',
                due_time: '19:00',
                duration_minutes: 30,
                priority: 'medium',
                workspace_id: null,
                tags: ['design']
              }
            ]
          })
      }
    )

    expect(extracted.source).toBe('ai')
    expect(extracted.items).toHaveLength(2)

    const committed = commitExtractedActionItems(ctx, {
      captureId: extracted.captureId,
      items: [extracted.items[0]!]
    })
    expect(committed).toHaveLength(1)
    expect(committed[0]?.title).toBe('Hoàn thành API thanh toán')
    expect(committed[0]?.sourceCaptureId).toBe(extracted.captureId)
  })

  it('FR-18: generates Weekly Review stats, protects no_ai privacy, and supports batch rescheduling', async () => {
    setSetting(ctx, SETTING_KEYS.TIMEZONE, 'Asia/Ho_Chi_Minh')
    const privateWs = createWorkspace(ctx, {
      name: 'Mật',
      color: '#EF4444',
      icon: 'shield',
      context: '',
      noAi: true
    })

    const doneTask = createTask(ctx, { title: 'Nộp bài lab 1', dueDate: '2026-12-07' })
    updateTask(ctx, { id: doneTask.id, status: 'done' })

    const overdueTask = createTask(ctx, { title: 'Chưa nộp hóa đơn', dueDate: '2026-12-06' })
    createTask(ctx, {
      title: 'Tài liệu nội bộ tuyệt mật',
      workspaceId: privateWs.id,
      dueDate: '2026-12-09'
    })

    let promptSent = ''
    const review = await generateWeeklyReview(ctx, {
      apiKey: 'mock-key',
      now: new Date('2026-12-09T09:00:00+07:00'),
      aiSummarizer: async ({ prompt }) => {
        promptSent = prompt
        return 'Tuần qua bạn đã hoàn thành tốt bài lab 1. Hãy ưu tiên xử lý hóa đơn quá hạn trong hôm nay.'
      }
    })

    expect(review.stats.completedLast7Days).toBe(1)
    expect(review.stats.overdueCount).toBe(1)
    expect(promptSent).toContain('Chưa nộp hóa đơn')
    expect(promptSent).not.toContain('Tài liệu nội bộ tuyệt mật')

    // Batch reschedule overdue task to today
    const moved = rescheduleTasksBatch(ctx, [overdueTask.id], '2026-12-09')
    expect(moved).toHaveLength(1)
    expect(getTaskById(ctx, overdueTask.id)?.dueDate).toBe('2026-12-09')
  })

  it('FR-19: detects Vietnamese duplicate task titles and overloaded deadline days (>=6 tasks or >480m)', () => {
    expect(
      computeVietnameseTitleSimilarity(
        'Gửi báo giá dự án cho anh Minh',
        'Gửi báo giá dự án cho anh Minh gấp'
      )
    ).toBeGreaterThanOrEqual(0.72)

    const t1 = createTask(ctx, {
      title: 'Gửi báo giá dự án cho anh Minh',
      dueDate: '2026-12-10',
      durationMinutes: 120
    })
    for (let i = 0; i < 5; i++) {
      createTask(ctx, {
        title: `Hạng mục công việc độc lập số ${i + 1}`,
        dueDate: '2026-12-10',
        durationMinutes: 90
      })
    }

    const allOpen = [
      t1,
      ...ctx.sqlite
        .prepare<[string], { id: string }>('SELECT id FROM tasks WHERE id != ?')
        .all(t1.id)
        .map((r) => getTaskById(ctx, r.id)!)
    ]

    const dups = findDuplicateCandidatesForTitle('Gửi báo giá dự án cho anh Minh nhé', allOpen, {
      workspaceId: t1.workspaceId
    })
    expect(dups.length).toBeGreaterThanOrEqual(1)
    expect(dups[0]?.taskId).toBe(t1.id)

    const insights = analyzeWorkloadInsights(allOpen, { todayDate: '2026-12-09' })
    expect(insights.overloadedDays).toHaveLength(1)
    expect(insights.overloadedDays[0]?.date).toBe('2026-12-10')
    expect(insights.overloadedDays[0]?.taskCount).toBe(6)
    expect(insights.overloadedDays[0]?.totalMinutes).toBe(570)
  })

  it('FR-20: performs hybrid Vietnamese Natural Language Search locally across tasks and raw captures', async () => {
    setSetting(ctx, SETTING_KEYS.TIMEZONE, 'Asia/Ho_Chi_Minh')
    const sweWs = createWorkspace(ctx, {
      name: 'Môn SWE',
      color: '#6366F1',
      icon: 'graduation-cap',
      context: '',
      noAi: false
    })

    createTask(ctx, {
      title: 'Ôn thi cuối kỳ SWE cùng anh Minh',
      workspaceId: sweWs.id,
      dueDate: '2026-12-15',
      priority: 'high'
    })
    createTask(ctx, {
      title: 'Mua đồ siêu thị',
      dueDate: '2026-12-10',
      priority: 'low'
    })
    createCaptureRecord(ctx, {
      rawText: 'Ghi chú buổi họp nhóm SWE với anh Minh về phần kiến trúc',
      status: 'parsed'
    })

    // Local offline NL parser works without API key too
    const offlineSearch = await runNaturalLanguageSearch(
      ctx,
      'tuần sau có việc gấp nào liên quan anh Minh?',
      {
        apiKey: null,
        now: new Date('2026-12-09T09:00:00+07:00')
      }
    )
    expect(offlineSearch.source).toBe('local_parser')
    expect(offlineSearch.tasks).toHaveLength(1)
    expect(offlineSearch.tasks[0]?.title).toContain('anh Minh')
    expect(offlineSearch.captures).toHaveLength(1)
    expect(offlineSearch.chips.length).toBeGreaterThan(0)
  })
})
