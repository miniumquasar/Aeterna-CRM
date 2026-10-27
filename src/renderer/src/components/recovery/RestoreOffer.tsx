/**
 * Shown in the first-run wizard while nobody can sign in yet: restore the
 * practice from a backup instead of setting it up afresh (a new PC, with the
 * key typed from the recovery sheet). Owned by the backup domain; the wizard
 * renders it under its steps.
 */
import { useState } from 'react'
import { ArchiveRestore } from 'lucide-react'
import { GlassButton } from '../ui'
import { RestoreDialog } from './RestoreDialog'

export function RestoreOffer(): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <section aria-labelledby="restore-offer-title" className="glass-sunken rounded-xl px-3.5 py-3">
      <h2 id="restore-offer-title" className="text-[13px] font-semibold leading-5 text-fg">
        Moving to a new PC?
      </h2>
      <p className="mt-0.5 text-xs leading-5 text-fg-muted">Bring the practice across from a backup and its recovery sheet instead.</p>
      <GlassButton size="sm" icon={ArchiveRestore} className="mt-2.5" onClick={() => setOpen(true)} data-testid="restore-offer">
        Restore from a backup
      </GlassButton>
      <RestoreDialog open={open} onClose={() => setOpen(false)} mode="setup" />
    </section>
  )
}
