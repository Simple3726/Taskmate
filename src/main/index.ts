import { join } from 'node:path'
import { app, globalShortcut, powerMonitor, safeStorage } from 'electron'
import { SETTING_KEYS } from '@shared/constants'
import { DEFAULT_GEMINI_MODEL, GeminiTaskParser } from '@main/ai/gemini-parser'
import { DailyBackupScheduler } from '@main/backup/backup-service'
import { CalendarSyncWorker } from '@main/calendar/calendar-sync'
import { InboxAutoRetryQueue } from '@main/capture/inbox-queue'
import { createDatabaseConnection, type DatabaseContext } from '@main/db/connection'
import { purgeExpiredAiRuns } from '@main/db/repositories/ai-run-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { purgeExpiredDeletedTasks } from '@main/db/repositories/task-repo'
import { loadLocalDotEnv } from '@main/env-loader'
import { registerIpcHandlers } from '@main/ipc'
import { ReminderScheduler } from '@main/reminders/reminder-service'
import { DpapiSecretStore } from '@main/secrets/secret-store'
import { resolveEffectiveGeminiApiKey } from '@main/settings/settings-service'
import { AppWindowManager } from '@main/windows'

if (!app.isPackaged) {
  loadLocalDotEnv()
}

let dbContext: DatabaseContext | null = null
let windowManager: AppWindowManager | null = null
let inboxQueue: InboxAutoRetryQueue | null = null
let backupScheduler: DailyBackupScheduler | null = null
let reminderScheduler: ReminderScheduler | null = null
let calendarWorker: CalendarSyncWorker | null = null

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    windowManager?.openOrFocusMainWindow()
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('com.taskmate.desktop')

    const userDataDir = app.getPath('userData')
    const dbPath = join(userDataDir, 'taskmate.db')
    const defaultBackupDir = join(userDataDir, 'backups')
    const secretsPath = join(userDataDir, 'secrets.enc.json')

    dbContext = createDatabaseConnection(dbPath, { backupDir: defaultBackupDir })
    purgeExpiredDeletedTasks(dbContext)
    purgeExpiredAiRuns(dbContext)

    const secretStore = new DpapiSecretStore(secretsPath, safeStorage)
    const activeDb = dbContext

    const taskParser = new GeminiTaskParser({
      dbCtx: activeDb,
      getApiKey: () => resolveEffectiveGeminiApiKey(secretStore).key,
      getModel: () => getSetting(activeDb, SETTING_KEYS.GEMINI_MODEL) ?? DEFAULT_GEMINI_MODEL
    })

    windowManager = new AppWindowManager(activeDb)
    const activeWindowManager = windowManager

    inboxQueue = new InboxAutoRetryQueue({
      dbCtx: activeDb,
      taskParser,
      onItemProcessed: (result) => {
        activeWindowManager.broadcastDataChanged()
        if (result.createdTasks.length > 0) {
          activeWindowManager.broadcastCaptureCommitted({
            captureId: result.capture.id,
            taskCount: result.createdTasks.length,
            firstTitle: result.createdTasks[0]?.title ?? 'Công việc mới'
          })
        }
      }
    })

    backupScheduler = new DailyBackupScheduler(activeDb, defaultBackupDir, () => {
      activeWindowManager.broadcastDataChanged()
    })

    reminderScheduler = new ReminderScheduler({
      dbCtx: activeDb,
      onPresentReminder: (reminder) => {
        activeWindowManager.showReminderPopup(reminder)
      },
      onClearReminder: () => {
        activeWindowManager.hideReminderPopup()
      }
    })

    calendarWorker = new CalendarSyncWorker(activeDb, secretStore, () => {
      activeWindowManager.broadcastDataChanged()
    })

    registerIpcHandlers(activeDb, {
      windowManager: activeWindowManager,
      taskParser,
      inboxQueue,
      secretStore,
      defaultBackupDir,
      reminderScheduler,
      calendarWorker
    })

    activeWindowManager.initMediaPermissions()
    activeWindowManager.initSystemTray()
    activeWindowManager.registerShortcuts()
    activeWindowManager.initCaptureSpotlightWindow()
    activeWindowManager.openOrFocusMainWindow()

    // Start background Inbox auto-retry queue, GFS SQLite backup, Reminders & Calendar sync
    inboxQueue.startPeriodicCheck(60_000)
    void inboxQueue.processPendingQueue()
    backupScheduler.start()
    reminderScheduler.start()
    calendarWorker.start()

    // FR-12: Recalculate reminder schedules & flush queues when Windows wakes from Sleep
    powerMonitor.on('resume', () => {
      reminderScheduler?.recalculateAndCheckNow()
      void inboxQueue?.processPendingQueue()
      void calendarWorker?.triggerNow()
    })
    powerMonitor.on('unlock-screen', () => {
      reminderScheduler?.recalculateAndCheckNow()
    })
  })

  // Keep running in System Tray when Main window is destroyed (RAM < 200 MB)
  app.on('window-all-closed', () => {
    if (windowManager?.getIsQuitting()) {
      app.quit()
    }
  })

  app.on('before-quit', () => {
    calendarWorker?.stop()
    reminderScheduler?.stop()
    backupScheduler?.stop()
    inboxQueue?.stop()
    windowManager?.markQuitting()
    globalShortcut.unregisterAll()
    dbContext?.close()
    dbContext = null
  })
}
