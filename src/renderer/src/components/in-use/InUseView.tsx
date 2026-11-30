/**
 * The "In use on another PC" page (07 §15.5; 02_AppFlow.md §3.1): the PC, the
 * person and since when, and Try again, Take over (only for a lease that
 * isn't fresh) and Quit. On a network folder whose lock hasn't been seen to
 * move (`checking`, P6.3c) it says it is checking whether that PC is still
 * using the folder, with a busy indicator and no Take over, for up to 75
 * seconds (07 §58.2 item 4, §62 row 5). A presenter (03_UI_Spec §7.1, OD-2):
 * props in, callbacks out; useInUse.ts holds the address and the choices.
 */
import type { ReactNode } from 'react'
import { LogOut, MonitorSmartphone, RefreshCw, ShieldAlert } from 'lucide-react'
import type { InUseChoice, InUseView as InUseShown } from '@shared/in-use'
import { PRODUCT_NAME } from '@shared/product'
import { formatDateTime } from '../../lib/format'
import { BrandMark } from '../layout/BrandMark'
import { Fact, GlassButton, GlassPanel, Loading } from '../ui'

/** The page's frame, as the unlock page draws it. */
export function InUseFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="relative flex h-full flex-col" data-app-shell>
      <div className="app-backdrop" aria-hidden />
      <div className="app-grain" aria-hidden />
      <header className="relative z-10 flex h-12 shrink-0 items-center gap-2.5 pl-6">
        <BrandMark size={22} />
        <span className="whitespace-nowrap text-[12.5px] font-semibold tracking-[0.18em] text-fg">{PRODUCT_NAME}</span>
      </header>
      <main className="relative z-10 flex flex-1 items-start justify-center overflow-y-auto px-6 pb-12 pt-4">
        <div className="w-full max-w-2xl animate-rise-in">{children}</div>
      </main>
    </div>
  )
}

/**
 * @prop view         The lease as last read (src/shared/in-use.ts).
 * @prop pending      The choice being answered: every button is off, and its own shows as busy.
 * @prop canTakeOver  Shows Take over (a lease that isn't fresh).
 * @prop onTryAgain   Reads the lease again.
 * @prop onTakeOver   Asks, then takes the folder over.
 * @prop onQuit       Closes the app.
 */
export interface InUseViewProps {
  view: InUseShown
  pending: InUseChoice | null
  canTakeOver: boolean
  onTryAgain: () => void
  onTakeOver: () => void
  onQuit: () => void
}

export function InUseView({ view, pending, canTakeOver, onTryAgain, onTakeOver, onQuit }: InUseViewProps): JSX.Element {
  const who = view.pc ? (
    <>
      <span className="font-medium text-fg">{view.pc}</span>
      {view.user ? ` (${view.user})` : ''}
    </>
  ) : null
  const since = view.since ? ` since ${formatDateTime(view.since)}` : ''
  // Today's lease always has a heartbeat; a network folder's lock has none, and is stale after 75 seconds of a still counter.
  const lastHeard = view.heartbeat ? formatDateTime(view.heartbeat) : null
  const busy = pending !== null
  return (
    <InUseFrame>
      <div className="mb-6 flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-warning-soft text-warning" aria-hidden>
          {view.state === 'fresh' || view.state === 'checking' ? <MonitorSmartphone size={22} strokeWidth={1.7} /> : <ShieldAlert size={22} strokeWidth={1.7} />}
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[26px] font-semibold leading-8 tracking-[-0.01em] text-fg">In use on another PC</h1>
          <p className="mt-1 text-sm leading-6 text-fg-muted" data-testid="in-use-lead">
            {view.state === 'fresh' && who ? (
              <>
                The data folder is in use on {who}
                {since}. Try again when it has closed the app.
              </>
            ) : view.state === 'checking' ? (
              <>
                Checking whether {who ?? 'the other PC'} is still using the folder… It has had the data folder open{since}.
              </>
            ) : view.state === 'stale' && who ? (
              <>
                The data folder was last open on {who}
                {since}, but that PC hasn’t been heard from{lastHeard ? ` since ${lastHeard}` : ' for over 75 seconds'}. It may have closed without letting go of the folder.
              </>
            ) : (
              <>The data folder’s lease file can’t be read, so the PC that last had it open isn’t known.</>
            )}
          </p>
        </div>
      </div>
      <GlassPanel tone="raised" padding="lg">
        <p className="text-[13px] leading-5 text-fg-muted">
          One PC at a time can use the data folder, never two at once, so {PRODUCT_NAME} doesn’t open it here while another PC has it.
          {canTakeOver ? ` Take it over only if ${PRODUCT_NAME} is closed on that PC.` : ''}
        </p>
        {view.state === 'checking' && (
          <div className="mt-3" data-testid="in-use-checking">
            <Loading inline size="sm" label="Watching for a sign that it’s still in use, for up to 75 seconds…" />
          </div>
        )}
        {view.pc && (
          <dl className="mt-4 grid gap-4 sm:grid-cols-3">
            <Fact label="PC">{view.pc}</Fact>
            <Fact label="Person">{view.user ?? '—'}</Fact>
            <Fact label="Since">{formatDateTime(view.since)}</Fact>
          </dl>
        )}
        <div className="hairline mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <GlassButton variant="ghost" icon={LogOut} onClick={onQuit} disabled={busy} loading={pending === 'quit'} data-testid="in-use-quit">
            Quit
          </GlassButton>
          <div className="flex flex-wrap items-center gap-2">
            {canTakeOver && (
              <GlassButton variant="danger" onClick={onTakeOver} disabled={busy} loading={pending === 'take-over'} data-testid="in-use-take-over">
                Take over
              </GlassButton>
            )}
            <GlassButton variant="primary" icon={RefreshCw} onClick={onTryAgain} disabled={busy} loading={pending === 'try-again'} data-testid="in-use-try-again">
              Try again
            </GlassButton>
          </div>
        </div>
      </GlassPanel>
      <p className="mt-4 px-1 text-[12.5px] leading-5 text-fg-subtle" aria-live="polite">
        Checked at {formatDateTime(view.checked)}.
      </p>
    </InUseFrame>
  )
}
