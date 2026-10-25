/**
 * Report a problem: a detailed report for Bitopi's debug support
 * (debug-support@bitopi.co.uk), made by the main process (system/problems.ts).
 *
 * Opened from About and help, the Help menu, the sign-in screen, a screen that
 * stopped working (its error comes with it), or the notice after an error in
 * the background. The person can add what they were doing, read the analysis
 * and the whole report, then send it: by the practice's own email when one is
 * set up, otherwise in the mail app. Nothing is sent without them.
 */
import { useEffect, useId, useState } from 'react'
import { create } from 'zustand'
import { AlertTriangle, Copy, FolderOpen, Mail, Send, X } from 'lucide-react'
import { COMPANY, DEBUG_SUPPORT_EMAIL } from '@shared/product'
import type { ProblemInput, ProblemNotice, ProblemReport as Report, ProblemSendResult } from '@shared/types'
import { Modal } from '@renderer/components/ui/Modal'
import { primaryButton, quietButton } from '@renderer/components/forms/FormDialog'
import { useUiStore } from '@renderer/stores/ui'

interface ProblemState {
  request: ProblemInput | null
  /** Counts each opening, so a new request starts a fresh dialog. */
  seq: number
  /** An error in the background, offered as a report until it is dismissed. */
  notice: ProblemNotice | null
  open: (input: ProblemInput) => void
  close: () => void
  setNotice: (notice: ProblemNotice | null) => void
}

export const useProblemStore = create<ProblemState>((set) => ({
  request: null,
  seq: 0,
  notice: null,
  open: (input) => set((s) => ({ request: input, seq: s.seq + 1 })),
  close: () => set({ request: null }),
  setNotice: (notice) => set({ notice })
}))

/** Opens Report a problem; an error, when given, goes into the report. */
export function reportProblem(input: Partial<ProblemInput> = {}): void {
  useProblemStore.getState().open({ kind: input.kind ?? 'request', ...input })
}

/** The window as it is now, for the report. */
function view(): ProblemInput['view'] {
  try {
    return { size: `${window.innerWidth}×${window.innerHeight}`, scale: window.devicePixelRatio, effects: useUiStore.getState().hardwareTier }
  } catch {
    return undefined
  }
}

type Stage = 'write' | 'making' | 'ready' | 'sending' | 'sent'

/** Mounted once, outside the app's error boundaries, so it still opens when the app itself has failed. */
export function ProblemReportHost(): JSX.Element {
  const request = useProblemStore((s) => s.request)
  const seq = useProblemStore((s) => s.seq)
  const close = useProblemStore((s) => s.close)

  // Help → Report a problem…, signed in or not.
  useEffect(() => window.api.menu?.onAction((action) => action === 'report-problem' && reportProblem({ kind: 'request' })), [])
  // An error in the background, after the app opened: offer a report.
  useEffect(() => window.api.problem?.onOccurred((n) => useProblemStore.getState().setNotice(n)), [])

  return (
    <>
      {request && <ReportDialog key={seq} request={request} onClose={close} />}
      <BackgroundNotice />
    </>
  )
}

function ReportDialog({ request, onClose }: { request: ProblemInput; onClose: () => void }): JSX.Element {
  const id = useId()
  const [stage, setStage] = useState<Stage>('write')
  const [note, setNote] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [result, setResult] = useState<ProblemSendResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const busy = stage === 'making' || stage === 'sending'

  const make = async (): Promise<void> => {
    setStage('making')
    setProblem(null)
    const r = await window.api.problem.make({ ...request, note: note.trim() || undefined, view: view() }).catch((e: unknown) => ({ ok: false as const, error: String(e) }))
    if (r.ok) {
      setReport(r.data)
      setStage('ready')
    } else {
      setProblem(`The report couldn’t be made: ${r.error}`)
      setStage('write')
    }
  }

  const send = async (via?: 'mail-app'): Promise<void> => {
    if (!report) return
    setStage('sending')
    setProblem(null)
    const r = await window.api.problem.send(report.id, via).catch((e: unknown) => ({ ok: false as const, error: String(e) }))
    if (r.ok) {
      setResult(r.data)
      setStage('sent')
    } else {
      setProblem(r.error)
      setStage('ready')
    }
  }

  const copy = async (): Promise<void> => {
    if (!report) return
    const r = await window.api.problem.copy(report.id)
    if (r.ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } else setProblem(r.error)
  }

  const showFile = async (): Promise<void> => {
    if (!report) return
    const r = await window.api.problem.showFile(report.id)
    if (!r.ok) setProblem(r.error)
  }

  const direct = report?.route === 'direct'

  return (
    <Modal open onClose={busy ? undefined : onClose} labelledBy={`${id}-title`} describedBy={`${id}-about`} width="max-w-2xl" padded={false} className="flex max-h-[88vh] flex-col">
      <header className="flex items-start gap-3 border-b border-white/10 px-6 py-5">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="text-lg font-light text-white/95">
            Report a problem
          </h2>
          <p id={`${id}-about`} className="mt-1 text-sm leading-relaxed text-white/65">
            This makes a detailed report for {COMPANY}’s support team: what went wrong, the likely cause, and this copy’s version, system, start-up log and recent errors. It holds no client records, and you can read it before it goes to {DEBUG_SUPPORT_EMAIL}.
          </p>
        </div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-1.5 text-white/60 hover:bg-white/[0.06] hover:text-white/90 disabled:opacity-40">
          <X aria-hidden size={16} />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {request.error && (
          <div className="flex gap-3 rounded-xl border border-rose-400/25 bg-rose-500/[0.07] px-4 py-3" data-testid="problem-error">
            <AlertTriangle aria-hidden size={16} className="mt-0.5 flex-shrink-0 text-rose-300" />
            <p className="min-w-0 break-words text-sm text-rose-50/90">
              {request.where ? <span className="text-rose-200/80">{request.where}: </span> : null}
              {request.error.message}
            </p>
          </div>
        )}

        {(stage === 'write' || stage === 'making') && (
          <label className="flex flex-col gap-1.5 text-sm text-white/75">
            What were you doing when it happened? <span className="text-xs text-white/50">Optional, and helps a lot. Leave out clients’ details.</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              disabled={busy}
              className="mt-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm leading-relaxed text-white/90 placeholder:text-white/40 focus:border-aether/50 focus:outline-none"
              placeholder="For example: I opened a client file and chose Save on the pensions register."
              data-testid="problem-note"
            />
          </label>
        )}

        {report && stage !== 'write' && stage !== 'making' && (
          <>
            <section aria-labelledby={`${id}-analysis`} className="space-y-3" data-testid="problem-findings">
              <h3 id={`${id}-analysis`} className="text-sm font-medium text-white/85">
                {report.findings.length > 1 ? 'Likely causes' : 'Likely cause'}
              </h3>
              <ol className="space-y-3">
                {report.findings.map((f) => (
                  <li key={f.cause} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                    <p className="text-sm text-white/85">{f.cause}</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/65 marker:text-white/35">
                      {f.tryThis.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </section>
            <details className="group rounded-xl border border-white/10 bg-white/[0.02]">
              <summary className="cursor-pointer rounded-xl px-4 py-2.5 text-sm text-white/75 hover:text-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-aether">
                Read the whole report <span className="text-white/45">({report.id})</span>
              </summary>
              <pre tabIndex={0} aria-label="The whole report" className="max-h-72 overflow-auto whitespace-pre-wrap break-words border-t border-white/10 px-4 py-3 font-mono text-[11px] leading-relaxed text-white/70" data-testid="problem-text">
                {report.text}
              </pre>
            </details>
            {report.file && <p className="break-all text-xs text-white/50">Saved on this computer: {report.file}</p>}
          </>
        )}

        {stage === 'sent' && result && (
          <p role="status" className="rounded-xl border border-emerald-300/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-50" data-testid="problem-sent">
            {result.via === 'direct'
              ? `Sent to ${DEBUG_SUPPORT_EMAIL} with the practice’s email. Thank you: it will be looked into for an update.`
              : result.onClipboard
                ? `Your mail app should now be open with an email to ${DEBUG_SUPPORT_EMAIL}. The whole report is on the clipboard: paste it into the email (Ctrl+V, or Cmd+V on a Mac), then send it.`
                : `Your mail app should now be open with the report in an email to ${DEBUG_SUPPORT_EMAIL}. Check it, then send it.`}
          </p>
        )}
        {problem && (
          <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100" data-testid="problem-alert">
            {problem}
          </p>
        )}
        {copied && (
          <p role="status" className="sr-only">
            The report is on the clipboard.
          </p>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 px-6 py-4">
        {(stage === 'write' || stage === 'making') && (
          <>
            <button type="button" className={quietButton} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={primaryButton} onClick={() => void make()} disabled={busy} data-testid="problem-make">
              {stage === 'making' ? 'Making the report…' : 'Make the report'}
            </button>
          </>
        )}
        {report && (stage === 'ready' || stage === 'sending' || stage === 'sent') && (
          <>
            <div className="mr-auto flex flex-wrap gap-2">
              <button type="button" className={quietButton} onClick={() => void copy()} disabled={busy} data-testid="problem-copy">
                <span className="inline-flex items-center gap-1.5">
                  <Copy aria-hidden size={13} /> {copied ? 'Copied' : 'Copy'}
                </span>
              </button>
              {report.file && (
                <button type="button" className={quietButton} onClick={() => void showFile()} disabled={busy} data-testid="problem-show-file">
                  <span className="inline-flex items-center gap-1.5">
                    <FolderOpen aria-hidden size={13} /> Show the file
                  </span>
                </button>
              )}
            </div>
            {stage === 'sent' ? (
              <button type="button" className={primaryButton} onClick={onClose} data-testid="problem-done">
                Done
              </button>
            ) : (
              <>
                {direct && (
                  <button type="button" className={quietButton} onClick={() => void send('mail-app')} disabled={busy}>
                    <span className="inline-flex items-center gap-1.5">
                      <Mail aria-hidden size={13} /> Use the mail app
                    </span>
                  </button>
                )}
                <button type="button" className={primaryButton} onClick={() => void send()} disabled={busy} data-testid="problem-send">
                  <span className="inline-flex items-center gap-1.5">
                    {direct ? <Send aria-hidden size={13} /> : <Mail aria-hidden size={13} />}
                    {stage === 'sending' ? 'Sending…' : direct ? 'Send to support' : 'Email it to support'}
                  </span>
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </Modal>
  )
}

/** After an error in the background: a quiet notice, at the foot of the window, offering a report. */
function BackgroundNotice(): JSX.Element | null {
  const notice = useProblemStore((s) => s.notice)
  const setNotice = useProblemStore((s) => s.setNotice)
  if (!notice) return null
  return (
    <div role="status" className="fixed bottom-5 left-1/2 z-[60] flex w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-3 rounded-2xl border border-amber-300/25 bg-[#17130b]/95 px-4 py-3 shadow-2xl backdrop-blur" data-testid="problem-notice">
      <AlertTriangle aria-hidden size={16} className="mt-0.5 flex-shrink-0 text-amber-300" />
      <p className="min-w-0 flex-1 text-sm text-amber-50/90">
        Something went wrong in the background. Your work is saved. <span className="text-amber-100/60">{notice.summary}</span>
      </p>
      <div className="flex flex-shrink-0 gap-2">
        <button
          type="button"
          className="rounded-lg bg-amber-300/90 px-3 py-1.5 text-xs font-medium text-black hover:bg-amber-300"
          onClick={() => {
            setNotice(null)
            reportProblem({ kind: 'error', summary: notice.summary, error: notice.error, where: 'In the background' })
          }}
        >
          Report it
        </button>
        <button type="button" className="rounded-lg px-2 py-1.5 text-xs text-amber-50/70 hover:bg-white/[0.06]" onClick={() => setNotice(null)}>
          Dismiss
        </button>
      </div>
    </div>
  )
}
