import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export { formatVietnameseDeadline } from '@shared/date-format'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * Default Framer Motion spring per Ocean Glass UI specification (Section 10.2)
 */
export const OCEAN_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32
}
