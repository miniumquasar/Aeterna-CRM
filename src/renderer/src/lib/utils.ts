import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { differenceInDays, parseISO, isValid, format } from 'date-fns'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export type DeadlineStatus = 'ok' | 'warn' | 'urgent' | 'overdue' | 'none'

export function getDeadlineStatus(dateStr: string | null | undefined): DeadlineStatus {
  if (!dateStr) return 'none'
  const date = parseISO(dateStr)
  if (!isValid(date)) return 'none'
  const days = differenceInDays(date, new Date())
  if (days < 0) return 'overdue'
  if (days <= 7) return 'urgent'
  if (days <= 30) return 'warn'
  return 'ok'
}

export function formatDeadline(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  const date = parseISO(dateStr)
  if (!isValid(date)) return dateStr
  return format(date, 'dd MMM yyyy')
}

export function daysUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null
  const date = parseISO(dateStr)
  if (!isValid(date)) return null
  return differenceInDays(date, new Date())
}

export function deadlineLabel(days: number | null): string {
  if (days === null) return '—'
  if (days < 0) return `${Math.abs(days)}d overdue`
  if (days === 0) return 'Due today'
  return `${days}d`
}

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes'
  const k = 1024
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}
