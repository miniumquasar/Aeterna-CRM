/**
 * "Update the client from Companies House", drawn: what the register says
 * against what the client record holds, field by field, with a tick for each
 * field to bring in. Only fields that differ can be chosen; applying them is
 * recorded as the person's own change, and the client's deadlines follow.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useUpdateFromCompaniesHouseDialog(). Owned by
 * the integrations domain.
 *
 * The comparison is a plain `<table>`, not GlassTable (a tick box only on
 * the fields that differ, inside a dialog), so it meets GlassTable's
 * checklist itself (03_UI_Spec §7.5, GAP-UI-07): a caption for screen
 * readers, `scope` on each column heading, tabular figures, and rows that
 * follow Settings → Appearance → Density (`h-row`, with GlassTable's
 * vertical cell padding).
 */
import { Check } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, GlassButton, GlassModal, Loading, LoadProblem } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import type { UpdateFromCompaniesHouseDialogState } from './useUpdateFromCompaniesHouseDialog'

export function UpdateFromCompaniesHouseDialogView(s: UpdateFromCompaniesHouseDialogState): JSX.Element {
  const { preview, chosen } = s
  return (
    <GlassModal
      open
      onClose={s.onClose}
      title="Update the client from Companies House"
      description={preview ? `${preview.companyName} (${preview.companyNumber}), as the register has it now. Tick what to bring into ${s.clientName}’s record.` : `What Companies House holds for ${s.clientName}, against the record.`}
      size="lg"
      onSubmit={(e) => {
        e.preventDefault()
        s.apply()
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={s.onClose}>
            Cancel
          </GlassButton>
          <WriteButton type="submit" variant="primary" icon={Check} disabled={!preview || chosen.size === 0} loading={s.applying} data-testid="ch-apply">
            {chosen.size ? `Update ${plural(chosen.size, 'field')}` : 'Update'}
          </WriteButton>
        </>
      }
    >
      {s.loading ? (
        <Loading label="Reading Companies House…" />
      ) : s.problem ? (
        <LoadProblem size="sm" title="Companies House couldn’t be read" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      ) : preview ? (
        <div className="flex flex-col gap-4">
          {s.nothingToChange ? (
            <p className="text-sm text-fg">The record already matches Companies House. Nothing to change.</p>
          ) : (
            <>
              {preview.dissolved && <p className="rounded-xl bg-warning-soft p-3 text-[13px] text-warning">The company is dissolved at Companies House. Bringing in the company status marks this a no-longer client: its deadlines stop, and its records are kept.</p>}
              <table className="tabular w-full text-sm">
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
                <tbody className="hairline divide-y align-top">
                  {preview.fields.map((f) => (
                    <tr key={f.field} className={f.changes ? '' : 'text-fg-muted'}>
                      <td className="h-row py-1.5 pr-2">
                        {f.changes ? <Checkbox checked={chosen.has(f.field)} onChange={(v) => s.toggle(f.field, v)} label={f.label} /> : <span className="pl-7 text-fg-muted">{f.label}</span>}
                      </td>
                      <td className="h-row py-1.5 pr-4 text-fg-muted">{f.from ?? <span className="text-fg-subtle">Not set</span>}</td>
                      <td className={`h-row py-1.5 ${f.changes ? 'font-medium text-fg' : ''}`}>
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
      ) : null}
    </GlassModal>
  )
}
