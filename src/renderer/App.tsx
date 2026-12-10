import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { WorkspaceDTO } from '@shared/ipc-schemas'
import { Titlebar } from '@renderer/components/Titlebar'
import { ActionExtractorDialog } from '@renderer/features/capture/ActionExtractorDialog'
import {
  ONBOARDING_STORAGE_KEY,
  OnboardingGuideModal
} from '@renderer/features/onboarding/OnboardingGuideModal'
import { TaskDetailDrawer } from '@renderer/features/tasks/TaskDetailDrawer'
import { VirtualizedTaskList } from '@renderer/features/tasks/VirtualizedTaskList'
import { Sidebar } from '@renderer/features/workspaces/Sidebar'
import { WorkspaceDialog } from '@renderer/features/workspaces/WorkspaceDialog'
import { useTaskmateStore } from '@renderer/store/useTaskmateStore'

export function App() {
  const initialize = useTaskmateStore((s) => s.initialize)
  const refreshSettingsMeta = useTaskmateStore((s) => s.refreshSettingsMeta)
  const refreshWorkspaces = useTaskmateStore((s) => s.refreshWorkspaces)
  const refreshTasksAndMeta = useTaskmateStore((s) => s.refreshTasksAndMeta)
  const setView = useTaskmateStore((s) => s.setView)
  const selectTask = useTaskmateStore((s) => s.selectTask)
  const selectedTaskId = useTaskmateStore((s) => s.selectedTaskId)

  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false)
  const [editingWorkspace, setEditingWorkspace] = useState<WorkspaceDTO | null>(null)
  const [actionExtractorOpen, setActionExtractorOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARDING_STORAGE_KEY)
    } catch {
      return false
    }
  })

  const searchInputRef = useRef<HTMLInputElement>(null)
  const quickAddInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void initialize()

    const unsubData = window.taskmate?.onDataChanged(() => {
      void refreshSettingsMeta()
      void refreshWorkspaces()
      void refreshTasksAndMeta()
    })

    const unsubNav = window.taskmate?.onNavigateView((view) => {
      void setView(view)
    })

    const unsubFocusTask = window.taskmate?.onFocusTask((taskId) => {
      void setView('all').then(() => {
        selectTask(taskId)
      })
    })

    const unsubCommitted = window.taskmate?.onCaptureCommitted((evt) => {
      const label =
        evt.taskCount === 1
          ? `Đã tạo: "${evt.firstTitle}"`
          : `Đã tách & lưu ${evt.taskCount} công việc`

      toast(label, {
        duration: 10000,
        action: {
          label: 'Hoàn tác',
          onClick: () => {
            void window.taskmate?.undoCapture(evt.captureId).then(() => {
              toast.success('Đã hoàn tác ghi chú vừa lưu')
            })
          }
        }
      })
    })

    const handleOnline = () => {
      void window.taskmate?.notifyNetworkOnline()
    }
    window.addEventListener('online', handleOnline)

    return () => {
      window.removeEventListener('online', handleOnline)
      unsubData?.()
      unsubNav?.()
      unsubFocusTask?.()
      unsubCommitted?.()
    }
  }, [initialize, refreshSettingsMeta, refreshWorkspaces, refreshTasksAndMeta, setView, selectTask])

  // Global Main Window Shortcuts: Ctrl+F (Search), Ctrl+N (New Task), Esc (Close Detail Drawer)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isCtrlOrMeta = event.ctrlKey || event.metaKey

      if (event.key === 'F1') {
        event.preventDefault()
        setGuideOpen(true)
        return
      }

      if (isCtrlOrMeta && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      if (isCtrlOrMeta && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        quickAddInputRef.current?.focus()
        return
      }

      if (event.key === 'Escape' && selectedTaskId) {
        const activeTag = document.activeElement?.tagName.toLowerCase()
        if (activeTag !== 'input' && activeTag !== 'textarea' && !workspaceDialogOpen) {
          selectTask(null)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedTaskId, selectTask, workspaceDialogOpen])

  return (
    <div className="ocean-canvas flex h-screen w-screen flex-col overflow-hidden text-ink-primary">
      <Titlebar onOpenGuide={() => setGuideOpen(true)} />

      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <Sidebar
          onCreateWorkspace={() => {
            setEditingWorkspace(null)
            setWorkspaceDialogOpen(true)
          }}
          onEditWorkspace={(ws) => {
            setEditingWorkspace(ws)
            setWorkspaceDialogOpen(true)
          }}
          onFocusQuickAdd={() => quickAddInputRef.current?.focus()}
          onOpenActionExtractor={() => setActionExtractorOpen(true)}
          onOpenGuide={() => setGuideOpen(true)}
        />

        <VirtualizedTaskList
          searchInputRef={searchInputRef}
          quickAddInputRef={quickAddInputRef}
          onOpenGuide={() => setGuideOpen(true)}
          onOpenActionExtractor={() => setActionExtractorOpen(true)}
        />

        <TaskDetailDrawer />
      </div>

      <WorkspaceDialog
        open={workspaceDialogOpen}
        editingWorkspace={editingWorkspace}
        onClose={() => setWorkspaceDialogOpen(false)}
      />

      <ActionExtractorDialog
        open={actionExtractorOpen}
        onClose={() => setActionExtractorOpen(false)}
      />

      <OnboardingGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onOpenSettings={() => void setView('settings')}
        onOpenActionExtractor={() => setActionExtractorOpen(true)}
      />
    </div>
  )
}
