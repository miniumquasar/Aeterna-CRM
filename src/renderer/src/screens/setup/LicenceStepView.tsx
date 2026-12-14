/**
 * The first-run wizard's Trial or licence step, drawn: the licence being
 * read or that couldn't be read (with Skip for now), a PC already licensed
 * (Continue), or the two cards, start the free trial or enter a licence key,
 * with a note when the trial is used or the licence is in its grace. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows
 * and does comes from useLicenceStep(). Owned by the licence domain.
 */
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CircleCheck, Hourglass, Lock } from 'lucide-react'
import { TRIAL_DAYS } from '@shared/contracts/licence'
import { dayCount } from '@shared/domain/licence-keys'
import { formatCivilDate } from '@shared/domain/dates'
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import { PRICE } from '@renderer/components/licence/words'
import { GlassButton, GlassPanel, Loading, LoadProblem, RadioCards } from '@renderer/components/ui'
import { focusMarked } from '@renderer/lib/focus'
import type { LicenceStepState } from './useLicenceStep'

function Footer({ back, isFirst, children }: Pick<LicenceStepState, 'back' | 'isFirst'> & { children: ReactNode }): JSX.Element {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
      <GlassButton variant="ghost" icon={ArrowLeft} onClick={back} disabled={isFirst}>
        Back
      </GlassButton>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

/** The chosen card's check sits in its top corner: the descriptions keep clear of it. */
const clear = (text: string): ReactNode => <span className="block pr-6">{text}</span>

export function LicenceStepView(v: LicenceStepState): JSX.Element {
  const s = v.licence
  if (v.loading) return <Loading label="Reading the licence…" />
  if (v.problem || !s) {
    return (
      <div>
        {v.problem && <LoadProblem size="sm" title="The licence couldn’t be read" error={v.problem.error} onRetry={v.problem.retry} retrying={v.problem.retrying} />}
        <Footer back={v.back} isFirst={v.isFirst}>
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={v.next}>
            Skip for now
          </GlassButton>
        </Footer>
      </div>
    )
  }

  // Already licensed (a key entered on this PC before, or one from an earlier installation).
  if (s.state === 'licensed') {
    return (
      <div>
        <GlassPanel tone="success" padding="md">
          <p className="flex items-center gap-2 text-sm font-semibold text-fg">
            <CircleCheck size={17} aria-hidden className="text-success" />
            {s.licensedTo ? `Licensed to ${s.licensedTo}` : 'Licensed'}, until {formatCivilDate(s.validUntil)}
          </p>
          <p className="mt-1 text-[13px] text-fg-muted">There’s nothing to do here. Renewals go in Settings → Licence.</p>
        </GlassPanel>
        <Footer back={v.back} isFirst={v.isFirst}>
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={v.next}>
            Continue
          </GlassButton>
        </Footer>
      </div>
    )
  }

  const options = [
    {
      value: 'trial' as const,
      label: v.trialChosen ? 'Carry on with the free trial' : `Start the ${TRIAL_DAYS}-day free trial`,
      description: clear(v.trialUsed ? 'The free trial on this PC has already been used.' : `Every feature until ${formatCivilDate(s.validUntil)} (${dayCount(s.daysRemaining)}). A key can be entered at any time.`),
      disabled: v.trialUsed
    },
    {
      value: 'key' as const,
      label: 'Enter a licence key',
      description: clear(s.configured ? 'The firm already has a key from Bitopi. One key covers every PC in the firm.' : 'This copy can’t check keys yet. The free trial works as normal.'),
      disabled: !s.configured
    }
  ]

  return (
    <div>
      <p className="mb-4 text-sm leading-6 text-fg-muted">
        AETERNA CRM is licensed to the firm, for every PC it uses, at {PRICE}. Start with the free trial, or enter the key Bitopi sent.
      </p>
      {s.state === 'grace' ? (
        <GlassPanel tone="danger" padding="sm" className="mb-4">
          <p className="flex items-start gap-2.5 text-[13px] leading-5 text-fg">
            <Hourglass size={16} aria-hidden className="mt-0.5 shrink-0 text-danger" />
            <span>
              {`${s.licensedTo ? `The licence for ${s.licensedTo}` : 'The licence'} ended on ${formatCivilDate(s.validUntil)}. Everything keeps working until ${formatCivilDate(s.graceEndsOn)} (${dayCount(s.daysRemaining)}); enter the renewal key to carry on after that.`}
            </span>
          </p>
        </GlassPanel>
      ) : (
        v.trialUsed && (
          <GlassPanel tone="info" padding="sm" className="mb-4">
            <p className="flex items-start gap-2.5 text-[13px] leading-5 text-fg">
              <Lock size={16} aria-hidden className="mt-0.5 shrink-0 text-info" />
              <span>
                The free trial on this PC has already been used, so AETERNA CRM is read-only until a licence key is entered. Everything can still be viewed and exported.
              </span>
            </p>
          </GlassPanel>
        )
      )}
      <RadioCards label="Trial or licence key" value={v.choice} onChange={v.choose} options={options} columns={2} choiceAttribute="data-licence-choice" />
      {v.choice === 'key' && s.configured && (
        // The key box appears when the person chooses a licence key, so the block takes the focus to it.
        <div className="mt-5" ref={focusMarked}>
          <KeyEntry firstFocus development={s.development} onEntered={() => v.next()} />
        </div>
      )}
      {v.choice === 'trial' && !v.trialUsed && (
        <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-fg-subtle">
          <Hourglass size={14} aria-hidden className="mt-0.5 shrink-0" />
          {s.pendingFrom ? `A licence entered here starts on ${formatCivilDate(s.pendingFrom)}; the trial carries on until then.` : 'A reminder appears 30 days before the trial ends. Nothing is lost when it does: the data stays, read-only, until a key is entered.'}
        </p>
      )}
      <Footer back={v.back} isFirst={v.isFirst}>
        <GlassButton variant="ghost" onClick={v.next}>
          Skip for now
        </GlassButton>
        {v.choice === 'trial' && !v.trialUsed && (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" loading={v.starting} onClick={v.startTrial} data-testid="licence-start-trial">
            {v.trialChosen ? 'Continue' : 'Start the free trial'}
          </GlassButton>
        )}
      </Footer>
    </div>
  )
}
