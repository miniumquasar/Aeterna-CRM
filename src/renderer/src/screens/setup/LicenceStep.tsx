/**
 * The first-run wizard's Trial or licence step: start the 60-day free trial
 * (recorded, so the wizard knows the step is done), or enter the firm's key
 * now. A PC whose trial has already been used is told so and offered the
 * key; one already licensed just carries on. Skip for now leaves it for
 * Settings → Licence (the trial runs either way). Owned by the licence domain.
 */
import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CircleCheck, Hourglass, Lock } from 'lucide-react'
import { TRIAL_DAYS, dayCount, type LicenceStatus } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import { useLicenceStatus } from '@renderer/components/licence/useLicence'
import { PRICE } from '@renderer/components/licence/words'
import { GlassButton, GlassPanel, Loading, LoadProblem, RadioCards, toast } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import type { SetupStepProps } from './steps'

type Choice = 'trial' | 'key'

function Footer({ back, isFirst, children }: Pick<SetupStepProps, 'back' | 'isFirst'> & { children: ReactNode }): JSX.Element {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
      <GlassButton variant="ghost" icon={ArrowLeft} onClick={back} disabled={isFirst}>
        Back
      </GlassButton>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

export default function LicenceStep(props: SetupStepProps): JSX.Element {
  const status = useLicenceStatus()
  if (status.isPending) return <Loading label="Reading the licence…" />
  if (status.isError) {
    return (
      <div>
        <LoadProblem size="sm" title="The licence couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
        <Footer back={props.back} isFirst={props.isFirst}>
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={props.next}>
            Skip for now
          </GlassButton>
        </Footer>
      </div>
    )
  }
  return <Step {...props} licence={status.data} />
}

function Step({ licence: s, next, back, isFirst }: SetupStepProps & { licence: LicenceStatus }): JSX.Element {
  // The trial always comes first, so grace and read-only both mean it is over.
  const trialUsed = s.state === 'trial_expired' || s.state === 'expired' || s.state === 'grace'
  const [choice, setChoice] = useState<Choice>(trialUsed ? 'key' : 'trial')
  const start = useApiMutation('licence.chooseTrial', {
    invalidates: ['licence.status', 'setup.status'],
    onSuccess: (after) => {
      toast.success('The free trial is on', { description: `Every feature until ${formatCivilDate(after.validUntil)}.` })
      next()
    },
    onError: (err) => void toast.error('The trial couldn’t be started', { description: err.message })
  })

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
        <Footer back={back} isFirst={isFirst}>
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={next}>
            Continue
          </GlassButton>
        </Footer>
      </div>
    )
  }

  const chosen = !!s.trialChosenAt
  // The chosen card's check sits in its top corner: the descriptions keep clear of it.
  const clear = (text: string): ReactNode => <span className="block pr-6">{text}</span>
  const options = [
    {
      value: 'trial' as const,
      label: chosen ? 'Carry on with the free trial' : `Start the ${TRIAL_DAYS}-day free trial`,
      description: clear(trialUsed ? 'The free trial on this PC has already been used.' : `Every feature until ${formatCivilDate(s.validUntil)} (${dayCount(s.daysRemaining)}). A key can be entered at any time.`),
      disabled: trialUsed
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
        trialUsed && (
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
      <RadioCards label="Trial or licence key" value={choice} onChange={setChoice} options={options} columns={2} choiceAttribute="data-licence-choice" />
      {choice === 'key' && s.configured && (
        <div className="mt-5">
          <KeyEntry autoFocus development={s.development} onEntered={() => next()} />
        </div>
      )}
      {choice === 'trial' && !trialUsed && (
        <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-fg-subtle">
          <Hourglass size={14} aria-hidden className="mt-0.5 shrink-0" />
          {s.pendingFrom ? `A licence entered here starts on ${formatCivilDate(s.pendingFrom)}; the trial carries on until then.` : 'A reminder appears 30 days before the trial ends. Nothing is lost when it does: the data stays, read-only, until a key is entered.'}
        </p>
      )}
      <Footer back={back} isFirst={isFirst}>
        <GlassButton variant="ghost" onClick={next}>
          Skip for now
        </GlassButton>
        {choice === 'trial' && !trialUsed && (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" loading={start.isPending} onClick={() => (chosen ? next() : start.mutate(undefined))} data-testid="licence-start-trial">
            {chosen ? 'Continue' : 'Start the free trial'}
          </GlassButton>
        )}
      </Footer>
    </div>
  )
}
