/**
 * Settings → Enquiries and messages, drawn: how many days a lost enquiry and
 * a message on the review list are kept, which a partner changes; and the
 * senders the app knows what to do with, each with the way to undo it. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows
 * and does comes from useEnquiriesSection(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { MailQuestion } from 'lucide-react'
import type { IntakePeriods } from '@shared/contracts/intake'
import type { MessageSender } from '@shared/contracts/messages'
import { formatInstant } from '@shared/domain/dates'
import { MESSAGE_CHANNEL_LABELS } from '@shared/domain/messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, FieldPair, FormProblem, GlassTable, Loading, LoadProblem, TextInput, type Column } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import type { EnquiriesSectionReady } from './useEnquiriesSection'

const PERIODS: ReadonlyArray<{ period: keyof IntakePeriods; label: string; hint: string }> = [
  { period: 'lostDays', label: 'A lost enquiry', hint: 'With its details, its timeline and its folder' },
  { period: 'heldDays', label: 'A message nobody acts on', hint: 'On the review list, with its files' }
]

function Block({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4">
        <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
          {title}
        </h3>
        <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>
      </div>
      {children}
    </section>
  )
}

export function EnquiriesSectionView(e: EnquiriesSectionReady): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <Block id="enquiries-periods" title="How long they are kept" description="After that they are erased for good. The new period holds for what already waits too. A backup made before still holds them until it is tidied away.">
        <div className="flex max-w-xl flex-col gap-4">
          <FieldPair>
            {PERIODS.map(({ period, label, hint }) => (
              <Field key={period} label={label} hint={`${hint}. From ${e.limits[period].min} to ${e.limits[period].max} days.`} error={e.error(period)}>
                <TextInput
                  inputMode="numeric"
                  className="tabular"
                  value={e.days[period]}
                  disabled={!e.mayChange}
                  trailing={<span className="text-xs">days</span>}
                  onChange={(ev) => e.setDays(period, ev.target.value)}
                />
              </Field>
            ))}
          </FieldPair>
          <FormProblem spaced={false}>{e.problem}</FormProblem>
          {e.mayChange ? (
            <div>
              <WriteButton size="sm" variant="primary" loading={e.saving} disabled={!e.changed} onClick={e.save}>
                Save
              </WriteButton>
            </div>
          ) : (
            <p className="text-[13px] text-fg-muted">A partner changes these.</p>
          )}
        </div>
      </Block>
      <Block id="enquiries-senders" title="Senders" description="Whoever is blocked, and whoever a client is offered first for when a message of theirs comes.">
        <Senders {...e} />
      </Block>
    </div>
  )
}

function Senders({ senders, sendersProblem, forget, forgetting }: EnquiriesSectionReady): JSX.Element {
  if (sendersProblem) return <LoadProblem size="sm" title="The senders couldn’t be loaded" error={sendersProblem.error} onRetry={sendersProblem.retry} retrying={sendersProblem.retrying} />
  if (!senders) return <Loading size="sm" label="Loading the senders…" />
  if (senders.length === 0) return <QuietEmpty icon={MailQuestion} title="Nobody yet" body="Block a sender, or have one remembered for a client, from a message on the review list." />
  const columns: Array<Column<MessageSender>> = [
    {
      id: 'address',
      header: 'Sender',
      sortValue: (x) => x.address.toLowerCase(),
      cell: (x) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{x.address}</span>
          <span className="block text-xs text-fg-muted">{MESSAGE_CHANNEL_LABELS[x.channel]}</span>
        </span>
      )
    },
    {
      id: 'rule',
      header: 'What happens',
      sortValue: (x) => (x.rule === 'blocked' ? '' : (x.client?.name ?? '')),
      cell: (x) => (
        <span className="block min-w-0">
          <span className="block truncate text-fg">{x.rule === 'blocked' ? 'Blocked' : `${x.client?.name ?? 'A client'} is offered first`}</span>
          {x.rule === 'blocked' && x.turnedAway > 0 && <span className="block text-xs text-fg-muted">{plural(x.turnedAway, 'message')} not kept</span>}
        </span>
      )
    },
    { id: 'since', header: 'Since', width: '8rem', hideBelow: 'md', sortValue: (x) => x.since, cell: (x) => <span className="text-fg-muted">{formatInstant(x.since, { time: false })}</span> },
    {
      id: 'actions',
      header: '',
      width: '1%',
      align: 'end',
      cell: (x) => {
        const words = x.rule === 'blocked' ? 'Unblock' : 'Forget'
        return (
          <WriteButton size="sm" variant="ghost" disabled={forgetting} aria-label={`${words} ${x.address}`} onClick={() => forget(x)}>
            {words}
          </WriteButton>
        )
      }
    }
  ]
  return <GlassTable caption="Senders" columns={columns} rows={senders} rowKey={(x) => x.id} initialSort={{ columnId: 'since', direction: 'desc' }} dense />
}
