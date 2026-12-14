/**
 * Settings → Firm details, drawn: the practice's name, address, contact
 * details and references (company number, VAT number, UTR, PAYE reference),
 * as a form for a partner or manager (FirmSectionView) or as they stand for
 * everyone else (FirmReadOnlyView), each with the way to Practice details.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useFirmForm() or useFirmSection(). Owned by the
 * auth domain.
 */
import { ArrowRight, RotateCcw, Save } from 'lucide-react'
import { GlassButton } from '@renderer/components/ui'
import { FirmFields } from '@renderer/screens/auth/firm/FirmFields'
import type { FirmFormState, FirmReadOnlyState } from './useFirmSection'

export function FirmSectionView(props: FirmFormState): JSX.Element {
  return (
    <form
      noValidate
      className="flex flex-col gap-7"
      onSubmit={(e) => {
        e.preventDefault()
        props.submit()
      }}
    >
      <PracticeDetailsLink onOpen={props.openPracticeDetails} />
      {props.groups.map((g) => (
        <FirmFields key={g.title} heading={g.title} fields={g.fields} values={props.values} onChange={props.change} touched={props.touched} onBlur={props.blur} serverError={props.serverError} />
      ))}
      <div className="hairline sticky bottom-0 -mx-7 -mb-7 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t bg-surface-raised/95 px-7 py-4 backdrop-blur">
        <p className="text-xs text-fg-subtle">{props.lastChanged}</p>
        <div className="flex gap-2">
          {props.dirty && (
            <GlassButton variant="ghost" icon={RotateCcw} onClick={props.undo}>
              Undo changes
            </GlassButton>
          )}
          <GlassButton type="submit" variant="primary" icon={Save} loading={props.saving} disabled={!props.dirty}>
            Save firm details
          </GlassButton>
        </div>
      </div>
    </form>
  )
}

export function FirmReadOnlyView({ groups, openPracticeDetails }: Omit<FirmReadOnlyState, 'state'>): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <p className="text-[13px] text-fg-muted">Partners and managers change these.</p>
      <PracticeDetailsLink onOpen={openPracticeDetails} />
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-fg-subtle">{g.title}</h3>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
            {g.facts.map((f) => (
              <div key={f.field} className="min-w-0">
                <dt className="text-xs text-fg-subtle">{f.label}</dt>
                <dd className="truncate text-sm text-fg">{f.value ?? <span className="text-fg-subtle">Not given</span>}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

/** Practice details has no sidebar entry; the firm's other references are reached from here. */
function PracticeDetailsLink({ onOpen }: { onOpen: () => void }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-sunken/60 px-4 py-3" data-print="hide">
      <p className="min-w-[16rem] flex-1 text-[13px] text-fg-muted">The firm’s other references and their renewals (agent codes, AML supervisor, insurance) are in Practice details.</p>
      <GlassButton variant="ghost" size="sm" icon={ArrowRight} iconPosition="end" onClick={onOpen} data-testid="firm-practice-details">
        Practice details
      </GlassButton>
    </div>
  )
}
