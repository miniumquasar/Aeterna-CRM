/**
 * A calm line for a form or panel whose saving is held back while AETERNA
 * CRM is read-only, for any screen: it says why and leads to the Licence
 * screen. It renders nothing while changes are allowed.
 *
 *   <ReadOnlyNote />                  // above a form
 *   <ReadOnlyNote what="add clients" />
 */
import { Lock } from 'lucide-react'
import { navigate } from '../../stores/router'
import { GlassButton } from '../ui'
import { cx } from '../../lib/cx'
import { useCanEnterKeys, useReadOnly } from './useLicence'

export interface ReadOnlyNoteProps {
  /** What can't be done, finishing "You can't … while …": 'add clients'. */
  what?: string
  className?: string
}

export function ReadOnlyNote({ what, className }: ReadOnlyNoteProps): JSX.Element | null {
  const { readOnly, reason, status } = useReadOnly()
  const canEnter = useCanEnterKeys()
  if (!readOnly || !reason) return null
  const ended = status?.state === 'trial_expired' ? 'the free trial has ended' : 'the licence has ended'
  return (
    <div className={cx('flex flex-wrap items-center gap-3 rounded-xl border border-info/25 bg-info-soft px-4 py-3', className)} data-read-only-note>
      <Lock size={16} aria-hidden className="shrink-0 text-info" />
      <p className="min-w-0 flex-1 text-[13px] leading-5 text-fg">
        {what ? `You can’t ${what} while ${ended}: AETERNA CRM is read-only. ` : `AETERNA CRM is read-only because ${ended}. `}
        <span className="text-fg-muted">Everything can still be viewed and exported.</span>
      </p>
      <GlassButton size="sm" variant="ghost" onClick={() => navigate('licence')}>
        {canEnter ? 'Enter a licence key' : 'See the licence'}
      </GlassButton>
    </div>
  )
}
