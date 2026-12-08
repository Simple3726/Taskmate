import { describe, expect, it } from 'vitest'
import { createDatabaseConnection } from '@main/db/connection'
import {
  createSubtask,
  createTask,
  createTasksBatch,
  deleteSubtask,
  dismissTaskReview,
  getTaskById,
  getViewCounts,
  listAllTags,
  listTasks,
  purgeExpiredDeletedTasks,
  restoreTask,
  softDeleteTask,
  toggleTaskDone,
  updateSubtask,
  updateTask
} from '@main/db/repositories/task-repo'
import {
  createWorkspace,
  deleteWorkspace,
  getDefaultWorkspace,
  listWorkspaces,
  updateWorkspace
} from '@main/db/repositories/workspace-repo'
import { extractSafeUrls, parseSafeLinkSegments } from '@shared/url-linkify'

describe('Stage 2 — Workspaces, Tasks, Smart Views, Search, Safe Links & 10k Performance', () => {
  it('enforces FR-01 workspace rules: protects default "Cá nhân" and moves tasks safely on custom workspace deletion', () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      const defaultWs = getDefaultWorkspace(ctx)
      expect(defaultWs.name).toBe('Cá nhân')
      expect(defaultWs.isDefault).toBe(true)

      // Default workspace cannot be renamed, archived, or deleted
      expect(() =>
        updateWorkspace(ctx, { id: defaultWs.id, name: 'Đổi tên trái phép' })
      ).toThrow(/Cá nhân/)
      expect(() => updateWorkspace(ctx, { id: defaultWs.id, archived: true })).toThrow(/Cá nhân/)
      expect(() => deleteWorkspace(ctx, defaultWs.id)).toThrow(/Cá nhân/)

      // Default workspace color/icon/context CAN be updated
      const updatedDefault = updateWorkspace(ctx, {
        id: defaultWs.id,
        color: '#10B981',
        context: 'Việc riêng tư hằng ngày'
      })
      expect(updatedDefault.color).toBe('#10B981')
      expect(updatedDefault.context).toBe('Việc riêng tư hằng ngày')

      // Custom workspace with no_ai = true
      const projectWs = createWorkspace(ctx, {
        name: 'Đồ án SWE',
        color: '#6366F1',
        icon: 'code-2',
        context: 'Môn SE104 nhóm 4 người',
        noAi: true
      })
      expect(projectWs.noAi).toBe(true)
      expect(listWorkspaces(ctx)).toHaveLength(2)

      // Create task inside custom workspace, then delete custom workspace -> task moves to "Cá nhân"
      const task = createTask(ctx, {
        title: 'Viết tài liệu kiến trúc',
        workspaceId: projectWs.id,
        dueDate: '2026-12-08',
        dueTime: null,
        durationMinutes: null,
        priority: 'high',
        status: 'todo',
        description: '',
        tags: [],
        subtasks: [],
        needsReview: false,
        reviewReason: null,
        confidence: null,
        sourceCaptureId: null
      })

      deleteWorkspace(ctx, projectWs.id)
      expect(listWorkspaces(ctx)).toHaveLength(1)

      const relocated = getTaskById(ctx, task.id)
      expect(relocated?.workspaceId).toBe(defaultWs.id)
    } finally {
      ctx.close()
    }
  })

  it('supports full Task, Tag & 1-level Subtask CRUD, "Ổn" review dismissal, and 30-day soft delete lifecycle', () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      const created = createTask(ctx, {
        title: 'Họp chốt thiết kế Ocean Glass',
        description: 'Xem Figma tại https://figma.com/file/xyz',
        dueDate: '2026-12-11',
        dueTime: '14:00',
        durationMinutes: 60,
        priority: 'high',
        status: 'todo',
        tags: ['UI', 'ui', 'Design'],
        subtasks: ['Chuẩn bị token màu', 'Kiểm tra độ tương phản'],
        needsReview: true,
        reviewReason: 'Chưa rõ phòng họp cụ thể',
        confidence: 0.55,
        sourceCaptureId: null
      })

      // Case-insensitive tag deduplication
      expect(created.tags).toEqual(['Design', 'UI'])
      expect(created.subtasks).toHaveLength(2)
      expect(created.needsReview).toBe(true)

      // Dismiss review ("Ổn")
      const afterDismiss = dismissTaskReview(ctx, created.id)
      expect(afterDismiss.needsReview).toBe(false)
      expect(afterDismiss.reviewReason).toBeNull()

      // Subtask add / toggle / delete
      const withThirdSub = createSubtask(ctx, {
        taskId: created.id,
        title: 'Gửi biên bản sau họp'
      })
      expect(withThirdSub.subtasks).toHaveLength(3)

      const firstSubId = withThirdSub.subtasks[0]!.id
      const toggledSub = updateSubtask(ctx, { id: firstSubId, done: true })
      expect(toggledSub.subtasks[0]?.done).toBe(true)

      const afterDeleteSub = deleteSubtask(ctx, firstSubId)
      expect(afterDeleteSub.subtasks).toHaveLength(2)

      // 1-click completion sets completedAt, unchecking clears completedAt
      const doneTask = toggleTaskDone(ctx, created.id)
      expect(doneTask.status).toBe('done')
      expect(doneTask.completedAt).toBeTruthy()

      const reopenedTask = toggleTaskDone(ctx, created.id)
      expect(reopenedTask.status).toBe('todo')
      expect(reopenedTask.completedAt).toBeNull()

      // Clearing dueDate clears dueTime automatically
      const undated = updateTask(ctx, { id: created.id, dueDate: null })
      expect(undated.dueDate).toBeNull()
      expect(undated.dueTime).toBeNull()

      // Soft delete -> hidden -> restore -> purge after 30 days
      softDeleteTask(ctx, created.id)
      expect(getTaskById(ctx, created.id)).toBeNull()
      expect(getTaskById(ctx, created.id, { includeDeleted: true })?.deletedAt).toBeTruthy()

      const restored = restoreTask(ctx, created.id)
      expect(restored.deletedAt).toBeNull()

      // Backdate deleted_at to 31 days ago and verify purgeExpiredDeletedTasks removes it
      const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()
      ctx.sqlite
        .prepare('UPDATE tasks SET deleted_at = ? WHERE id = ?')
        .run(thirtyOneDaysAgo, created.id)

      const purgedCount = purgeExpiredDeletedTasks(ctx, 30)
      expect(purgedCount).toBe(1)
      expect(getTaskById(ctx, created.id, { includeDeleted: true })).toBeNull()
      expect(listAllTags(ctx)).toEqual([])
    } finally {
      ctx.close()
    }
  })

  it('filters Smart Views (Hôm nay, Sắp tới, Quá hạn) and supports Vietnamese Unicode Ctrl+F search', () => {
    const ctx = createDatabaseConnection(':memory:')
    const anchorToday = '2026-12-08'

    try {
      createTasksBatch(ctx, [
        {
          title: 'ĐỒ ÁN TỐT NGHIỆP: Viết báo cáo chương 3',
          description: 'Tham khảo chuẩn IEEE',
          dueDate: '2026-12-08',
          dueTime: '09:00',
          durationMinutes: null,
          priority: 'high',
          status: 'todo',
          tags: ['TrườngHọc'],
          subtasks: [],
          needsReview: false,
          reviewReason: null,
          confidence: null,
          sourceCaptureId: null
        },
        {
          title: 'Nộp học phí kỳ mới',
          description: '',
          dueDate: '2026-12-14',
          dueTime: null,
          durationMinutes: null,
          priority: 'medium',
          status: 'todo',
          tags: [],
          subtasks: [],
          needsReview: false,
          reviewReason: null,
          confidence: null,
          sourceCaptureId: null
        },
        {
          title: 'Trả sách thư viện bị trễ',
          description: '',
          dueDate: '2026-12-05',
          dueTime: null,
          durationMinutes: null,
          priority: 'low',
          status: 'todo',
          tags: [],
          subtasks: [],
          needsReview: false,
          reviewReason: null,
          confidence: null,
          sourceCaptureId: null
        },
        {
          title: 'Việc hôm nay đã hoàn thành',
          description: '',
          dueDate: '2026-12-08',
          dueTime: '08:00',
          durationMinutes: null,
          priority: 'medium',
          status: 'done',
          tags: [],
          subtasks: [],
          needsReview: false,
          reviewReason: null,
          confidence: null,
          sourceCaptureId: null
        }
      ])

      const counts = getViewCounts(ctx, anchorToday)
      expect(counts.today).toBe(1)
      expect(counts.upcoming).toBe(2) // 08/12 + 14/12 (within 7 days, non-done)
      expect(counts.overdue).toBe(1) // 05/12
      expect(counts.all).toBe(3)

      // Done tasks hidden by default, shown when includeDone = true
      expect(
        listTasks(ctx, {
          view: 'today',
          includeDone: false,
          sortBy: 'deadline',
          todayDate: anchorToday
        })
      ).toHaveLength(1)
      expect(
        listTasks(ctx, {
          view: 'today',
          includeDone: true,
          sortBy: 'deadline',
          todayDate: anchorToday
        })
      ).toHaveLength(2)

      // Vietnamese Unicode lowercase + NFD decomposed search matches uppercase "ĐỒ ÁN"
      const nfdQuery = 'đồ án'.normalize('NFD')
      const searchHits = listTasks(ctx, {
        view: 'all',
        search: nfdQuery,
        includeDone: false,
        sortBy: 'deadline',
        todayDate: anchorToday
      })
      expect(searchHits).toHaveLength(1)
      expect(searchHits[0]?.title).toContain('ĐỒ ÁN TỐT NGHIỆP')
    } finally {
      ctx.close()
    }
  })

  it('auto-linkifies only safe http:// and https:// URLs and strips trailing punctuation cleanly', () => {
    const sample =
      'Xem PR (https://github.com/taskmate/app/pull/12), tài liệu https://en.wikipedia.org/wiki/Electron_(software). Không mở javascript:alert(1) hay file:///C:/secret.txt'

    const urls = extractSafeUrls(sample)
    expect(urls).toEqual([
      'https://github.com/taskmate/app/pull/12',
      'https://en.wikipedia.org/wiki/Electron_(software)'
    ])

    const segments = parseSafeLinkSegments(sample)
    expect(segments.filter((s) => s.type === 'link')).toHaveLength(2)
  })

  it('handles 10,000+ tasks smoothly without SQLITE_MAX_VARIABLE_NUMBER errors', () => {
    const ctx = createDatabaseConnection(':memory:')
    try {
      const batch = Array.from({ length: 10_000 }, (_, i) => ({
        title: `Công việc hiệu năng cao #${i + 1}`,
        description: i % 50 === 0 ? 'Kiểm thử tìm kiếm tiếng Việt đặc biệt' : '',
        dueDate: i % 3 === 0 ? '2026-12-08' : '2026-12-12',
        dueTime: i % 2 === 0 ? '15:00' : null,
        durationMinutes: null,
        priority: (i % 5 === 0 ? 'high' : 'medium') as 'high' | 'medium',
        status: 'todo' as const,
        tags: i % 20 === 0 ? ['benchmark'] : [],
        subtasks: i % 25 === 0 ? ['Bước kiểm tra 1'] : [],
        needsReview: false,
        reviewReason: null,
        confidence: null,
        sourceCaptureId: null
      }))

      const defaultWs = getDefaultWorkspace(ctx)
      const now = new Date().toISOString()

      // Fast bulk insert of 10,000 tasks inside 1 SQLite transaction
      const fastSeed = ctx.sqlite.transaction(() => {
        const stmt = ctx.sqlite.prepare(
          `INSERT INTO tasks (
            id, workspace_id, title, description, due_date, due_time,
            priority, status, needs_review, sync_to_calendar, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
        )
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i]!
          stmt.run(
            `perf-${i}`,
            defaultWs.id,
            item.title,
            item.description,
            item.dueDate,
            item.dueTime,
            item.priority,
            item.status,
            now,
            now
          )
        }
      })
      fastSeed()

      const startQuery = performance.now()
      const allTasks = listTasks(ctx, {
        view: 'all',
        includeDone: true,
        sortBy: 'deadline',
        todayDate: '2026-12-08'
      })
      const queryDurationMs = performance.now() - startQuery

      expect(allTasks).toHaveLength(10_000)
      expect(queryDurationMs).toBeLessThan(1000)

      const startSearch = performance.now()
      const matched = listTasks(ctx, {
        view: 'all',
        search: 'ĐẶC BIỆT',
        includeDone: false,
        sortBy: 'priority',
        todayDate: '2026-12-08'
      })
      const searchDurationMs = performance.now() - startSearch

      expect(matched).toHaveLength(200)
      expect(searchDurationMs).toBeLessThan(1000)
    } finally {
      ctx.close()
    }
  })
})
