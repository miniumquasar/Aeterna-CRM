/**
 * Settings → Onboarding, drawn: the practice's steps in order, which a
 * partner moves, changes and adds to; and the days between two reminders.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useOnboardingSection(). Owned by the intake
 * domain.
 */
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react'
import { STEP_ASKED_LABELS, type StepDefinition } from '@shared/domain/onboarding'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, GlassBadge, TextInput } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { plural } from '@renderer/lib/format'
import type { OnboardingSectionReady } from './useOnboardingSection'

export interface OnboardingSectionViewProps extends OnboardingSectionReady {
  /** The step dialog that is open, drawn. */
  dialog?: ReactNode
}

function Block({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4">
        <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
          {title}
        </h3>
        <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>
      </div>
      {children}
    </section>
  )
}

export function OnboardingSectionView({ dialog, ...o }: OnboardingSectionViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <Block id="onboarding-steps" title="The steps" description="Every client whose status is Onboarding gets these, and stays there until the required ones are settled. A change holds for the clients who start from now on.">
        <ol className="hairline flex flex-col divide-y" aria-label="Onboarding steps">
          {o.steps.map((step, i) => (
            <li key={step.key} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
              <Step step={step} after={o.steps.find((s) => s.key === step.waitsFor)?.label ?? null} />
              {o.mayChange && (
                <span className="flex shrink-0 items-center gap-0.5">
                  <WriteButton size="sm" variant="ghost" iconOnly icon={ArrowUp} aria-label={`Move ${step.label} up`} disabled={o.saving || i === 0} onClick={() => o.move(step, -1)} />
                  <WriteButton size="sm" variant="ghost" iconOnly icon={ArrowDown} aria-label={`Move ${step.label} down`} disabled={o.saving || i === o.steps.length - 1} onClick={() => o.move(step, 1)} />
                  <WriteButton size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Change ${step.label}`} disabled={o.saving} onClick={() => o.edit(step)} />
                </span>
              )}
            </li>
          ))}
        </ol>
        {o.mayChange ? (
          <div className="mt-3">
            <WriteButton size="sm" icon={Plus} disabled={o.saving} onClick={() => o.edit('new')} data-testid="onboarding-step-add">
              Add a step
            </WriteButton>
          </div>
        ) : (
          <p className="mt-3 text-[13px] text-fg-muted">A partner changes these.</p>
        )}
      </Block>
      <Block
        id="onboarding-chasers"
        title="Asking again"
        description="A client who owes something comes up under Communications, Chasers due, once it has been open this long, and again this long after each reminder. You send every reminder yourself."
      >
        <div className="flex max-w-xs flex-col gap-4">
          <Field label="Days between two reminders" hint={`From ${o.limits.min} to ${o.limits.max} days.`} error={o.daysError}>
            <TextInput inputMode="numeric" className="tabular" value={o.days} disabled={!o.mayChange} trailing={<span className="text-xs">days</span>} onChange={(e) => o.setDays(e.target.value)} />
          </Field>
          {o.mayChange ? (
            <div>
              <WriteButton size="sm" variant="primary" loading={o.saving} disabled={!o.changed} onClick={o.saveDays}>
                Save
              </WriteButton>
            </div>
          ) : (
            <p className="text-[13px] text-fg-muted">A partner changes this.</p>
          )}
        </div>
      </Block>
      {dialog}
    </div>
  )
}

function Step({ step, after }: { step: StepDefinition; after: string | null }): JSX.Element {
  return (
    <div className="min-w-0 flex-1">
      <span className={cx('flex flex-wrap items-center gap-2 text-sm font-medium', step.on ? 'text-fg' : 'text-fg-muted')}>
        {step.label}
        {!step.on && (
          <GlassBadge tone="neutral" size="sm">
            Off
          </GlassBadge>
        )}
        {step.on && !step.required && <span className="text-xs font-normal text-fg-muted">Not required</span>}
      </span>
      <span className="block text-xs leading-5 text-fg-muted">
        Waits for {STEP_ASKED_LABELS[step.asked].toLowerCase()}, usually {plural(step.expectedDays, 'day')}
        {after ? `, after “${after}”` : ''}
        {step.kind === 'hand' ? '' : '. Read off the client’s record'}
      </span>
    </div>
  )
}
