/**
 * The first-run wizard's last step, drawn: the practice is ready, what setup
 * covered (each step done, left for later or there any time, and where to
 * find it), the two things to do next from Settings, then Back and Open
 * AETERNA CRM. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useDoneStep(). Owned by the auth
 * domain.
 */
import { ArrowLeft, Building, CircleCheck, CircleDashed, CircleDot, PartyPopper, Users, type LucideIcon } from 'lucide-react'
import { GlassButton } from '@renderer/components/ui'
import type { DoneStepLine, DoneStepLineKind, DoneStepState } from './useDoneStep'

const ICONS: Record<DoneStepLineKind, LucideIcon> = { done: CircleCheck, later: CircleDashed, 'any-time': CircleDot }
const ICON_CLASSES: Record<DoneStepLineKind, string> = {
  done: 'mt-0.5 shrink-0 text-success',
  later: 'mt-0.5 shrink-0 text-warning',
  'any-time': 'mt-0.5 shrink-0 text-fg-subtle'
}

function StepLine({ line }: { line: DoneStepLine }): JSX.Element {
  const Icon = ICONS[line.kind]
  return (
    <li className="flex items-start gap-3 py-2">
      <Icon size={17} aria-hidden className={ICON_CLASSES[line.kind]} />
      <div className="min-w-0 text-sm">
        <p className="font-medium text-fg">{line.title}</p>
        <p className="text-[13px] text-fg-muted">{line.note}</p>
      </div>
    </li>
  )
}

export function DoneStepView(v: DoneStepState): JSX.Element {
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent-text" aria-hidden>
          <PartyPopper size={24} strokeWidth={1.6} />
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold text-fg">{v.heading}</h3>
          <p className="mt-1 text-sm text-fg-muted">Everything you need to start is in place. Anything left for later can be done from Settings whenever suits.</p>
        </div>
      </div>

      {v.lines && (
        <ul className="hairline mt-6 divide-y border-y" aria-label="What setup covered">
          {v.lines.map((line) => (
            <StepLine key={line.id} line={line} />
          ))}
        </ul>
      )}

      <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex items-start gap-3 rounded-xl bg-fg/[0.04] p-3.5">
          <Users size={17} aria-hidden className="mt-0.5 shrink-0 text-accent-text" />
          <p className="text-[13px] text-fg-muted">
            <span className="font-medium text-fg">Invite the rest of the practice</span> from Settings → People. Each person gets a code to set up their own sign-in.
          </p>
        </div>
        <div className="flex items-start gap-3 rounded-xl bg-fg/[0.04] p-3.5">
          <Building size={17} aria-hidden className="mt-0.5 shrink-0 text-accent-text" />
          <p className="text-[13px] text-fg-muted">
            <span className="font-medium text-fg">Add the firm’s references</span> (company number, VAT, UTR and PAYE) in Settings → Firm details.
          </p>
        </div>
      </div>

      {v.error && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {v.error}
        </p>
      )}
      <div className="mt-7 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={v.back}>
          Back
        </GlassButton>
        <GlassButton variant="primary" size="lg" loading={v.finishing} onClick={v.finish} data-testid="setup-finish">
          Open AETERNA CRM
        </GlassButton>
      </div>
    </div>
  )
}
