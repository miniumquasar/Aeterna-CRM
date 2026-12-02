/**
 * The idle warning, drawn: "Are you still there?" with the ring and the clock
 * counting down to the sign-out, Sign out now and Stay signed in. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useIdleWarning(). Owned by the auth domain.
 */
import { Clock3, LogOut } from 'lucide-react'
import { GlassButton, GlassModal, ProgressRing } from '../ui'
import type { IdleWarningState } from './useIdleWarning'

export function IdleWarningView({ open, description, secondsLeft, warningSeconds, clock, liveWords, stay, leaveNow }: IdleWarningState): JSX.Element {
  return (
    <GlassModal
      open={open}
      onClose={stay}
      role="alertdialog"
      size="sm"
      closeOnBackdrop={false}
      hideCloseButton
      title="Are you still there?"
      description={description}
      initialFocus="[data-stay]"
      footer={
        <>
          <GlassButton variant="ghost" icon={LogOut} onClick={leaveNow}>
            Sign out now
          </GlassButton>
          <GlassButton variant="primary" onClick={stay} data-stay data-testid="idle-stay">
            Stay signed in
          </GlassButton>
        </>
      }
    >
      <div className="flex items-center gap-4 rounded-xl bg-fg/[0.04] p-4">
        <ProgressRing value={secondsLeft} max={warningSeconds} label="Time left before sign-out" size={52} thickness={4} tone="warning" />
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm text-fg-muted">
            <Clock3 size={14} aria-hidden />
            Signing you out in
          </p>
          <p className="font-display text-2xl font-semibold tabular-nums text-fg" aria-hidden>
            {clock}
          </p>
          <p className="sr-only" aria-live="polite">
            {liveWords}
          </p>
        </div>
      </div>
      <p className="mt-3 text-[13px] text-fg-subtle">Anything you have saved stays saved. Choose Stay signed in to carry on where you were.</p>
    </GlassModal>
  )
}
