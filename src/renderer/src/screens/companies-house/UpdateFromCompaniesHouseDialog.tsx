/**
 * "Update the client from Companies House": what the register says against
 * what the client record holds, field by field, with a tick for each field
 * to bring in. Only fields that differ can be chosen; applying them is
 * recorded as the person's own change, and the client's deadlines follow.
 */
import { useState } from 'react'
import { Check } from 'lucide-react'
import { type ChUpdateFieldId } from '@shared/contracts/integrations'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, GlassButton, GlassModal, Loading, LoadProblem, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { COMPANIES_HOUSE_QUERIES } from './kit'

export function UpdateFromCompaniesHouseDialog({ clientId, clientName, onClose }: { clientId: number; clientName: string; onClose: () => void }): JSX.Element {
  const preview = useApiQuery('companiesHouse.preview', { clientId }, { staleTime: 0, retry: false })
  // null until the person ticks something: the fields that differ (but not the name) are ticked to begin with.
  const [ticked, setTicked] = useState<Set<ChUpdateFieldId> | null>(null)
  const chosen = ticked ?? new Set<ChUpdateFieldId>((preview.data?.fields ?? []).filter((f) => f.changes && f.field !== 'name').map((f) => f.field))
  const apply = useApiMutation('companiesHouse.applyToClient', {
    invalidates: [...COMPANIES_HOUSE_QUERIES, 'clients.registers', 'onboarding.forClient'],
    onSuccess: (r) => {
      toast.success(r.applied.length ? `${clientName} updated from Companies House` : 'Nothing to change', { description: r.applied.length && (r.deadlines.added || r.deadlines.removed || r.deadlines.updated) ? `Deadlines worked out again: ${r.deadlines.added} added, ${r.deadlines.removed} removed, ${r.deadlines.updated} changed.` : undefined })
      onClose()
    },
    onError: (e) => toast.error('The client couldn’t be updated', { description: e.message })
  })
  const differing = preview.data?.fields.filter((f) => f.changes) ?? []
  const toggle = (field: ChUpdateFieldId, on: boolean): void => {
    const next = new Set(chosen)
    if (on) next.add(field)
    else next.delete(field)
    setTicked(next)
  }
  return (
    <GlassModal
      open
      onClose={onClose}
      title="Update the client from Companies House"
      description={preview.data ? `${preview.data.companyName} (${preview.data.companyNumber}), as the register has it now. Tick what to bring into ${clientName}’s record.` : `What Companies House holds for ${clientName}, against the record.`}
      size="lg"
      onSubmit={(e) => {
        e.preventDefault()
        if (chosen.size) apply.mutate({ clientId, fields: [...chosen] })
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose}>
            Cancel
          </GlassButton>
          <WriteButton type="submit" variant="primary" icon={Check} disabled={!preview.data || chosen.size === 0} loading={apply.isPending} data-testid="ch-apply">
            {chosen.size ? `Update ${plural(chosen.size, 'field')}` : 'Update'}
          </WriteButton>
        </>
      }
    >
      {preview.isPending ? (
        <Loading label="Reading Companies House…" />
      ) : preview.isError ? (
        <LoadProblem size="sm" title="Companies House couldn’t be read" error={preview.error} onRetry={() => void preview.refetch()} retrying={preview.isFetching} />
      ) : (
        <div className="flex flex-col gap-4">
          {differing.length === 0 ? (
            <p className="text-sm text-fg">The record already matches Companies House. Nothing to change.</p>
          ) : (
            <>
              {preview.data.dissolved && <p className="rounded-xl bg-warning-soft p-3 text-[13px] text-warning">The company is dissolved at Companies House. Bringing in the company status marks this a no-longer client: its deadlines stop, and its records are kept.</p>}
              <table className="w-full text-sm">
                <caption className="sr-only">What would change</caption>
                <thead>
                  <tr className="text-left text-xs text-fg-muted">
                    <th scope="col" className="pb-2 pr-2 font-medium">
                      Bring in
                    </th>
                    <th scope="col" className="pb-2 pr-4 font-medium">
                      The record holds
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Companies House says
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/10 align-top">
                  {preview.data.fields.map((f) => (
                    <tr key={f.field} className={f.changes ? '' : 'text-fg-muted'}>
                      <td className="py-2 pr-2">
                        {f.changes ? <Checkbox checked={chosen.has(f.field)} onChange={(v) => toggle(f.field, v)} label={f.label} /> : <span className="pl-7 text-fg-muted">{f.label}</span>}
                      </td>
                      <td className="py-2 pr-4 text-fg-muted">{f.from ?? <span className="text-fg-subtle">Not set</span>}</td>
                      <td className={`py-2 ${f.changes ? 'font-medium text-fg' : ''}`}>
                        {f.to ?? <span className="text-fg-subtle">Not given</span>}
                        {!f.changes && f.to ? <span className="ml-2 text-xs text-fg-subtle">same</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[13px] text-fg-muted">The name is not ticked by default: the practice’s own spelling usually stands. Each change is recorded in the audit log as yours, with what it was before.</p>
            </>
          )}
        </div>
      )}
    </GlassModal>
  )
}
