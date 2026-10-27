/**
 * Save as PDF and Print for the recovery sheet, with where it stands: saved
 * or printed (when, by whom), or still to do. Partners only; anyone else is
 * told a partner does it. Owned by the backup domain: the setup step, the
 * prompt and Settings → Backups use it.
 */
import { CircleCheck, FileDown, Printer } from 'lucide-react'
import type { RecoverySheetStatus } from '@shared/contracts/backup'
import { formatRelative } from '../../lib/format'
import { GlassButton, Reference } from '../ui'
import { useRecoverySheet } from './useRecoverySheet'

export function sheetDoneLine(status: RecoverySheetStatus): string | null {
  if (!status.last) return null
  return `${status.last.method === 'pdf' ? 'Saved as a PDF' : 'Printed'} by ${status.last.by}, ${formatRelative(status.last.at)}.`
}

export interface RecoverySheetActionsProps {
  /** 'row' sits beside text; 'stack' fills a column (the setup step). */
  layout?: 'row' | 'stack'
  size?: 'sm' | 'md'
  /** Shows the fingerprint and the saved/printed line. */
  showStatus?: boolean
  onDone?: () => void
}

export function RecoverySheetActions({ layout = 'row', size = 'md', showStatus = true, onDone }: RecoverySheetActionsProps): JSX.Element | null {
  const sheet = useRecoverySheet()
  const s = sheet.status.data
  if (!s) return null
  if (!s.canPrint) return <p className="text-[13px] leading-5 text-fg-muted">A partner saves and prints the recovery sheet.</p>
  const done = sheetDoneLine(s)
  const after = (ok: boolean): void => {
    if (ok) onDone?.()
  }
  return (
    <div className={layout === 'stack' ? 'flex flex-col gap-3' : 'flex flex-col gap-2.5'}>
      <div className={layout === 'stack' ? 'flex flex-col gap-2 sm:flex-row' : 'flex flex-wrap items-center gap-2'}>
        <GlassButton size={size} variant={s.needed ? 'primary' : 'secondary'} icon={FileDown} loading={sheet.saving} disabled={sheet.printing} onClick={() => void sheet.savePdf().then(after)} data-testid="recovery-save-pdf">
          Save as PDF…
        </GlassButton>
        <GlassButton size={size} icon={Printer} loading={sheet.printing} disabled={sheet.saving} onClick={() => void sheet.print().then(after)} data-testid="recovery-print">
          Print…
        </GlassButton>
      </div>
      {showStatus && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-fg-muted">
          {done ? (
            <span className="inline-flex items-center gap-1.5 text-success">
              <CircleCheck size={13} aria-hidden />
              <span>{done}</span>
            </span>
          ) : (
            <span>Not saved or printed yet for this key.</span>
          )}
          {s.fingerprint && (
            <span>
              Key fingerprint <Reference className="font-medium text-fg">{s.fingerprint}</Reference>
            </span>
          )}
        </p>
      )}
    </div>
  )
}
