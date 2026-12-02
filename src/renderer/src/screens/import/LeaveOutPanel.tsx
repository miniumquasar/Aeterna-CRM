/**
 * Leave out…, under the import's report (07 §5, OD-22): a panel with the
 * optional sheets the workbook has and the clients with an issue that needs
 * fixing, each a tick box (the clients with a search), ticked as the report
 * leaves them out, and **Preview again with these left out**, which reads
 * the workbook again without them. What is left out comes in when the
 * import is run again without it. Previewing writes nothing, so the button
 * stays open while AETERNA CRM is read-only. Visual only: the ticks, the
 * search and the call are useImportFlow()'s (`leaveOut`). Owned by the
 * import domain.
 */
import { useId } from 'react'
import { ListX, RefreshCw, SearchX } from 'lucide-react'
import type { ImportLeaveOutClient } from '@shared/contracts/import'
import { Checkbox, EmptyState, GlassButton, GlassPanel, SearchInput } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import type { ImportFlowBusy, LeaveOutState } from './useImportFlow'

export interface LeaveOutPanelProps extends LeaveOutState {
  /** What the import is waiting on: the panel's button waits with a preview and gives way to the rest. */
  busy: ImportFlowBusy
}

/** "2 clients and 1 sheet", or null when there are none of either. */
function counted(clients: number, sheets: number): string | null {
  const parts = [clients && plural(clients, 'client'), sheets && plural(sheets, 'sheet')].filter(Boolean)
  return parts.length ? parts.join(' and ') : null
}

/** The line under a client's name: its CLIENT_ID and why it is offered. */
function clientWords(c: ImportLeaveOutClient): string {
  const why = c.name === null ? 'not in this workbook' : c.needsFixing ? `${plural(c.needsFixing, 'issue needs', 'issues need')} fixing` : 'no issue needs fixing'
  return `${c.key} · ${why}`
}

export function LeaveOutPanel({ open, toggle, sheets, clients, clientCount, search, setSearch, ticked, toggleSheet, toggleClient, leftOut, changed, previewAgain, busy }: LeaveOutPanelProps): JSX.Element {
  const panelId = useId()
  const now = counted(leftOut.clients, leftOut.sheets)
  const tickedNow = counted(ticked.clients.size, ticked.sheets.size)
  return (
    <section className="hairline mt-5 border-t pt-5" data-testid="import-leave-out">
      <div className="flex flex-wrap items-center gap-3">
        <GlassButton size="sm" variant="secondary" icon={ListX} aria-expanded={open} aria-controls={panelId} disabled={busy !== null} onClick={toggle} data-testid="import-leave-out-toggle">
          {open ? 'Close' : 'Leave out…'}
        </GlassButton>
        <p className="text-[13px] leading-5 text-fg-muted">
          {now ? `This report leaves out ${now}. ` : ''}Leave clients or optional sheets out of this import; running it again without them brings them in, adding only what is missing.
        </p>
      </div>
      {open && (
        <GlassPanel tone="sunken" padding="md" className="mt-3 flex flex-col gap-5" id={panelId} role="region" aria-label="What to leave out of the import">
          <fieldset className="min-w-0">
            <legend className="mb-2 text-[13px] font-semibold text-fg">Optional sheets</legend>
            {sheets.length ? (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {sheets.map((name) => (
                  <Checkbox key={name} checked={ticked.sheets.has(name)} onChange={() => toggleSheet(name)} label={name} />
                ))}
              </div>
            ) : (
              <p className="text-[13px] leading-5 text-fg-muted">This workbook has no optional sheets: it has only the ones the import needs.</p>
            )}
            {sheets.length > 0 && <p className="mt-2 text-[13px] leading-5 text-fg-muted">A sheet left out isn’t read, so nothing on it is imported or checked.</p>}
          </fieldset>

          <fieldset className="min-w-0">
            <legend className="mb-2 text-[13px] font-semibold text-fg">Clients with an issue that needs fixing</legend>
            {clientCount ? (
              <>
                <SearchInput value={search} onChange={setSearch} label="Search the clients to leave out" placeholder="Name or CLIENT_ID" size="sm" className="mb-3 w-full sm:w-72" />
                {clients.length ? (
                  <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
                    {clients.map((c) => (
                      <li key={c.key}>
                        <Checkbox checked={ticked.clients.has(c.key)} onChange={() => toggleClient(c.key)} label={c.name ?? c.key} description={clientWords(c)} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState size="sm" icon={SearchX} title="No client matches the search" body="The search looks at the client’s name and CLIENT_ID." />
                )}
                <p className="mt-2 text-[13px] leading-5 text-fg-muted">A client left out takes everything of theirs with it: contacts, deadlines, registers and data issues. The report says how much.</p>
              </>
            ) : (
              <p className="text-[13px] leading-5 text-fg-muted">No client in this workbook has an issue that needs fixing.</p>
            )}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <GlassButton size="sm" variant="primary" icon={RefreshCw} loading={busy === 'preview'} disabled={!changed || (busy !== null && busy !== 'preview')} onClick={previewAgain} data-testid="import-leave-out-preview">
              Preview again with these left out
            </GlassButton>
            <p className="text-[13px] leading-5 text-fg-muted" aria-live="polite">
              {changed ? (tickedNow ? `${tickedNow} ticked.` : 'Nothing ticked: the whole workbook is previewed.') : 'Tick what to leave out, or untick what to bring back in.'}
            </p>
          </div>
        </GlassPanel>
      )}
    </section>
  )
}
