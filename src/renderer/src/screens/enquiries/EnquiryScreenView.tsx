/**
 * One enquiry, drawn: the header with its status, its owner and when anything
 * last happened, and one main button, the step that comes next; the card with
 * its details; its timeline, its files and a dialog, which the container
 * fills; or, when it couldn't be read, the header saying why calmly, or a
 * skeleton while it is read. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useEnquiryScreen(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, Check, CircleOff, Eraser, Inbox, Pencil, RotateCcw, SearchX, UserPlus } from 'lucide-react'
import type { Enquiry } from '@shared/contracts/intake'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { ENQUIRY_SOURCE_LABELS, LOST_REASON_LABELS } from '@shared/domain/intake'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassButton, GlassCard, GlassPanel, LoadProblem, PageHeader, Reference, Skeleton } from '@renderer/components/ui'
import { formatDate, formatRelative } from '@renderer/lib/format'
import { Facts, PersonChip } from '@renderer/screens/clients/kit/ui'
import { EnquiryStatusBadge, eraseWords } from './enquiriesKit'
import type { EnquiryScreenState } from './useEnquiryScreen'

const PROBLEM_WORDS = {
  not_found: { title: 'Enquiry not found', subtitle: 'It may have been erased: a lost enquiry is, some time after it is lost.' },
  forbidden: { title: 'Not one of your enquiries', subtitle: 'A manager or a partner can give it to you.' }
} as const

/** What the step that comes next is called on its button. */
const STEP_WORDS = { new: 'Mark as new', contacted: 'Mark as contacted', proposal_sent: 'Proposal sent' } as const

export interface EnquiryScreenViewProps extends EnquiryScreenState {
  timeline?: ReactNode
  /** The files in its folder; nothing while client folders are off, or once it is a client. */
  files?: ReactNode
  /** The dialog that is open. */
  dialog?: ReactNode
}

export function EnquiryScreenView({ enquiryId, enquiry, problem, today, openList, openClient, timeline, files, dialog, ...s }: EnquiryScreenViewProps): JSX.Element {
  const back = (
    <GlassButton variant="ghost" icon={ArrowLeft} onClick={openList}>
      All enquiries
    </GlassButton>
  )
  if (enquiryId === null) {
    return (
      <>
        <PageHeader title="Enquiry" icon={Inbox} actions={back} />
        <EmptyState
          icon={SearchX}
          title="No enquiry chosen"
          body="Open one from the list of enquiries, or find it with Go to… (Ctrl+K)."
          action={
            <GlassButton variant="primary" onClick={openList}>
              Open the list
            </GlassButton>
          }
        />
      </>
    )
  }
  if (problem && problem.kind !== 'other') return <PageHeader title={PROBLEM_WORDS[problem.kind].title} subtitle={PROBLEM_WORDS[problem.kind].subtitle} icon={Inbox} actions={back} />
  if (problem) {
    return (
      <>
        <PageHeader title="Enquiry" icon={Inbox} actions={back} />
        <LoadProblem title="The enquiry couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      </>
    )
  }
  if (!enquiry) {
    return (
      <PageHeader
        title={
          <>
            <span className="sr-only">Opening the enquiry</span>
            <Skeleton width="14rem" height={26} className="mt-1" />
          </>
        }
        eyebrow="Enquiry"
        icon={Inbox}
        actions={back}
      >
        <GlassPanel padding="sm" className="flex flex-wrap gap-6" aria-hidden>
          <Skeleton width="8rem" />
          <Skeleton width="10rem" />
        </GlassPanel>
      </PageHeader>
    )
  }
  const actions = (
    <>
      {back}
      {s.isOpen && (
        <>
          <WriteButton variant="ghost" icon={CircleOff} onClick={() => s.ask('lost')} data-testid="enquiry-lost">
            Mark as lost…
          </WriteButton>
          <WriteButton icon={Pencil} onClick={() => s.ask('change')} data-testid="enquiry-change">
            Change
          </WriteButton>
          {/* One main button: the step that comes next, and converting it once there is no other. */}
          <WriteButton variant={s.next ? 'secondary' : 'primary'} icon={UserPlus} onClick={() => s.ask('convert')} data-testid="enquiry-convert">
            Convert to a client…
          </WriteButton>
          {s.next && (
            <WriteButton variant="primary" icon={Check} loading={s.moving} onClick={s.moveOn} data-testid="enquiry-next">
              {STEP_WORDS[s.next]}
            </WriteButton>
          )}
        </>
      )}
      {s.canErase && (
        <WriteButton variant="ghost" icon={Eraser} className="text-danger" loading={s.erasing} onClick={s.erase} data-testid="enquiry-erase">
          Erase now…
        </WriteButton>
      )}
      {enquiry.lost && (
        <WriteButton variant="primary" icon={RotateCcw} loading={s.moving} onClick={s.reopen} data-testid="enquiry-reopen">
          Open it again
        </WriteButton>
      )}
    </>
  )
  return (
    <>
      <PageHeader title={enquiry.name} eyebrow={enquiry.type ? `Enquiry · ${CLIENT_TYPE_LABELS[enquiry.type]}` : 'Enquiry'} icon={Inbox} actions={actions}>
        <GlassPanel padding="sm" className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <EnquiryStatusBadge status={enquiry.status} />
          <span className="flex items-center gap-2 text-fg-muted">
            Owner
            <span className="text-fg">
              <PersonChip person={enquiry.owner} fallback="nobody yet" />
            </span>
          </span>
          <span className="text-fg-muted">Last changed {formatRelative(enquiry.updatedAt)}</span>
          {enquiry.client && (
            <GlassButton size="sm" variant="ghost" icon={ArrowUpRight} onClick={openClient} data-testid="enquiry-open-client">
              Open {enquiry.client.name} ({enquiry.client.code})
            </GlassButton>
          )}
          {enquiry.lost && (
            <span className="text-fg-muted">
              Lost on {formatDate(enquiry.lost.on)}: {LOST_REASON_LABELS[enquiry.lost.reason].toLowerCase()}. {eraseWords(enquiry.lost.eraseOn, today)}.
            </span>
          )}
        </GlassPanel>
      </PageHeader>
      <div className="flex flex-col gap-[var(--gap-section)]">
        <EnquiryDetails enquiry={enquiry} />
        {timeline}
        {files}
      </div>
      {dialog}
    </>
  )
}

/** What is known of them. */
function EnquiryDetails({ enquiry }: { enquiry: Enquiry }): JSX.Element {
  return (
    <GlassCard title="Details" padding="sm">
      <Facts
        columns={3}
        items={[
          { label: 'Contact', value: enquiry.contactName },
          { label: 'Email', value: enquiry.email },
          { label: 'Phone', value: enquiry.phone },
          { label: 'Type', value: enquiry.type ? CLIENT_TYPE_LABELS[enquiry.type] : null, empty: 'Not known yet' },
          {
            label: 'Company number',
            value: enquiry.companyNumber ? (
              <>
                <Reference>{enquiry.companyNumber}</Reference>
                {enquiry.companyNumberNote && <span className="block text-xs text-warning">{enquiry.companyNumberNote}</span>}
              </>
            ) : null
          },
          { label: 'Came from', value: enquiry.sourceDetail ? `${ENQUIRY_SOURCE_LABELS[enquiry.source]}: ${enquiry.sourceDetail}` : ENQUIRY_SOURCE_LABELS[enquiry.source] }
        ]}
      />
      {(enquiry.wants || enquiry.lost?.note) && (
        <div className="mt-4">
          <Facts
            columns={1}
            items={[
              ...(enquiry.wants ? [{ label: 'What they want', value: <span className="whitespace-pre-line">{enquiry.wants}</span> }] : []),
              ...(enquiry.lost?.note ? [{ label: 'Note on losing it', value: <span className="whitespace-pre-line">{enquiry.lost.note}</span> }] : [])
            ]}
          />
        </div>
      )}
    </GlassCard>
  )
}
