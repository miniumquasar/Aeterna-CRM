import { useId, useState, type ReactNode } from 'react'
import type { IssuedKey, Result } from '../../api'

export const longDate = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export const todayIso = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

export function Problem({ text }: { text: string | null }): JSX.Element | null {
  if (!text) return null
  return (
    <p className="notice bad" role="alert">
      {text}
    </p>
  )
}

export function Done({ text }: { text: string | null }): JSX.Element | null {
  if (!text) return null
  return (
    <p className="notice ok" role="status">
      {text}
    </p>
  )
}

/** Runs one request to the main process, with its busy state and its problem. */
export function useRequest(): {
  busy: boolean
  problem: string | null
  setProblem: (p: string | null) => void
  run: <T>(request: Promise<Result<T>>) => Promise<T | null>
} {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const run = async <T,>(request: Promise<Result<T>>): Promise<T | null> => {
    setBusy(true)
    setProblem(null)
    try {
      const r = await request
      if (!r.ok) {
        setProblem(r.error)
        return null
      }
      return r.data
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}

export const TERMS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '12m', label: '12 months' },
  { value: '24m', label: '24 months' },
  { value: '6m', label: '6 months' },
  { value: '3m', label: '3 months' },
  { value: '1m', label: '1 month' },
  { value: '30d', label: '30 days' }
]

export function TermField({ value, onChange }: { value: string; onChange: (v: string) => void }): JSX.Element {
  return (
    <Field label="Term" hint="The renewal price covers 12 months.">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {TERMS.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
    </Field>
  )
}

/** A key just made or shown: what it covers, the key, and the email that carries it. */
export function KeyResult({ issued, heading, note }: { issued: IssuedKey; heading: string; note?: string | null }): JSX.Element {
  const [to, setTo] = useState('')
  const { busy, problem, run } = useRequest()
  const [copied, setCopied] = useState<string | null>(null)
  const id = useId()
  const copy = async (what: 'key' | 'email'): Promise<void> => {
    const ok = await run(window.desk.copy(what === 'key' ? issued.key : issued.emailBody))
    if (ok !== null) setCopied(what === 'key' ? 'The key is on the clipboard.' : 'The email is on the clipboard.')
  }
  return (
    <section className="card" aria-labelledby={`${id}-h`} data-testid="key-result">
      <div className="page-head">
        <h2 id={`${id}-h`}>{heading}</h2>
        <p className="muted">{issued.description}</p>
        {note && <p className="notice">{note}</p>}
      </div>
      <div className="key" data-testid="key-text" aria-label="The licence key">
        {issued.key}
      </div>
      <div className="row">
        <button type="button" className="btn primary" onClick={() => void copy('key')} disabled={busy}>
          Copy the key
        </button>
        <button type="button" className="btn" onClick={() => void copy('email')} disabled={busy}>
          Copy the email
        </button>
      </div>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 260px' }}>
          <Field label="The firm’s email address" hint="Opens the email in your mail app, ready to check and send.">
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="accounts@firm.example" autoComplete="off" />
          </Field>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => void run(window.desk.email({ to, subject: issued.emailSubject, body: issued.emailBody }))}>
          Open in mail app
        </button>
      </div>
      <Done text={copied} />
      <Problem text={problem} />
      <details>
        <summary>See the email</summary>
        <p className="small muted" style={{ margin: '8px 0 4px' }}>
          Subject: {issued.emailSubject}
        </p>
        <div className="email">{issued.emailBody}</div>
      </details>
    </section>
  )
}
