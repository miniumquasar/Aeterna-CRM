/**
 * The first-run wizard, drawn: the frame (the product's name in the title
 * bar, and beside the wizard the firm's name, the list of steps and the
 * Day/Night switch), then either the first-run question (07 §41) with its
 * restore dialog (and, with the networkFolders switch on, the practice's
 * network folder, 07 §56.3), question 2 of 07 §56.1 (DataPlaceChoice: where
 * a new practice's data will live), or the step shown, its place (Step 2 of
 * 7, and a bar) and its title. While nobody can sign in, the backup domain's RestoreOffer sits
 * under the steps. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useSetupWizard(); each step
 * is a slot its domain fills (steps.ts). Owned by the auth domain.
 *
 * SetupFrame is exported so the container can draw Loading and LoadProblem
 * in the same frame.
 */
import { Suspense, type ReactNode } from 'react'
import { Check, Minus } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { BrandMark } from '@renderer/components/layout/BrandMark'
import { ModeSwitch } from '@renderer/components/layout/ModeSwitch'
import { RestoreDialog } from '@renderer/components/recovery/RestoreDialog'
import { RestoreOffer } from '@renderer/components/recovery/RestoreOffer'
import { ReauthHost } from '@renderer/components/session/ReauthDialog'
import { GlassPanel, Loading } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { DataPlaceChoice } from './DataPlaceChoice'
import { FirstRunChoice } from './FirstRunChoice'
import type { SetupChoiceState, SetupPlaceState, SetupStepRow, SetupStepsState, SetupWizardReady } from './useSetupWizard'

/** The wizard's frame: the title bar, then the aside beside what it holds. */
export function SetupFrame({ children, aside }: { children: ReactNode; aside?: ReactNode }): JSX.Element {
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

export function SetupWizardView(props: SetupWizardReady): JSX.Element {
  if (props.state === 'choice') return <SetupChoiceView {...props} />
  if (props.state === 'place') return <SetupPlaceView {...props} />
  return <SetupStepsView {...props} />
}

function Heading({ firmName }: { firmName: string | null }): JSX.Element {
  return (
    <>
      <p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">Setting up</p>
      <h1 className="mb-6 font-serif text-unlock-title font-semibold text-fg">{firmName ?? 'Welcome'}</h1>
    </>
  )
}

function ModeSwitchRow(): JSX.Element {
  return (
    <div className="mt-8">
      <ModeSwitch />
    </div>
  )
}

/** Beside the questions before the steps: the heading and the Day/Night switch, no step list. */
function QuestionAside({ firmName }: { firmName: string | null }): JSX.Element {
  return (
    <aside>
      <Heading firmName={firmName} />
      <ModeSwitchRow />
    </aside>
  )
}

function SetupChoiceView({ firmName, startNew, startNewWithImport, openRestore, restoring, closeRestore, networkFolder }: SetupChoiceState): JSX.Element {
  return (
    <SetupFrame aside={<QuestionAside firmName={firmName} />}>
      <FirstRunChoice onNew={startNew} onNewWithImport={startNewWithImport} onRestore={openRestore} networkFolder={networkFolder} />
      <RestoreDialog open={restoring} onClose={closeRestore} mode="setup" />
    </SetupFrame>
  )
}

function SetupPlaceView({ firmName, thisPcFolder, working, refusal, restarting, choose, onThisPc, onBack }: SetupPlaceState): JSX.Element {
  return (
    <SetupFrame aside={<QuestionAside firmName={firmName} />}>
      <DataPlaceChoice thisPcFolder={thisPcFolder} working={working} refusal={refusal} restarting={restarting} choose={choose} onThisPc={onThisPc} onBack={onBack} />
    </SetupFrame>
  )
}

function StepRow({ row, number }: { row: SetupStepRow; number: number }): JSX.Element {
  const { active, passed, ticked, later } = row
  return (
    <li aria-current={active ? 'step' : undefined} className={cx('flex items-start gap-3 rounded-xl px-3 py-2', active && 'glass')}>
      <span
        className={cx(
          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
          ticked ? 'border-accent bg-accent text-accent-fg' : later ? 'border-warning/60 text-warning' : active ? 'border-accent text-accent-text' : 'border-line/30 text-fg-subtle'
        )}
        aria-hidden
      >
        {ticked ? <Check size={12} strokeWidth={3} /> : later ? <Minus size={12} strokeWidth={3} /> : number}
      </span>
      <span className="min-w-0">
        <span className={cx('block text-[13px] font-medium', active || passed ? 'text-fg' : 'text-fg-muted')}>{row.title}</span>
        <span className="block text-xs text-fg-subtle">{later ? 'Left for later' : row.description}</span>
        <span className="sr-only">{ticked ? ' (done)' : later ? ' (left for later)' : active ? ' (this step)' : ''}</span>
      </span>
    </li>
  )
}

function SetupStepsView({ firmName, rows, at, current, stepProps, restoreOffer }: SetupStepsState): JSX.Element {
  const Step = current.component
  const aside = (
    <aside>
      <Heading firmName={firmName} />
      <ol className="flex flex-col gap-1" aria-label="Setup steps">
        {rows.map((row, i) => (
          <StepRow key={row.id} row={row} number={i + 1} />
        ))}
      </ol>
      {restoreOffer && (
        <div className="mt-6 empty:hidden">
          <RestoreOffer />
        </div>
      )}
      <ModeSwitchRow />
    </aside>
  )

  return (
    <SetupFrame aside={aside}>
      <GlassPanel tone="raised" padding="lg" as="section" aria-labelledby="setup-step-title">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">
            Step {at + 1} of {rows.length}
          </p>
          <div className="flex w-28 gap-1" aria-hidden>
            {rows.map((row) => (
              <span key={row.id} className={cx('h-1 flex-1 rounded-full', row.passed || row.active ? 'bg-accent' : 'bg-fg/[0.1]')} />
            ))}
          </div>
        </div>
        <h2 id="setup-step-title" className="mb-5 mt-1 font-display text-xl font-semibold text-fg">
          {current.title}
        </h2>
        <Suspense fallback={<Loading />}>
          <Step key={current.id} {...stepProps} />
        </Suspense>
      </GlassPanel>
    </SetupFrame>
  )
}
