/**
 * The first-run wizard's Recovery sheet step, straight after the first
 * partner's account: the database key on one page, saved as a PDF and
 * printed, so the practice's data can be opened on another PC (a restore
 * from a backup) or here if the key file is ever lost. The partner's password
 * was typed a moment ago, so it isn't asked for again unless they wait. It
 * can be left for later; a banner then asks until it is done. Owned by the
 * backup domain.
 */
import { ArrowLeft, ArrowRight, LockKeyhole, ShieldCheck, Vault } from 'lucide-react'
import { RecoverySheetActions } from '@renderer/components/recovery/RecoverySheetActions'
import { SheetPreview } from '@renderer/components/recovery/SheetPreview'
import { useRecoverySheet } from '@renderer/components/recovery/useRecoverySheet'
import { GlassButton, Loading, LoadProblem } from '@renderer/components/ui'
import type { SetupStepProps } from './steps'

const POINTS = [
  { icon: Vault, text: 'Without it, no backup can be restored on another computer, and a lost key file can’t be unlocked.' },
  { icon: LockKeyhole, text: 'With it and a backup, anyone can read the practice’s records: keep it sealed and locked away, apart from this PC and its backups.' },
  { icon: ShieldCheck, text: 'Each group of the key ends in a check character, so a typing slip is caught and its group named.' }
]

export default function RecoveryStep({ next, back, isFirst }: SetupStepProps): JSX.Element {
  const { status } = useRecoverySheet()
  const done = status.data ? !status.data.needed : false
  return (
    <div>
      <div className="grid grid-cols-1 items-start gap-6 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <div>
          <p className="text-sm leading-6 text-fg-muted">
            The practice’s database is encrypted with a key kept on this PC. Save its recovery sheet as a PDF and print it now, while you’re here.
          </p>
          <ul className="mt-4 flex flex-col gap-2.5">
            {POINTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-2.5 text-[13px] leading-5 text-fg">
                <Icon size={15} strokeWidth={1.9} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
                <span>{text}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5">
            {status.isPending ? (
              <Loading inline label="Reading the recovery sheet’s record…" />
            ) : status.isError ? (
              <LoadProblem size="sm" title="The recovery sheet couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
            ) : (
              <RecoverySheetActions layout="stack" />
            )}
          </div>
        </div>
        <SheetPreview className="mx-auto hidden sm:block" />
      </div>
      <div className="mt-6 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={back} disabled={isFirst}>
          Back
        </GlassButton>
        {done ? (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={next}>
            Continue
          </GlassButton>
        ) : (
          <GlassButton variant="ghost" icon={ArrowRight} iconPosition="end" onClick={next}>
            Skip for now
          </GlassButton>
        )}
      </div>
    </div>
  )
}
