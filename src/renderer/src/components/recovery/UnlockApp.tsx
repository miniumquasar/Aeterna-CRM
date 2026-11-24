/**
 * The page start-up opens when the database key is missing, damaged or wrong
 * (recoverDatabaseKey() in src/main/backup/startup.ts): unlock the practice
 * database with the key typed from its recovery sheet. App.tsx shows it
 * instead of the app when the page is opened at #/unlock. The database isn't
 * open yet, so only the unlock channels answer (the start-up hook handles
 * them itself). Once the key opens the database it is written to the key
 * file and AETERNA CRM carries on opening. Owned by the backup domain.
 */
import { useState, type ReactNode } from 'react'
import { CircleCheck, KeyRound, LifeBuoy, LogOut } from 'lucide-react'
import type { UnlockProblem } from '@shared/contracts/backup'
import { parseRecoveryKey } from '@shared/domain/recovery'
import { PRODUCT_NAME, SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { ApiCallError, errorMessage, useApiMutation, useApiQuery } from '../../lib/api'
import { BrandMark } from '../layout/BrandMark'
import { EmptyState, GlassButton, GlassPanel, Loading, LoadProblem, Reference } from '../ui'
import { RecoveryKeyInput, emptyRecoveryGroups, recoveryText } from './RecoveryKeyInput'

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

function groupOf(err: unknown): number | null {
  const m = err instanceof ApiCallError && err.field ? /^group(\d+)$/.exec(err.field) : null
  return m ? Number(m[1]) : null
}

export function UnlockApp(): JSX.Element {
  const status = useApiQuery('unlock.status', undefined, { staleTime: Infinity, retry: false })
  const [groups, setGroups] = useState<string[]>(emptyRecoveryGroups)
  const [error, setError] = useState<{ group: number | null; message: string } | null>(null)
  const unlock = useApiMutation('unlock.submit', {
    onError: (err) => setError({ group: groupOf(err), message: err.message })
  })
  const quit = useApiMutation('unlock.quit', {
    onError: (err) => setError({ group: null, message: errorMessage(err) })
  })

  if (status.isPending) {
    return (
      <Page>
        <Loading label="Opening…" />
      </Page>
    )
  }
  if (status.isError) {
    return (
      <Page>
        <LoadProblem title="The unlock page couldn’t start" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      </Page>
    )
  }
  const s = status.data
  if (!s.active || !s.problem) {
    return (
      <Page>
        <EmptyState icon={CircleCheck} tone="success" title="Nothing to unlock" body={`The practice database is open. Close this window and carry on in ${PRODUCT_NAME}.`} />
      </Page>
    )
  }
  if (unlock.isSuccess) {
    return (
      <Page>
        <EmptyState
          icon={CircleCheck}
          tone="success"
          title="Unlocked"
          body={
            <>
              The key (fingerprint <Reference className="font-medium text-fg">{unlock.data.fingerprint}</Reference>) opened the practice database and is saved in its key file again. {PRODUCT_NAME} is opening.
            </>
          }
        />
      </Page>
    )
  }

  const why = WHY[s.problem]
  const submit = (): void => {
    const check = parseRecoveryKey(recoveryText(groups))
    if (!check.ok) {
      setError({ group: check.group, message: check.message })
      return
    }
    setError(null)
    unlock.mutate({ recoveryKey: recoveryText(groups) })
  }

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
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
        <p className="mb-4 text-[13px] leading-5 text-fg-muted">
          Type the key from the recovery sheet a partner printed or saved. Nothing is changed until the key is known to open the database.
        </p>
        <RecoveryKeyInput
          groups={groups}
          onChange={(g) => {
            setGroups(g)
            setError(null)
          }}
          error={error}
          autoFocus
          disabled={unlock.isPending}
          onSubmit={submit}
        />
        <div className="hairline mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <GlassButton variant="ghost" icon={LogOut} onClick={() => quit.mutate(undefined)} disabled={unlock.isPending} loading={quit.isPending}>
            Close {PRODUCT_NAME}
          </GlassButton>
          <GlassButton type="submit" variant="primary" icon={KeyRound} loading={unlock.isPending} data-testid="unlock-submit">
            Unlock
          </GlassButton>
        </div>
        </form>
      </GlassPanel>
      <section aria-label="Help" className="mt-5 flex items-start gap-3 px-1 text-[13px] leading-5 text-fg-muted">
        <LifeBuoy size={16} className="mt-0.5 shrink-0 text-fg-subtle" aria-hidden />
        <p>
          No recovery sheet to hand? The database can’t be opened without its key, and nothing here changes it. Close {PRODUCT_NAME} and find the sheet, or put the key file back from a copy of the data folder
          {s.dataFolder ? (
            <>
              {' '}
              (<span className="break-all text-fg">{s.dataFolder}</span>)
            </>
          ) : null}
          . Help: {SUPPORT_EMAIL}, {SUPPORT_PHONE}.
        </p>
      </section>
    </Page>
  )
}
