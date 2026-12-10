import { create } from 'zustand'
import { DEFAULT_QUICK_CAPTURE_SHORTCUT } from '@shared/constants'
import { getTodayFloatingDate } from '@shared/date-format'
import type {
  CaptureDTO,
  SmartViewType,
  SubtaskUpdatePayload,
  TaskCreatePayload,
  TaskDTO,
  TaskPriority,
  TaskSortBy,
  TaskStatus,
  TaskUpdatePayload,
  ViewCountsDTO,
  WorkspaceCreatePayload,
  WorkspaceDTO,
  WorkspaceUpdatePayload
} from '@shared/ipc-schemas'

export interface TaskFilterState {
  priority?: TaskPriority
  status?: TaskStatus
  tag?: string
  search: string
  includeDone: boolean
  sortBy: TaskSortBy
}

interface TaskmateState {
  initialized: boolean
  isLoading: boolean
  workspaces: WorkspaceDTO[]
  showArchivedWorkspaces: boolean
  activeView: SmartViewType
  activeWorkspaceId: string | null
  filters: TaskFilterState
  tasks: TaskDTO[]
  inboxCaptures: CaptureDTO[]
  selectedTaskId: string | null
  availableTags: string[]
  viewCounts: ViewCountsDTO
  quickCaptureShortcut: string
  hasGeminiApiKey: boolean

  initialize: () => Promise<void>
  refreshSettingsMeta: () => Promise<void>
  refreshTasksAndMeta: () => Promise<void>
  refreshWorkspaces: () => Promise<void>
  setShowArchivedWorkspaces: (show: boolean) => Promise<void>

  setView: (view: SmartViewType, workspaceId?: string | null) => Promise<void>
  setFilters: (patch: Partial<TaskFilterState>) => Promise<void>
  resetFilters: () => Promise<void>
  selectTask: (taskId: string | null) => void

  createTask: (payload: Partial<TaskCreatePayload> & { title: string }) => Promise<TaskDTO | null>
  updateTask: (payload: TaskUpdatePayload) => Promise<TaskDTO | null>
  toggleTaskDone: (id: string) => Promise<TaskDTO | null>
  dismissTaskReview: (id: string) => Promise<TaskDTO | null>
  softDeleteTask: (id: string) => Promise<void>
  restoreTask: (id: string) => Promise<TaskDTO | null>

  createSubtask: (taskId: string, title: string) => Promise<TaskDTO | null>
  updateSubtask: (payload: SubtaskUpdatePayload) => Promise<TaskDTO | null>
  deleteSubtask: (id: string) => Promise<TaskDTO | null>

  createWorkspace: (payload: WorkspaceCreatePayload) => Promise<WorkspaceDTO | null>
  updateWorkspace: (payload: WorkspaceUpdatePayload) => Promise<WorkspaceDTO | null>
  deleteWorkspace: (id: string) => Promise<void>
}

const DEFAULT_FILTERS: TaskFilterState = {
  priority: undefined,
  status: undefined,
  tag: undefined,
  search: '',
  includeDone: false,
  sortBy: 'deadline'
}

const EMPTY_COUNTS: ViewCountsDTO = {
  today: 0,
  upcoming: 0,
  overdue: 0,
  inbox: 0,
  all: 0,
  byWorkspace: {}
}

export const useTaskmateStore = create<TaskmateState>((set, get) => ({
  initialized: false,
  isLoading: false,
  workspaces: [],
  showArchivedWorkspaces: false,
  activeView: 'today',
  activeWorkspaceId: null,
  filters: { ...DEFAULT_FILTERS },
  tasks: [],
  inboxCaptures: [],
  selectedTaskId: null,
  availableTags: [],
  viewCounts: EMPTY_COUNTS,
  quickCaptureShortcut: DEFAULT_QUICK_CAPTURE_SHORTCUT,
  hasGeminiApiKey: true,

  initialize: async () => {
    if (!window.taskmate) return
    set({ isLoading: true })
    try {
      const [workspaces, counts, tags, inboxCaptures, settings] = await Promise.all([
        window.taskmate.listWorkspaces({ includeArchived: get().showArchivedWorkspaces }),
        window.taskmate.getViewCounts(getTodayFloatingDate()),
        window.taskmate.listTags(),
        window.taskmate.listInboxCaptures(),
        window.taskmate.getSettings().catch(() => null)
      ])

      const { activeView, activeWorkspaceId, filters } = get()
      const tasks =
        activeView === 'inbox' || activeView === 'settings'
          ? []
          : await window.taskmate.listTasks({
              view: activeView,
              workspaceId: activeView === 'workspace' ? (activeWorkspaceId ?? undefined) : undefined,
              priority: filters.priority,
              status: filters.status,
              tag: filters.tag,
              search: filters.search.trim() || undefined,
              includeDone: filters.includeDone,
              sortBy: filters.sortBy,
              todayDate: getTodayFloatingDate()
            })

      set({
        initialized: true,
        isLoading: false,
        workspaces,
        viewCounts: counts,
        availableTags: tags,
        inboxCaptures,
        quickCaptureShortcut: settings?.quickCaptureShortcut ?? get().quickCaptureShortcut,
        hasGeminiApiKey: settings ? settings.apiKeySource !== 'none' : false,
        tasks
      })
    } catch {
      set({ isLoading: false, initialized: true })
    }
  },

  refreshSettingsMeta: async () => {
    if (!window.taskmate) return
    try {
      const settings = await window.taskmate.getSettings()
      set({
        quickCaptureShortcut: settings.quickCaptureShortcut,
        hasGeminiApiKey: settings.apiKeySource !== 'none'
      })
    } catch {
      // Ignore if unavailable
    }
  },

  refreshWorkspaces: async () => {
    if (!window.taskmate) return
    const workspaces = await window.taskmate.listWorkspaces({
      includeArchived: get().showArchivedWorkspaces
    })
    set({ workspaces })
  },

  setShowArchivedWorkspaces: async (show) => {
    set({ showArchivedWorkspaces: show })
    await get().refreshWorkspaces()
  },

  refreshTasksAndMeta: async () => {
    if (!window.taskmate) return
    const { activeView, activeWorkspaceId, filters, selectedTaskId } = get()
    const todayDate = getTodayFloatingDate()

    const [tasks, counts, tags, inboxCaptures] = await Promise.all([
      activeView === 'inbox' || activeView === 'settings'
        ? Promise.resolve<TaskDTO[]>([])
        : window.taskmate.listTasks({
            view: activeView,
            workspaceId: activeView === 'workspace' ? (activeWorkspaceId ?? undefined) : undefined,
            priority: filters.priority,
            status: filters.status,
            tag: filters.tag,
            search: filters.search.trim() || undefined,
            includeDone: filters.includeDone,
            sortBy: filters.sortBy,
            todayDate
          }),
      window.taskmate.getViewCounts(todayDate),
      window.taskmate.listTags(),
      window.taskmate.listInboxCaptures()
    ])

    const stillExists = selectedTaskId ? tasks.some((t) => t.id === selectedTaskId) : false

    set({
      tasks,
      inboxCaptures,
      viewCounts: counts,
      availableTags: tags,
      selectedTaskId: stillExists ? selectedTaskId : null
    })
  },

  setView: async (view, workspaceId = null) => {
    set({
      activeView: view,
      activeWorkspaceId: view === 'workspace' ? workspaceId : null,
      selectedTaskId: null
    })
    await get().refreshTasksAndMeta()
  },

  setFilters: async (patch) => {
    set((state) => ({
      filters: {
        ...state.filters,
        ...patch
      }
    }))
    await get().refreshTasksAndMeta()
  },

  resetFilters: async () => {
    set({ filters: { ...DEFAULT_FILTERS } })
    await get().refreshTasksAndMeta()
  },

  selectTask: (taskId) => {
    set({ selectedTaskId: taskId })
  },

  createTask: async (payload) => {
    if (!window.taskmate) return null
    const created = await window.taskmate.createTask(payload)
    await get().refreshTasksAndMeta()
    set({ selectedTaskId: created.id })
    return created
  },

  updateTask: async (payload) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.updateTask(payload)
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t))
    }))
    await get().refreshTasksAndMeta()
    return updated
  },

  toggleTaskDone: async (id) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.toggleTaskDone(id)
    await get().refreshTasksAndMeta()
    return updated
  },

  dismissTaskReview: async (id) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.dismissTaskReview(id)
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t))
    }))
    return updated
  },

  softDeleteTask: async (id) => {
    if (!window.taskmate) return
    await window.taskmate.softDeleteTask(id)
    set((state) => ({
      selectedTaskId: state.selectedTaskId === id ? null : state.selectedTaskId
    }))
    await get().refreshTasksAndMeta()
  },

  restoreTask: async (id) => {
    if (!window.taskmate) return null
    const restored = await window.taskmate.restoreTask(id)
    await get().refreshTasksAndMeta()
    return restored
  },

  createSubtask: async (taskId, title) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.createSubtask({ taskId, title })
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t))
    }))
    return updated
  },

  updateSubtask: async (payload) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.updateSubtask(payload)
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t))
    }))
    return updated
  },

  deleteSubtask: async (id) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.deleteSubtask(id)
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === updated.id ? updated : t))
    }))
    return updated
  },

  createWorkspace: async (payload) => {
    if (!window.taskmate) return null
    const created = await window.taskmate.createWorkspace(payload)
    await get().refreshWorkspaces()
    await get().refreshTasksAndMeta()
    return created
  },

  updateWorkspace: async (payload) => {
    if (!window.taskmate) return null
    const updated = await window.taskmate.updateWorkspace(payload)
    await get().refreshWorkspaces()
    await get().refreshTasksAndMeta()
    return updated
  },

  deleteWorkspace: async (id) => {
    if (!window.taskmate) return
    await window.taskmate.deleteWorkspace(id)
    const { activeView, activeWorkspaceId } = get()
    if (activeView === 'workspace' && activeWorkspaceId === id) {
      set({ activeView: 'today', activeWorkspaceId: null, selectedTaskId: null })
    }
    await get().refreshWorkspaces()
    await get().refreshTasksAndMeta()
  }
}))
