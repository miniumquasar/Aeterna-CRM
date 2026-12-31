/**
 * Who gets a group reminder, drawn, before it is sent: those who can, each
 * with a tick to take away; those who can't, and why; and beside them what one
 * of them gets, word for word. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * useNewGroupDialog(). Owned by the messages domain.
 */
import { MailX, Send } from 'lucide-react'
import type { GroupClient } from '@shared/contracts/group-messages'
import { GlassPanel, GlassTable, LoadProblem, Loading, Segmented, type Column } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { leftOutWords, timeWords } from './groupKit'
import type { NewGroupDialogViewProps } from './NewGroupDialogView'

const NAME: Column<GroupClient> = { id: 'client', header: 'Client', sortValue: (c) => c.client.name, cell: (c) => <span className="block truncate font-medium text-fg">{c.client.name}</span> }
const GETS: ReadonlyArray<Column<GroupClient>> = [
  NAME,
  {
    id: 'to',
    header: 'To',
    sortValue: (c) => c.to,
    cell: (c) => (
      <span className="block min-w-0">
        <span className="block truncate text-fg-muted">{c.to}</span>
        {c.sharedWith !== undefined && <span className="block text-xs text-fg-muted">Also the address of {plural(c.sharedWith, 'other client')} here</span>}
      </span>
    )
  }
]
const LEFT_OUT: ReadonlyArray<Column<GroupClient>> = [
  NAME,
  { id: 'why', header: 'Why', width: '60%', sortValue: (c) => c.leftOutFor, cell: (c) => <span className="text-fg-muted">{c.leftOutFor && leftOutWords(c.leftOutFor, c.blanks)}</span> }
]

export function NewGroupCheckView(s: Omit<NewGroupDialogViewProps, 'bodyRef'>): JSX.Element {
  if (s.previewProblem) return <LoadProblem size="sm" title="Who gets it couldn’t be worked out" error={s.previewProblem.error} onRetry={s.previewProblem.retry} retrying={s.previewProblem.retrying} />
  if (!s.preview) return <Loading label="Filling in each client’s…" />
  const gets = s.show === 'gets'
  return (
    <>
      <p className="text-sm text-fg-muted">
        From {s.preview.from}.{s.ticked.size > 1 && ` They go one every ${plural(s.seconds, 'second')} while the app is open and somebody is signed in: ${timeWords(s.ticked.size, s.seconds)} in all.`}
      </p>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <Segmented
            size="sm"
            label="Which clients"
            value={s.show}
            onChange={s.setShow}
            options={[
              { value: 'gets', label: `Get it · ${formatCount(s.ticked.size)}` },
              { value: 'leftOut', label: `Can’t · ${formatCount(s.unable.length)}` }
            ]}
          />
          {gets ? (
            <GlassTable
              key="gets"
              caption="Clients who get it"
              columns={GETS}
              rows={s.able}
              rowKey={(c) => c.client.id}
              selectedKeys={s.ticked}
              onSelectionChange={(ids) => s.setTicked(ids as Set<number>)}
              onRowClick={s.read}
              rowLabel={(c) => `Show what ${c.client.name} gets`}
              highlightKey={s.reading?.client.id}
              maxHeight="22rem"
              dense
              empty={<QuietEmpty icon={MailX} title="Nobody in this group can get it" body="The other list says why." />}
            />
          ) : (
            <GlassTable key="leftOut" caption="Clients who can’t get it" columns={LEFT_OUT} rows={s.unable} rowKey={(c) => c.client.id} maxHeight="22rem" dense empty={<QuietEmpty icon={Send} title="Everybody in this group can get it" />} />
          )}
        </div>
        {s.reading && (
          <GlassPanel tone="sunken" padding="sm" aria-label={`What ${s.reading.client.name} gets`}>
            <p className="truncate text-xs text-fg-muted">What {s.reading.client.name} gets</p>
            {s.textProblem ? (
              <p className="mt-2 text-sm text-danger">{s.textProblem}</p>
            ) : !s.text ? (
              <Loading size="sm" label="Filling it in…" />
            ) : (
              <div data-testid="group-reading">
                <p className="mt-1 text-sm font-medium text-fg">{s.text.subject}</p>
                <p className="mt-2 max-h-[20rem] select-text overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-fg">{s.text.body}</p>
              </div>
            )}
          </GlassPanel>
        )}
      </div>
    </>
  )
}
