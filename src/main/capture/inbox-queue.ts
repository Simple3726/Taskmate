import { SETTING_KEYS } from '@shared/constants'
import type { CaptureSubmitResultDTO } from '@shared/ipc-schemas'
import type { TaskParser } from '@main/ai/types'
import type { DatabaseContext } from '@main/db/connection'
import { listPendingCaptures } from '@main/db/repositories/capture-repo'
import { getSetting } from '@main/db/repositories/settings-repo'
import { retryCaptureWithAi } from './inbox-service'

export const INBOX_RETRY_MIN_INTERVAL_MS = 2000

export interface InboxAutoRetryQueueOptions {
  dbCtx: DatabaseContext
  taskParser: TaskParser
  minIntervalMs?: number
  sleepFn?: (ms: number) => Promise<void>
  now?: () => Date
  onItemProcessed?: (result: CaptureSubmitResultDTO) => void
}

/**
 * FR-07: Automatic background processor for `pending` Inbox captures on reconnect.
 * Enforces max 1 request per 2 seconds, mutex lock against overlapping runs,
 * and respects the `auto_process_inbox` setting toggle.
 */
export class InboxAutoRetryQueue {
  private readonly dbCtx: DatabaseContext
  private readonly taskParser: TaskParser
  private readonly minIntervalMs: number
  private readonly sleepFn: (ms: number) => Promise<void>
  private readonly nowFn: () => Date
  private readonly onItemProcessed?: (result: CaptureSubmitResultDTO) => void

  private isProcessing = false
  private periodicTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: InboxAutoRetryQueueOptions) {
    this.dbCtx = options.dbCtx
    this.taskParser = options.taskParser
    this.minIntervalMs = options.minIntervalMs ?? INBOX_RETRY_MIN_INTERVAL_MS
    this.sleepFn =
      options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.nowFn = options.now ?? (() => new Date())
    this.onItemProcessed = options.onItemProcessed
  }

  public isEnabled(): boolean {
    const raw = getSetting(this.dbCtx, SETTING_KEYS.AUTO_PROCESS_INBOX)
    return raw === null ? true : raw !== 'false'
  }

  public startPeriodicCheck(pollIntervalMs: number = 60_000): void {
    this.stop()
    this.periodicTimer = setInterval(() => {
      void this.processPendingQueue()
    }, pollIntervalMs)
  }

  public stop(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer)
      this.periodicTimer = null
    }
  }

  public async processPendingQueue(): Promise<{
    processed: number
    succeeded: number
    stoppedDueToNetwork: boolean
  }> {
    if (this.isProcessing || !this.isEnabled()) {
      return { processed: 0, succeeded: 0, stoppedDueToNetwork: false }
    }

    const pendingItems = listPendingCaptures(this.dbCtx)
    if (pendingItems.length === 0) {
      return { processed: 0, succeeded: 0, stoppedDueToNetwork: false }
    }

    this.isProcessing = true
    let processed = 0
    let succeeded = 0
    let stoppedDueToNetwork = false

    try {
      for (let i = 0; i < pendingItems.length; i++) {
        if (!this.isEnabled()) break

        const capture = pendingItems[i]!
        if (i > 0 && this.minIntervalMs > 0) {
          await this.sleepFn(this.minIntervalMs)
        }

        const result = await retryCaptureWithAi(this.dbCtx, capture.id, {
          taskParser: this.taskParser,
          now: this.nowFn()
        })

        processed++
        this.onItemProcessed?.(result)

        if (result.mode === 'queued_inbox') {
          // Still offline or rate-limited -> stop immediately and wait for next reconnect/poll
          stoppedDueToNetwork = true
          break
        }

        if (
          result.mode === 'ai_parsed' ||
          result.mode === 'manual_created' ||
          result.mode === 'needs_answer' ||
          result.mode === 'skipped_inbox'
        ) {
          succeeded++
        }
      }
    } finally {
      this.isProcessing = false
    }

    return { processed, succeeded, stoppedDueToNetwork }
  }
}
