/**
 * The window's own safety net, in plain DOM so it works when React or the
 * app's screens can't load.
 *
 *   watchWindowErrors   errors nothing else caught are saved on this
 *                       computer (the crash-reports folder), so a problem
 *                       report can quote them
 *   showStartFailure    the app's screens couldn't load: say so, and offer
 *                       to email a problem report to debug support
 */
import { DEBUG_SUPPORT_EMAIL } from '@shared/product'

/** Browser noise that isn't a fault. */
const IGNORED = /ResizeObserver loop|Script error\.?$/

function save(message: string, stack?: string): void {
  if (!message || IGNORED.test(message)) return
  void window.api?.sendCrashReport({ message: `[Window] ${message}`.slice(0, 2000), stack, includeSystemInfo: true }).catch(() => undefined)
}

export function watchWindowErrors(): void {
  window.addEventListener('error', (e) => save(e.message || String(e.error), e.error instanceof Error ? e.error.stack : undefined))
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason
    save(r instanceof Error ? r.message : String(r), r instanceof Error ? r.stack : undefined)
  })
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

export function showStartFailure(err: unknown): void {
  const error = err instanceof Error ? err : new Error(String(err))
  save(`The window couldn’t load: ${error.message}`, error.stack)
  const root = document.getElementById('root') ?? document.body
  root.replaceChildren()

  const page = el('main', 'flex h-screen w-screen items-center justify-center bg-void px-6 text-white')
  const card = el('div', 'w-full max-w-lg space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-8')
  card.setAttribute('role', 'alert')
  card.append(
    el('p', 'text-xs text-aether/80', 'AETERNA CRM'),
    el('h1', 'text-2xl font-light text-white/95', 'The window couldn’t open'),
    el('p', 'text-sm leading-relaxed text-white/65', 'Part of the app didn’t load. Your data isn’t affected. Please email a problem report to support, so it can be fixed in an update; then close the app and open it again.'),
    el('pre', 'max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-400/20 bg-rose-500/5 p-3 text-[11px] text-rose-100/80', error.message)
  )
  const note = el('p', 'text-sm text-white/70')
  note.setAttribute('role', 'status')
  const actions = el('div', 'flex flex-wrap gap-2')
  const email = el('button', 'rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether disabled:opacity-50', 'Email a report to support')
  const retry = el('button', 'rounded-xl border border-white/15 px-4 py-2 text-sm text-white/75 hover:bg-white/[0.06]', 'Try again')
  email.type = 'button'
  retry.type = 'button'
  email.addEventListener('click', () => {
    email.disabled = true
    note.textContent = 'Making the report…'
    void (async () => {
      try {
        const made = await window.api.problem.make({ kind: 'launch', where: 'Opening the window', summary: `The window couldn’t load: ${error.message}`, error: { message: error.message, stack: error.stack, name: error.name } })
        if (!made.ok) throw new Error(made.error)
        const sent = await window.api.problem.send(made.data.id, 'mail-app')
        if (!sent.ok) throw new Error(sent.error)
        note.textContent = sent.data.onClipboard
          ? `Your mail app should now be open with an email to ${DEBUG_SUPPORT_EMAIL}. The report is on the clipboard: paste it in, then send it.`
          : `Your mail app should now be open with the report to ${DEBUG_SUPPORT_EMAIL}. Check it, then send it.`
      } catch (e) {
        note.textContent = `The report couldn’t be made here (${e instanceof Error ? e.message : String(e)}). Please email ${DEBUG_SUPPORT_EMAIL} and say what you see.`
      } finally {
        email.disabled = false
      }
    })()
  })
  retry.addEventListener('click', () => window.location.reload())
  actions.append(email, retry)
  card.append(actions, note)
  page.append(card)
  root.append(page)
}
