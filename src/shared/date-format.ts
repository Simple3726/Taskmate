import { DEFAULT_TIMEZONE } from './constants'

const VI_WEEKDAYS: Record<number, string> = {
  0: 'Chủ nhật',
  1: 'Thứ 2',
  2: 'Thứ 3',
  3: 'Thứ 4',
  4: 'Thứ 5',
  5: 'Thứ 6',
  6: 'Thứ 7'
}

/**
 * Returns YYYY-MM-DD in the configured timezone (default Asia/Ho_Chi_Minh)
 * with zero UTC day-shift bugs.
 */
export function getTodayFloatingDate(
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  return formatter.format(now)
}

/**
 * Adds calendar days to a YYYY-MM-DD floating date string using pure integer calendar math.
 */
export function addDaysToFloatingDate(floatingDate: string, deltaDays: number): string {
  const parts = floatingDate.split('-')
  if (parts.length !== 3) return floatingDate

  const year = Number(parts[0])
  const month = Number(parts[1])
  const day = Number(parts[2])
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return floatingDate
  }

  const utcAnchor = new Date(Date.UTC(year, month - 1, day + deltaDays))
  const yyyy = String(utcAnchor.getUTCFullYear()).padStart(4, '0')
  const mm = String(utcAnchor.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(utcAnchor.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function isFloatingDateOverdue(
  dueDate: string | null | undefined,
  todayDate: string = getTodayFloatingDate()
): boolean {
  if (!dueDate) return false
  return dueDate < todayDate
}

/**
 * Formats separated floating due_date (YYYY-MM-DD) and due_time (HH:mm | null)
 * into human-friendly Vietnamese without UTC timezone shifting.
 * Examples:
 * - ("2026-12-11", "14:00") -> "Thứ 6, 11/12 • 14:00"
 * - ("2026-12-11", null)    -> "Thứ 6, 11/12 (cả ngày)"
 */
export function formatVietnameseDeadline(
  dueDate: string | null | undefined,
  dueTime?: string | null,
  referenceYear?: number
): string | null {
  if (!dueDate) return null

  const parts = dueDate.split('-')
  if (parts.length !== 3) return dueDate

  const year = Number(parts[0])
  const month = Number(parts[1])
  const day = Number(parts[2])

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return dueDate
  }

  const localDate = new Date(year, month - 1, day)
  if (
    localDate.getFullYear() !== year ||
    localDate.getMonth() !== month - 1 ||
    localDate.getDate() !== day
  ) {
    return dueDate
  }

  const weekdayLabel = VI_WEEKDAYS[localDate.getDay()] ?? ''
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  const currentYear = referenceYear ?? new Date().getFullYear()
  const datePart = year === currentYear ? `${dd}/${mm}` : `${dd}/${mm}/${year}`

  if (dueTime && dueTime.trim().length > 0) {
    return `${weekdayLabel}, ${datePart} • ${dueTime.trim()}`
  }

  return `${weekdayLabel}, ${datePart} (cả ngày)`
}
