/**
 * The unlock page, drawn (02_AppFlow §3.2): the full-window frame with the
 * mark and name, and in it Opening…, the problem with Try again, Nothing to
 * unlock, Unlocked with the key's fingerprint, or the form: why the key file
 * didn't open the database, the 13 boxes for the key from the recovery
 * sheet, Close AETERNA CRM and Unlock, and the help when there is no sheet
 * to hand. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useUnlockApp(). Owned by the
 * backup domain.
 */
import type { ReactNode } from 'react'
import { CircleCheck, KeyRound, LifeBuoy, LogOut } from 'lucide-react'
import type { UnlockProblem } from '@shared/contracts/backup'
import { PRODUCT_NAME, SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { focusMarked } from '../../lib/focus'
import { BrandMark } from '../layout/BrandMark'
import { EmptyState, GlassButton, GlassPanel, Loading, LoadProblem, Reference } from '../ui'
import { RecoveryKeyInput } from './RecoveryKeyInput'
import type { UnlockAppState } from './useUnlockApp'

const WHY: Record<UnlockProblem, { title: string; body: string }> = {
  missing_key: {
    title: 'The database key file is missing',
    body: 'The practice database is still on this computer and nothing in it has changed, but the file holding its key isn’t there, so it can’t be opened.'
  },
  unreadable_key: {
    title: 'The database key file is damaged',
    body: 'The practice database is still on this computer and nothing in it has changed, but the file holding its key can’t be read, so it can’t be opened.'
  },
  wrong_key: {
    title: 'The database key file holds the wrong key',
    body: 'The key file beside the practice database doesn’t open it (it may have been copied from another computer). Nothing has been changed.'
  }
}

function Page({ children }: { children: ReactNode }): JSX.Element {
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

export type UnlockAppViewProps = UnlockAppState

export function UnlockAppView(state: UnlockAppViewProps): JSX.Element {
  if (state.stage === 'loading') {
    return (
      <Page>
        <Loading label="Opening…" />
      </Page>
    )
  }
  if (state.stage === 'loadProblem') {
    return (
      <Page>
        <LoadProblem title="The unlock page couldn’t start" error={state.error} onRetry={state.onRetry} retrying={state.retrying} />
      </Page>
    )
  }
  if (state.stage === 'nothingToUnlock') {
    return (
      <Page>
        <EmptyState icon={CircleCheck} tone="success" title="Nothing to unlock" body={`The practice database is open. Close this window and carry on in ${PRODUCT_NAME}.`} />
      </Page>
    )
  }
  if (state.stage === 'unlocked') {
    return (
      <Page>
        <EmptyState
          icon={CircleCheck}
          tone="success"
          title="Unlocked"
          body={
            <>
              The key (fingerprint <Reference className="font-medium text-fg">{state.fingerprint}</Reference>) opened the practice database and is saved in its key file again. {PRODUCT_NAME} is opening.
            </>
          }
        />
      </Page>
    )
  }

  const { problem, dataFolder, groups, onGroups, error, submit, unlocking, quit, quitting } = state
  const why = WHY[problem]
  return (
    <Page>
      <div className="mb-6 flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-warning-soft text-warning" aria-hidden>
          <KeyRound size={22} strokeWidth={1.7} />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[26px] font-semibold leading-8 tracking-[-0.01em] text-fg">Unlock the practice database</h1>
          <p className="mt-1 text-sm leading-6 text-fg-muted">
            <span className="font-medium text-fg">{why.title}.</span> {why.body}
          </p>
        </div>
      </div>
      <GlassPanel tone="raised" padding="lg">
        {/* The page opens for this one task, so its form puts focus on the key's first box. */}
        <form
          ref={focusMarked}
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <p className="mb-4 text-[13px] leading-5 text-fg-muted">
            Type the key from the recovery sheet a partner printed or saved. Nothing is changed until the key is known to open the database.
          </p>
          <RecoveryKeyInput groups={groups} onChange={onGroups} error={error} firstFocus disabled={unlocking} onSubmit={submit} />
          <div className="hairline mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <GlassButton variant="ghost" icon={LogOut} onClick={quit} disabled={unlocking} loading={quitting}>
              Close {PRODUCT_NAME}
            </GlassButton>
            <GlassButton type="submit" variant="primary" icon={KeyRound} loading={unlocking} data-testid="unlock-submit">
              Unlock
            </GlassButton>
          </div>
        </form>
      </GlassPanel>
      <section aria-label="Help" className="mt-5 flex items-start gap-3 px-1 text-[13px] leading-5 text-fg-muted">
        <LifeBuoy size={16} className="mt-0.5 shrink-0 text-fg-subtle" aria-hidden />
        <p>
          No recovery sheet to hand? The database can’t be opened without its key, and nothing here changes it. Close {PRODUCT_NAME} and find the sheet, or put the key file back from a copy of the data folder
          {dataFolder ? (
            <>
              {' '}
              (<span className="break-all text-fg">{dataFolder}</span>)
            </>
          ) : null}
          . Help: {SUPPORT_EMAIL}, {SUPPORT_PHONE}.
        </p>
      </section>
    </Page>
  )
}
