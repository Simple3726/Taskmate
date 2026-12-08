import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  globalShortcut,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray
} from 'electron'
import {
  APP_NAME,
  DEFAULT_QUICK_CAPTURE_SHORTCUT,
  IPC_CHANNELS,
  SETTING_KEYS
} from '@shared/constants'
import type {
  CaptureCommittedEventDTO,
  DueReminderDTO,
  SmartViewType
} from '@shared/ipc-schemas'
import type { DatabaseContext } from '@main/db/connection'
import { countInboxCaptures } from '@main/db/repositories/capture-repo'
import { getSetting, setSetting } from '@main/db/repositories/settings-repo'
import { createOceanTrayPngBuffer } from './tray-icon'

const CAPTURE_WINDOW_WIDTH = 592
const CAPTURE_DEFAULT_HEIGHT = 188
const REMINDER_WINDOW_WIDTH = 360
const REMINDER_WINDOW_HEIGHT = 154

export class AppWindowManager {
  private mainWindow: BrowserWindow | null = null
  private captureWindow: BrowserWindow | null = null
  private reminderWindow: BrowserWindow | null = null
  private tray: Tray | null = null
  private isQuitting = false
  private isCapturePinned = false
  private activeShortcut: string = DEFAULT_QUICK_CAPTURE_SHORTCUT
  private readonly appIcon = nativeImage.createFromBuffer(createOceanTrayPngBuffer(32))

  constructor(private readonly dbCtx: DatabaseContext) {}

  private resolvePreloadPath(): string {
    const mjsPath = join(__dirname, '../preload/index.mjs')
    if (existsSync(mjsPath)) {
      return mjsPath
    }
    return join(__dirname, '../preload/index.js')
  }

  private attachSafeExternalOpenHandler(win: BrowserWindow): void {
    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          void shell.openExternal(parsed.toString())
        }
      } catch {
        // Ignore invalid URLs
      }
      return { action: 'deny' }
    })
  }

  private loadRendererEntry(
    win: BrowserWindow,
    windowType: 'main' | 'capture' | 'reminder'
  ): void {
    const rendererUrl = process.env['ELECTRON_RENDERER_URL']
    if (rendererUrl) {
      const targetUrl =
        windowType === 'main' ? rendererUrl : `${rendererUrl}?window=${windowType}`
      void win.loadURL(targetUrl)
    } else {
      const htmlPath = join(__dirname, '../renderer/index.html')
      if (windowType === 'main') {
        void win.loadFile(htmlPath)
      } else {
        void win.loadFile(htmlPath, { query: { window: windowType } })
      }
    }
  }

  public initMediaPermissions(): void {
    // Allow microphone access strictly for trusted local Taskmate renderer (FR-15 Voice-to-Task)
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      if (permission === 'media') {
        callback(true)
        return
      }
      callback(false)
    })
  }

  // ---------------- MAIN WINDOW (DESTROY ON CLOSE FOR <200MB IDLE RAM) ----------------

  public openOrFocusMainWindow(initialView?: SmartViewType): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
      }
      this.mainWindow.show()
      this.mainWindow.focus()
      if (initialView) {
        this.mainWindow.webContents.send(IPC_CHANNELS.NAVIGATE_VIEW, initialView)
      }
      return this.mainWindow
    }

    const win = new BrowserWindow({
      width: 1240,
      height: 800,
      minWidth: 980,
      minHeight: 620,
      frame: false,
      show: false,
      icon: this.appIcon,
      backgroundColor: '#F5FAFF',
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.resolvePreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    })

    win.on('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show()
        win.focus()
      }
    })

    if (initialView) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.NAVIGATE_VIEW, initialView)
        }
      })
    }

    // Intercept OS close (e.g. Alt+F4 / Taskbar close) to destroy Renderer process cleanly
    win.on('close', (event) => {
      if (!this.isQuitting && !win.isDestroyed()) {
        event.preventDefault()
        win.destroy()
      }
    })

    win.on('closed', () => {
      if (this.mainWindow === win) {
        this.mainWindow = null
      }
    })

    this.attachSafeExternalOpenHandler(win)
    this.loadRendererEntry(win, 'main')

    this.mainWindow = win
    return win
  }

  public openOrFocusMainWindowForTask(taskId: string): BrowserWindow {
    const existingReady =
      this.mainWindow &&
      !this.mainWindow.isDestroyed() &&
      !this.mainWindow.webContents.isLoading()

    const win = this.openOrFocusMainWindow('all')
    if (existingReady) {
      win.webContents.send(IPC_CHANNELS.FOCUS_TASK, taskId)
    } else {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.FOCUS_TASK, taskId)
        }
      })
    }
    return win
  }

  // ---------------- PRE-INITIALIZED QUICK-CAPTURE SPOTLIGHT (<300MS) ----------------

  public initCaptureSpotlightWindow(): BrowserWindow {
    if (this.captureWindow && !this.captureWindow.isDestroyed()) {
      return this.captureWindow
    }

    const win = new BrowserWindow({
      width: CAPTURE_WINDOW_WIDTH,
      height: CAPTURE_DEFAULT_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      icon: this.appIcon,
      webPreferences: {
        preload: this.resolvePreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    })

    win.setAlwaysOnTop(true, 'floating')

    win.on('blur', () => {
      if (!this.isCapturePinned && !win.isDestroyed() && win.isVisible()) {
        win.hide()
      }
    })

    win.on('close', (event) => {
      if (!this.isQuitting && !win.isDestroyed()) {
        event.preventDefault()
        win.hide()
      }
    })

    win.on('closed', () => {
      if (this.captureWindow === win) {
        this.captureWindow = null
      }
    })

    this.attachSafeExternalOpenHandler(win)
    this.loadRendererEntry(win, 'capture')

    this.captureWindow = win
    return win
  }

  public showCaptureSpotlight(): void {
    const win = this.initCaptureSpotlightWindow()
    const cursorPoint = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursorPoint)
    const { x: areaX, y: areaY, width: areaWidth, height: areaHeight } = display.workArea
    const currentBounds = win.getBounds()

    const targetX = Math.round(areaX + (areaWidth - CAPTURE_WINDOW_WIDTH) / 2)
    const targetY = Math.round(areaY + areaHeight * 0.18)

    win.setBounds({
      x: targetX,
      y: targetY,
      width: CAPTURE_WINDOW_WIDTH,
      height: currentBounds.height
    })

    win.show()
    win.focus()
    win.webContents.send(IPC_CHANNELS.CAPTURE_FOCUSED)
  }

  public hideCaptureSpotlight(): void {
    if (this.captureWindow && !this.captureWindow.isDestroyed()) {
      this.isCapturePinned = false
      this.captureWindow.hide()
    }
  }

  public toggleCaptureSpotlight(): void {
    if (
      this.captureWindow &&
      !this.captureWindow.isDestroyed() &&
      this.captureWindow.isVisible() &&
      this.captureWindow.isFocused()
    ) {
      this.hideCaptureSpotlight()
    } else {
      this.showCaptureSpotlight()
    }
  }

  public setCapturePinned(pinned: boolean): void {
    this.isCapturePinned = pinned
  }

  public setCaptureHeight(height: number): void {
    if (!this.captureWindow || this.captureWindow.isDestroyed()) return
    const bounds = this.captureWindow.getBounds()
    if (Math.abs(bounds.height - height) <= 2) return
    this.captureWindow.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: CAPTURE_WINDOW_WIDTH,
      height
    })
  }

  // ---------------- REMINDER POPUP WINDOW (FR-12, ~340x130px BOTTOM-RIGHT) ----------------

  public showReminderPopup(reminder: DueReminderDTO): void {
    const primaryDisplay = screen.getPrimaryDisplay()
    const { x: areaX, y: areaY, width: areaWidth, height: areaHeight } = primaryDisplay.workArea
    const targetX = Math.round(areaX + areaWidth - REMINDER_WINDOW_WIDTH - 14)
    const targetY = Math.round(areaY + areaHeight - REMINDER_WINDOW_HEIGHT - 14)

    if (this.reminderWindow && !this.reminderWindow.isDestroyed()) {
      this.reminderWindow.setBounds({
        x: targetX,
        y: targetY,
        width: REMINDER_WINDOW_WIDTH,
        height: REMINDER_WINDOW_HEIGHT
      })
      this.reminderWindow.setIgnoreMouseEvents(false)
      if (!this.reminderWindow.isVisible()) {
        this.reminderWindow.showInactive()
      }
      this.reminderWindow.moveTop()
      this.reminderWindow.webContents.send(IPC_CHANNELS.REMINDER_PAYLOAD, reminder)
      return
    }

    const win = new BrowserWindow({
      x: targetX,
      y: targetY,
      width: REMINDER_WINDOW_WIDTH,
      height: REMINDER_WINDOW_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true,
      hasShadow: false,
      show: false,
      icon: this.appIcon,
      webPreferences: {
        preload: this.resolvePreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false
      }
    })

    win.setAlwaysOnTop(true, 'floating')
    win.setIgnoreMouseEvents(false)

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.showInactive()
        win.moveTop()
      }
    })

    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.REMINDER_PAYLOAD, reminder)
        if (!win.isVisible()) {
          win.showInactive()
          win.moveTop()
        }
      }
    })

    win.on('closed', () => {
      if (this.reminderWindow === win) {
        this.reminderWindow = null
      }
    })

    this.attachSafeExternalOpenHandler(win)
    this.loadRendererEntry(win, 'reminder')
    this.reminderWindow = win
  }

  public hideReminderPopup(): void {
    if (this.reminderWindow && !this.reminderWindow.isDestroyed()) {
      this.reminderWindow.destroy()
      this.reminderWindow = null
    }
  }

  // ---------------- GLOBAL SHORTCUT ----------------

  public getActiveShortcut(): string {
    return this.activeShortcut
  }

  public tryRegisterCustomShortcut(desiredRaw: string): boolean {
    const desired = desiredRaw.trim()
    if (!desired) return false

    const previous = this.activeShortcut
    globalShortcut.unregisterAll()

    try {
      const ok = globalShortcut.register(desired, () => {
        this.toggleCaptureSpotlight()
      })
      if (ok) {
        this.activeShortcut = desired
        this.refreshTrayMenu()
        return true
      }
    } catch {
      // Invalid accelerator syntax falls through to restore previous shortcut
    }

    // Restore previous valid shortcut so user never loses working hotkey
    try {
      if (previous) {
        globalShortcut.register(previous, () => {
          this.toggleCaptureSpotlight()
        })
      }
    } catch {
      // Ignore restore error
    }
    return false
  }

  public registerShortcuts(): boolean {
    globalShortcut.unregisterAll()
    const saved = getSetting(this.dbCtx, SETTING_KEYS.QUICK_CAPTURE_SHORTCUT)
    const desired = saved && saved.trim().length > 0 ? saved.trim() : DEFAULT_QUICK_CAPTURE_SHORTCUT

    try {
      const ok = globalShortcut.register(desired, () => {
        this.toggleCaptureSpotlight()
      })
      if (ok) {
        this.activeShortcut = desired
        return true
      }
    } catch {
      // Fallback to default below
    }

    if (desired !== DEFAULT_QUICK_CAPTURE_SHORTCUT) {
      try {
        const fallbackOk = globalShortcut.register(DEFAULT_QUICK_CAPTURE_SHORTCUT, () => {
          this.toggleCaptureSpotlight()
        })
        if (fallbackOk) {
          this.activeShortcut = DEFAULT_QUICK_CAPTURE_SHORTCUT
          return true
        }
      } catch {
        return false
      }
    }

    return false
  }

  // ---------------- SYSTEM TRAY & WINDOWS AUTO-START ----------------

  private isAutoLaunchEnabled(): boolean {
    const saved = getSetting(this.dbCtx, SETTING_KEYS.AUTO_LAUNCH_ON_LOGIN)
    if (saved !== null) {
      return saved === 'true'
    }
    try {
      return app.getLoginItemSettings().openAtLogin
    } catch {
      return false
    }
  }

  private setAutoLaunchEnabled(enabled: boolean): void {
    setSetting(this.dbCtx, SETTING_KEYS.AUTO_LAUNCH_ON_LOGIN, enabled ? 'true' : 'false')
    if (app.isPackaged) {
      try {
        app.setLoginItemSettings({ openAtLogin: enabled })
      } catch {
        // Ignore OS login item permission error in restricted environments
      }
    }
    this.refreshTrayMenu()
  }

  public initSystemTray(): void {
    if (this.tray) return

    this.tray = new Tray(this.appIcon)
    this.tray.setToolTip(APP_NAME)
    this.tray.on('click', () => {
      this.openOrFocusMainWindow()
    })
    this.tray.on('double-click', () => {
      this.openOrFocusMainWindow()
    })

    this.refreshTrayMenu()
  }

  public refreshTrayMenu(): void {
    if (!this.tray) return

    const inboxCount = countInboxCaptures(this.dbCtx)
    const autoLaunch = this.isAutoLaunchEnabled()

    this.tray.setToolTip(
      inboxCount > 0 ? `${APP_NAME} • Inbox (${inboxCount})` : `${APP_NAME}`
    )

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Mở Taskmate',
        click: () => this.openOrFocusMainWindow()
      },
      {
        label: `Quick-capture (${this.activeShortcut})`,
        click: () => this.showCaptureSpotlight()
      },
      {
        label: `Inbox (${inboxCount})`,
        click: () => this.openOrFocusMainWindow('inbox')
      },
      { type: 'separator' },
      {
        label: 'Khởi động cùng Windows',
        type: 'checkbox',
        checked: autoLaunch,
        click: (menuItem) => this.setAutoLaunchEnabled(menuItem.checked)
      },
      { type: 'separator' },
      {
        label: 'Thoát',
        click: () => this.quitApplication()
      }
    ])

    this.tray.setContextMenu(contextMenu)
  }

  // ---------------- BROADCAST & SHUTDOWN ----------------

  public broadcastDataChanged(): void {
    this.refreshTrayMenu()
    for (const win of [this.mainWindow, this.captureWindow]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.DATA_CHANGED)
      }
    }
  }

  public broadcastCaptureCommitted(payload: CaptureCommittedEventDTO): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC_CHANNELS.CAPTURE_COMMITTED, payload)
    }
  }

  public markQuitting(): void {
    this.isQuitting = true
  }

  public getIsQuitting(): boolean {
    return this.isQuitting
  }

  public quitApplication(): void {
    this.isQuitting = true
    globalShortcut.unregisterAll()
    if (this.reminderWindow && !this.reminderWindow.isDestroyed()) {
      this.reminderWindow.destroy()
      this.reminderWindow = null
    }
    if (this.captureWindow && !this.captureWindow.isDestroyed()) {
      this.captureWindow.destroy()
      this.captureWindow = null
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.destroy()
      this.mainWindow = null
    }
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
    app.quit()
  }
}
