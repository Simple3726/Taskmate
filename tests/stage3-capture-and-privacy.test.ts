import { describe, expect, it, vi } from 'vitest'
import type { TaskParser } from '@main/ai/types'
import { submitQuickCapture } from '@main/capture/capture-service'
import { parseCaptureSyntax } from '@main/capture/syntax-parser'
import { createDatabaseConnection } from '@main/db/connection'
import { countInboxCaptures, listInboxCaptures } from '@main/db/repositories/capture-repo'
import { getViewCounts, listTasks } from '@main/db/repositories/task-repo'
import { createWorkspace, listWorkspaces } from '@main/db/repositories/workspace-repo'
import { createOceanTrayPngBuffer } from '@main/tray-icon'

describe('Stage 3 — Quick-Capture Syntax, Privacy Gates (/raw, !, no_ai), Write-Before-AI & Tray Icon', () => {
  it('parses /raw, !, and multi-word Vietnamese @workspace syntax accurately', () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      createWorkspace(ctx, {
        name: 'Đồ án',
        color: '#6366F1',
        icon: 'book-open',
        context: '',
        noAi: false
      })
      const sweWs = createWorkspace(ctx, {
        name: 'Đồ án SWE',
        color: '#007AFF',
        icon: 'code-2',
        context: 'SE104',
        noAi: false
      })

      const workspaces = listWorkspaces(ctx)

      // Longest workspace name wins ("@Đồ án SWE" over "@Đồ án")
      const p1 = parseCaptureSyntax('@Đồ án SWE nộp slide báo cáo nhóm', workspaces)
      expect(p1.isForceRaw).toBe(false)
      expect(p1.matchedWorkspace?.id).toBe(sweWs.id)
      expect(p1.cleanedText).toBe('nộp slide báo cáo nhóm')

      // Combined /raw + @workspace
      const p2 = parseCaptureSyntax('/raw @Đồ án SWE Chốt ERD cuối tuần', workspaces)
      expect(p2.isForceRaw).toBe(true)
      expect(p2.matchedWorkspace?.id).toBe(sweWs.id)
      expect(p2.cleanedText).toBe('Chốt ERD cuối tuần')

      // Combined @workspace + !
      const p3 = parseCaptureSyntax('@Cá_nhân ! Đổi mật khẩu tài khoản', workspaces)
      expect(p3.isForceRaw).toBe(true)
      expect(p3.matchedWorkspace?.name).toBe('Cá nhân')
      expect(p3.cleanedText).toBe('Đổi mật khẩu tài khoản')
    } finally {
      ctx.close()
    }
  })

  it('STRICT PRIVACY GATE: never invokes AI handler on /raw, !, or no_ai workspaces and creates manual tasks atomically', async () => {
    const ctx = createDatabaseConnection(':memory:')
    const aiSpy = vi.fn()
    const mockTaskParser: TaskParser = {
      parse: aiSpy
    }

    try {
      const privateWs = createWorkspace(ctx, {
        name: 'Tài chính riêng',
        color: '#F59E0B',
        icon: 'shield',
        context: 'Sao kê và ngân hàng',
        noAi: true
      })

      // Case 1: /raw prefix
      const r1 = await submitQuickCapture(
        ctx,
        { rawText: '/raw Mua ổ cứng backup dữ liệu', selectedWorkspaceId: null },
        { taskParser: mockTaskParser }
      )
      expect(r1.bypassedAi).toBe(true)
      expect(r1.bypassReason).toBe('raw_prefix')
      expect(r1.mode).toBe('manual_created')
      expect(r1.createdTasks).toHaveLength(1)
      expect(r1.createdTasks[0]?.title).toBe('Mua ổ cứng backup dữ liệu')
      expect(r1.createdTasks[0]?.sourceCaptureId).toBe(r1.capture.id)

      // Case 2: ! prefix with multiline description
      const r2 = await submitQuickCapture(
        ctx,
        {
          rawText: '! Kiểm tra PR bảo mật\nhttps://github.com/taskmate/app/pull/99',
          selectedWorkspaceId: null
        },
        { taskParser: mockTaskParser }
      )
      expect(r2.bypassedAi).toBe(true)
      expect(r2.bypassReason).toBe('raw_prefix')
      expect(r2.createdTasks[0]?.title).toBe('Kiểm tra PR bảo mật')
      expect(r2.createdTasks[0]?.description).toBe('https://github.com/taskmate/app/pull/99')

      // Case 3: Pre-selected no_ai workspace via UI dropdown
      const r3 = await submitQuickCapture(
        ctx,
        {
          rawText: 'Thanh toán hóa đơn thẻ tín dụng ngày 15',
          selectedWorkspaceId: privateWs.id
        },
        { taskParser: mockTaskParser }
      )
      expect(r3.bypassedAi).toBe(true)
      expect(r3.bypassReason).toBe('workspace_no_ai')
      expect(r3.createdTasks[0]?.workspaceId).toBe(privateWs.id)

      // Case 4: Inline @workspace targeting a no_ai workspace
      const r4 = await submitQuickCapture(
        ctx,
        {
          rawText: '@Tài chính riêng Kiểm tra sổ tiết kiệm cuối năm',
          selectedWorkspaceId: null
        },
        { taskParser: mockTaskParser }
      )
      expect(r4.bypassedAi).toBe(true)
      expect(r4.bypassReason).toBe('workspace_no_ai')
      expect(r4.createdTasks[0]?.workspaceId).toBe(privateWs.id)
      expect(r4.createdTasks[0]?.title).toBe('Kiểm tra sổ tiết kiệm cuối năm')

      // ZERO calls to AI across all 4 privacy-gated captures!
      expect(aiSpy).not.toHaveBeenCalled()

      const allTasks = listTasks(ctx, {
        view: 'all',
        includeDone: false,
        sortBy: 'deadline',
        todayDate: '2026-12-08'
      })
      expect(allTasks).toHaveLength(4)
      expect(countInboxCaptures(ctx)).toBe(0)
    } finally {
      ctx.close()
    }
  })

  it('persists raw capture to SQLite BEFORE calling AI and keeps note safely in Inbox on network/AI failure', async () => {
    const ctx = createDatabaseConnection(':memory:')
    let captureExistedInDbDuringAiCall = false

    const failingOfflineParser: TaskParser = {
      parse: async ({ captureId }) => {
        // Verify capture row is ALREADY committed in SQLite before network call finishes
        const inboxNow = listInboxCaptures(ctx)
        captureExistedInDbDuringAiCall = inboxNow.some((c) => c.id === captureId)
        throw new Error('Network timeout 20000ms')
      }
    }

    try {
      const result = await submitQuickCapture(
        ctx,
        {
          rawText: 'mai gửi báo giá cho anh Minh, thứ 6 họp team design',
          selectedWorkspaceId: null
        },
        { taskParser: failingOfflineParser }
      )

      expect(captureExistedInDbDuringAiCall).toBe(true)
      expect(result.mode).toBe('queued_inbox')
      expect(result.capture.status).toBe('pending')
      expect(result.capture.error).toContain('Network timeout')

      expect(countInboxCaptures(ctx)).toBe(1)
      expect(getViewCounts(ctx, '2026-12-08').inbox).toBe(1)
    } finally {
      ctx.close()
    }
  })

  it('generates a valid 32x32 RGBA PNG buffer for the Windows System Tray icon', () => {
    const png = createOceanTrayPngBuffer(32)
    // PNG 8-byte magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    // IHDR chunk type at offset 12..16, width at 16..20, height at 20..24
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR')
    expect(png.readUInt32BE(16)).toBe(32)
    expect(png.readUInt32BE(20)).toBe(32)
  })
})
