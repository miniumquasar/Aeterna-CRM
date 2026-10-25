import { useEffect, useState, type ReactNode } from 'react'
import { GlassCard } from '@aether/primitives/GlassCard'
import type { IpcResult } from '@shared/types'

export const inputClass =
  'w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/85 placeholder:text-white/50 focus:border-aether/40 focus:outline-none disabled:opacity-50'

/** A box that sits beside other things in a row, with its own width (add w-40, say): inputClass without w-full. */
export const inlineInputClass = inputClass.replace('w-full ', '')
export const smallButton =
  'rounded-lg border border-white/15 px-2.5 py-1 text-xs text-white/75 hover:bg-white/[0.06] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'
export const dangerButton =
  'rounded-lg border border-rose-400/30 px-2.5 py-1 text-xs text-rose-200/90 hover:bg-rose-500/10 disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Local calendar date, the way the practice reads it. */
export const todayLocal = (): string => iso(new Date())

export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  return iso(d)
}

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000)

export const formatDate = (value: string | null): string =>
  value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

/** "Renews in 12 days", "Renewal 3 days overdue" and the like. */
export function dueText(due: string | null, today: string, soon = 'Renews', late = 'Renewal'): { text: string; tone: 'quiet' | 'soon' | 'late' } | null {
  if (!due) return null
  const days = daysBetween(today, due)
  if (days < 0) return { text: `${late} ${-days} day${days === -1 ? '' : 's'} overdue`, tone: 'late' }
  if (days === 0) return { text: `${soon} today`, tone: 'soon' }
  return { text: `${soon} in ${days} day${days === 1 ? '' : 's'}`, tone: days <= 30 ? 'soon' : 'quiet' }
}

export const toneClass = { quiet: 'text-white/60', soon: 'text-amber-200/90', late: 'text-rose-300' } as const

/** Unwraps an IpcResult, sending the error message to onError. */
export async function call<T>(promise: Promise<IpcResult<T>>, onError: (message: string) => void): Promise<T | null> {
  try {
    const r = await promise
    if (r.ok) return r.data
    onError(r.error)
    return null
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err))
    return null
  }
}

export function Section({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <GlassCard glow="none" className="p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-white/90">{title}</h2>
          {description && <p className="mt-1 max-w-prose text-sm text-white/50">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </GlassCard>
  )
}

export function Field({ label, hint, error, warning, children }: { label: string; hint?: string; error?: string | null; warning?: string | null; children: ReactNode }): JSX.Element {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-white/55">{label}</span>
      {children}
      {error ? <span className="text-xs text-rose-300">{error}</span> : warning ? <span className="text-xs text-amber-200/85">{warning}</span> : hint ? <span className="text-xs text-white/60">{hint}</span> : null}
    </label>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }): JSX.Element {
  const cls =
    tone === 'error'
      ? 'border-rose-400/30 bg-rose-500/10 text-rose-100/90'
      : tone === 'warn'
        ? 'border-amber-300/30 bg-amber-400/10 text-amber-100/90'
        : 'border-white/10 bg-white/[0.03] text-white/65'
  return (
    <p role={tone === 'error' ? 'alert' : undefined} className={`whitespace-pre-line rounded-xl border px-3 py-2 text-sm ${cls}`}>
      {children}
    </p>
  )
}

/**
 * Shows a secret on request, then hides it again after `seconds`. The thin bar
 * under it drains over that time, so nobody has to guess how long it stays.
 */
export function SecretReveal({ load, seconds = 30, onShown }: { load: () => Promise<string | null>; seconds?: number; onShown?: () => void }): JSX.Element {
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [draining, setDraining] = useState(false)

  useEffect(() => {
    if (value === null) return
    setDraining(false)
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setDraining(true))
    })
    const hide = window.setTimeout(() => setValue(null), seconds * 1000)
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
      window.clearTimeout(hide)
    }
  }, [value, seconds])

  const show = async (): Promise<void> => {
    setBusy(true)
    const v = await load()
    setBusy(false)
    if (v !== null) {
      setValue(v)
      onShown?.()
    }
  }

  const copy = async (): Promise<void> => {
    if (value === null) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  if (value === null) {
    return (
      <button type="button" className={smallButton} onClick={() => void show()} disabled={busy}>
        {busy ? 'Opening…' : 'Show'}
      </button>
    )
  }
  return (
    <span className="inline-flex max-w-full flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <code className="select-all whitespace-pre-wrap break-all rounded-lg bg-black/30 px-2 py-1 font-mono text-sm text-white/90">{value}</code>
        <button type="button" className={smallButton} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className={smallButton} onClick={() => setValue(null)}>
          Hide
        </button>
      </span>
      <span aria-hidden className="block h-0.5 w-full overflow-hidden rounded bg-white/10">
        <span
          className="block h-full bg-aether/60 motion-reduce:hidden"
          style={{ width: draining ? '0%' : '100%', transition: draining ? `width ${seconds}s linear` : 'none' }}
        />
      </span>
    </span>
  )
}
