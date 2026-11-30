/**
 * The first-run wizard: firm details, first partner, recovery sheet, vault
 * passphrase, trial or licence, workbook import, then ready. Before anyone
 * can sign in it starts at the firm (or the partner, once the firm is
 * saved); once the first partner exists it carries on at the step it was
 * showing, which it records as it goes (setup.progress). Owned by the auth
 * domain; each step is a slot its domain fills (steps.ts). While nobody can
 * sign in, the backup domain's RestoreOffer (restore from a backup instead,
 * on a new PC) sits under the steps; keep it.
 *
 * With the firstRunChoice switch on (src/shared/several-pcs.ts, off until
 * P9.10), a PC where nobody can sign in and no firm is saved is first asked
 * whether the practice already uses AETERNA CRM (FirstRunChoice, 07 §41 and
 * §56.1). The question is not a step: Yes opens the restore dialog, and No
 * starts the steps at Firm details, either as they stand or with Import
 * straight after the first partner. Once the firm is saved it doesn't return.
 *
 * With the networkFolders switch on (off until P9.59), Yes also offers the
 * practice's network folder (way 2, 07 §56.3), which opens the practice
 * already there and restarts the app into it, and a new practice is then
 * asked where its data will live (DataPlaceChoice, question 2 of 07 §56.1),
 * before Firm details: on this PC, or in a shared network folder, which
 * restarts the app into the folder (every call in useNetworkFolder.ts). It is
 * not a step either. Once the data folder is a shared network folder
 * (`data.location`), the place is chosen, so neither question is asked. With
 * the switch off, Yes offers only the backup file, question 2 is skipped
 * (only one place is built) and nothing is read.
 */
import { Suspense, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Minus } from 'lucide-react'
import type { AuthStatus, SetupStatus, SetupStepState } from '@shared/contracts/auth'
import { PRODUCT_NAME } from '@shared/product'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { BrandMark } from '@renderer/components/layout/BrandMark'
import { ModeSwitch } from '@renderer/components/layout/ModeSwitch'
import { RestoreDialog } from '@renderer/components/recovery/RestoreDialog'
import { RestoreOffer } from '@renderer/components/recovery/RestoreOffer'
import { ReauthHost } from '@renderer/components/session/ReauthDialog'
import { GlassPanel, Loading, LoadProblem } from '@renderer/components/ui'
import { apiQueryKey, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { DataPlaceChoice } from './DataPlaceChoice'
import { FirstRunChoice } from './FirstRunChoice'
import { SETUP_STEPS, type SetupDraft, type SetupStep, type SetupStepId } from './steps'
import { useNetworkFolder } from './useNetworkFolder'

const PARTNER = SETUP_STEPS.findIndex((s) => s.id === 'partner')

/** *Start a new practice and bring in our workbook* (07 §56.1): the same steps, with Import straight after the first partner. */
const IMPORT_FIRST: readonly SetupStep[] = [
  ...SETUP_STEPS.slice(0, PARTNER + 1),
  ...SETUP_STEPS.filter((s) => s.id === 'import'),
  ...SETUP_STEPS.slice(PARTNER + 1).filter((s) => s.id !== 'import')
]

/** How the person answered the first-run question's *No*. */
type NewPractice = 'new' | 'new-import'

function Frame({ children, aside }: { children: ReactNode; aside?: ReactNode }): JSX.Element {
  return (
    <div className="relative flex h-full flex-col">
      <div className="app-backdrop" aria-hidden />
      <header className="titlebar relative z-10 flex shrink-0 items-center gap-2.5 pl-5">
        <BrandMark size={22} />
        <span className="font-display text-[13px] font-semibold tracking-[0.18em] text-fg">{PRODUCT_NAME}</span>
      </header>
      <main className="relative z-10 flex min-h-0 flex-1 items-start justify-center overflow-y-auto px-6 py-10">
        <div className="grid w-full max-w-4xl grid-cols-1 gap-8 md:grid-cols-[14rem_minmax(0,1fr)]">
          {aside ?? <div />}
          {children}
        </div>
      </main>
      <ReauthHost />
    </div>
  )
}

export interface SetupWizardProps {
  status: AuthStatus
  /** Ask the first-run question (07 §41); the switch's value unless a test says otherwise. */
  firstRunChoice?: boolean
  /** Ask where a new practice's data will live (07 §56.1, question 2); the switch's value unless a test says otherwise. */
  networkFolders?: boolean
}

export function SetupWizard({ status, firstRunChoice = SEVERAL_PCS.firstRunChoice, networkFolders = SEVERAL_PCS.networkFolders }: SetupWizardProps): JSX.Element {
  const setup = useApiQuery('setup.status', undefined, { staleTime: 0 })
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<SetupStepId | null>(null)
  const [newPractice, setNewPractice] = useState<NewPractice | null>(null)
  const [thisPc, setThisPc] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const place = useNetworkFolder({ enabled: networkFolders && status.setupNeeded })
  const [draft, setDraft] = useState<SetupDraft>({ firmName: status.firmName ?? '' })
  const progress = useApiMutation('setup.progress', {
    onSuccess: (data) => queryClient.setQueryData(apiQueryKey('setup.status', undefined), data)
  })

  if (setup.isPending) {
    return (
      <Frame>
        <Loading label="Opening setup…" />
      </Frame>
    )
  }
  if (setup.isError) {
    return (
      <Frame>
        <LoadProblem title="Setup couldn’t be opened" error={setup.error} onRetry={() => void setup.refetch()} retrying={setup.isFetching} />
      </Frame>
    )
  }

  const data: SetupStatus = setup.data
  const stateOf = (id: SetupStepId): SetupStepState => data.steps.find((s) => s.id === id)?.state ?? 'todo'
  const heading = (
    <>
      <p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">Setting up</p>
      <h1 className="mb-6 font-serif text-unlock-title font-semibold text-fg">{status.firmName ?? 'Welcome'}</h1>
    </>
  )
  const modeSwitch = (
    <div className="mt-8">
      <ModeSwitch />
    </div>
  )

  const questionAside = (
    <aside>
      {heading}
      {modeSwitch}
    </aside>
  )
  // The questions come before the steps, and only while nobody can sign in and no firm is saved.
  const beforeFirm = status.setupNeeded && stateOf('firm') !== 'done'
  if (networkFolders && beforeFirm && place.locating) {
    return (
      <Frame>
        <Loading label="Reading where the data is…" />
      </Frame>
    )
  }
  if (networkFolders && beforeFirm && place.locationProblem) {
    const problem = place.locationProblem
    return (
      <Frame>
        <LoadProblem title="The data folder couldn’t be read" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      </Frame>
    )
  }

  // The first-run question. On a network root the place is chosen, so neither question is asked.
  if (firstRunChoice && beforeFirm && !newPractice && !place.onNetworkRoot) {
    return (
      <Frame aside={questionAside}>
        <FirstRunChoice
          onNew={() => setNewPractice('new')}
          onNewWithImport={() => setNewPractice('new-import')}
          onRestore={() => setRestoring(true)}
          networkFolder={networkFolders ? place.opening : undefined}
        />
        <RestoreDialog open={restoring} onClose={() => setRestoring(false)} mode="setup" />
      </Frame>
    )
  }

  // Question 2, for a new practice: where its data will live. Skipped with the switch off (only one place is built).
  if (networkFolders && beforeFirm && !thisPc && !place.onNetworkRoot) {
    return (
      <Frame aside={questionAside}>
        <DataPlaceChoice
          thisPcFolder={place.thisPcFolder}
          working={place.working}
          refusal={place.refusal}
          restarting={place.restarting}
          choose={place.choose}
          onThisPc={() => setThisPc(true)}
          onBack={firstRunChoice ? () => setNewPractice(null) : undefined}
        />
      </Frame>
    )
  }

  const importFirst = newPractice === 'new-import'
  const steps = importFirst ? IMPORT_FIRST : SETUP_STEPS
  const indexOf = (id: SetupStepId): number => steps.findIndex((s) => s.id === id)
  // Once the partner exists, the steps before it are done and can't be reopened.
  const firstAvailable = status.setupNeeded ? 0 : PARTNER + 1
  const at = Math.max(firstAvailable, chosen ? indexOf(chosen) : indexOf(data.resumeAt))
  const current = steps[at]
  const Step = current.component

  const go = (index: number): void => {
    const target = steps[Math.max(firstAvailable, Math.min(steps.length - 1, index))]
    setChosen(target.id)
    // Remembered once a partner can sign in, so the wizard carries on here after a restart. Import brought
    // forward isn't: a restart there carries on at the step after the partner, with Import in its usual place.
    if (!status.setupNeeded && indexOf(target.id) > PARTNER && !(importFirst && target.id === 'import')) progress.mutate({ at: target.id })
  }

  const aside = (
    <aside>
      {heading}
      <ol className="flex flex-col gap-1" aria-label="Setup steps">
        {steps.map((s, i) => {
          const active = i === at
          const state = stateOf(s.id)
          const passed = i < at
          // Only a step whose domain says its work isn't done counts as left for later. Import brought forward
          // and skipped reads as todo (it is after the furthest step recorded), so it counts too.
          const later = passed && (state === 'skipped' || (importFirst && state === 'todo'))
          const ticked = passed && !later
          return (
            <li key={s.id} aria-current={active ? 'step' : undefined} className={cx('flex items-start gap-3 rounded-xl px-3 py-2', active && 'glass')}>
              <span
                className={cx(
                  'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                  ticked ? 'border-accent bg-accent text-accent-fg' : later ? 'border-warning/60 text-warning' : active ? 'border-accent text-accent-text' : 'border-line/30 text-fg-subtle'
                )}
                aria-hidden
              >
                {ticked ? <Check size={12} strokeWidth={3} /> : later ? <Minus size={12} strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cx('block text-[13px] font-medium', active || passed ? 'text-fg' : 'text-fg-muted')}>{s.title}</span>
                <span className="block text-xs text-fg-subtle">{later ? 'Left for later' : s.description}</span>
                <span className="sr-only">{ticked ? ' (done)' : later ? ' (left for later)' : active ? ' (this step)' : ''}</span>
              </span>
            </li>
          )
        })}
      </ol>
      {status.setupNeeded && (
        <div className="mt-6 empty:hidden">
          <RestoreOffer />
        </div>
      )}
      {modeSwitch}
    </aside>
  )

  return (
    <Frame aside={aside}>
      <GlassPanel tone="raised" padding="lg" as="section" aria-labelledby="setup-step-title">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">
            Step {at + 1} of {steps.length}
          </p>
          <div className="flex w-28 gap-1" aria-hidden>
            {steps.map((s, i) => (
              <span key={s.id} className={cx('h-1 flex-1 rounded-full', i <= at ? 'bg-accent' : 'bg-fg/[0.1]')} />
            ))}
          </div>
        </div>
        <h2 id="setup-step-title" className="mb-5 mt-1 font-display text-xl font-semibold text-fg">
          {current.title}
        </h2>
        <Suspense fallback={<Loading />}>
          <Step
            key={current.id}
            status={status}
            draft={draft}
            updateDraft={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            next={() => go(at + 1)}
            back={() => go(at - 1)}
            isFirst={at === firstAvailable}
          />
        </Suspense>
      </GlassPanel>
    </Frame>
  )
}
