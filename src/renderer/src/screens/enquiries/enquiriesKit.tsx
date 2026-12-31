/**
 * What the enquiry screens draw alike (block 11C; 03_UI_Spec §7.7): an
 * enquiry's status, when a lost one goes, and the lines that name whoever an
 * enquiry may be already. Visual only (CLAUDE.md, State Separation): nothing
 * here calls anything. Owned by the intake domain.
 */
import { ArrowUpRight, type LucideIcon } from 'lucide-react'
import type { EnquiryDuplicates, EnquiryMatch, EnquiryMatchReason } from '@shared/contracts/intake'
import type { CivilDate } from '@shared/domain/dates'
import { ENQUIRY_STATUS_LABELS, ENQUIRY_STATUS_TONES, type EnquiryStatus } from '@shared/domain/intake'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, GlassButton } from '@renderer/components/ui'
import { formatDate, plural } from '@renderer/lib/format'

/** Every query a change to an enquiry can affect, so the screens read them again. */
export const ENQUIRY_QUERIES: readonly Channel[] = ['enquiries.list', 'enquiries.get', 'enquiries.timeline', 'enquiries.duplicates']

export function EnquiryStatusBadge({ status, size }: { status: EnquiryStatus; size?: 'sm' | 'md' }): JSX.Element {
  return (
    <GlassBadge tone={ENQUIRY_STATUS_TONES[status]} dot size={size}>
      {ENQUIRY_STATUS_LABELS[status]}
    </GlassBadge>
  )
}

/** When a lost enquiry goes: 'Erased on 30 Mar 2027', or, once that day has come and it is still here, that it is due. */
export const eraseWords = (eraseOn: CivilDate, today: CivilDate): string => (eraseOn > today ? `Erased on ${formatDate(eraseOn)}` : 'Due to be erased, once its folder can be reached')

const REASON_WORDS: Record<EnquiryMatchReason, string> = { companyNumber: 'company number', email: 'email address', phone: 'phone number', name: 'name' }

/** 'Harbour Test Ltd (CL0101) is a client with the same company number and email address.' */
export function duplicateWords(match: EnquiryMatch): string {
  const same = match.by.map((reason) => REASON_WORDS[reason])
  const reasons = same.length > 1 ? `${same.slice(0, -1).join(', ')} and ${same[same.length - 1]}` : same[0]
  return `${match.name}${match.code ? ` (${match.code})` : ''} is ${match.kind === 'client' ? 'a client' : 'an open enquiry'} with the same ${reasons}.`
}

/** The button beside each line: what it says, its icon, and what it says of whom to a screen reader. */
export interface DuplicateAction {
  label: string
  icon: LucideIcon
  of: (name: string) => string
}
const OPEN: DuplicateAction = { label: 'Open', icon: ArrowUpRight, of: (name) => `Open ${name}` }

/** Whom this may be already, a line each with the way there (or another action). It informs and never refuses; it is not there when there is nobody. */
export function DuplicateLines({ found, open, action = OPEN }: { found: EnquiryDuplicates | undefined; open: (match: EnquiryMatch) => void; action?: DuplicateAction }): JSX.Element | null {
  if (!found || (found.matches.length === 0 && found.hidden === 0)) return null
  return (
    <div className="-mt-2 flex flex-col gap-1 rounded-xl bg-warning-soft px-3 py-2" role="status" data-testid="enquiry-duplicates">
      <p className="text-[13px] font-medium text-fg">This may be someone the practice knows already.</p>
      <ul className="flex flex-col gap-0.5">
        {found.matches.map((match) => (
          <li key={`${match.kind}-${match.id}`} className="flex flex-wrap items-center gap-x-2 text-[13px] text-fg-muted">
            <span className="min-w-0">{duplicateWords(match)}</span>
            <GlassButton size="sm" variant="ghost" icon={action.icon} aria-label={action.of(match.name)} onClick={() => open(match)}>
              {action.label}
            </GlassButton>
          </li>
        ))}
        {found.more > 0 && <li className="text-[13px] text-fg-muted">And {found.more} more.</li>}
        {found.hidden > 0 && <li className="text-[13px] text-fg-muted">{plural(found.hidden, 'record')} you can’t see {found.hidden === 1 ? 'matches' : 'match'} too. Ask a manager or a partner.</li>}
      </ul>
    </div>
  )
}
