/**
 * Settings → Proposals and letters, drawn: the fee table in the practice's
 * order, the wording of each kind and whether it is still to be written, VAT,
 * and the days a proposal stays open. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useLettersSection(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Coins, Pencil, Plus } from 'lucide-react'
import { serviceLabel } from '@shared/domain/clients'
import { LETTER_KINDS, LETTER_KIND_LABELS, feeWords } from '@shared/domain/letters'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, GlassBadge, TextInput, Toggle } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import type { LettersSectionReady } from './useLettersSection'

export interface LettersSectionViewProps extends LettersSectionReady {
  /** The dialog that is open, drawn. */
  dialog?: ReactNode
}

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

export function LettersSectionView({ dialog, ...l }: LettersSectionViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <Block id="letters-fees" title="Fee table" description="The services you offer and what you usually charge. They are chosen from when a proposal or an engagement letter is written, where the wording and the fee can still be changed.">
        <Fees {...l} />
      </Block>
      <Block
        id="letters-wording"
        title="Your wording"
        description="AETERNA CRM comes with headings and no wording: what your letters say, and that it says what the law and your professional body ask for, is yours to settle. A letter can’t be made while a blank is left in it."
      >
        <Wording {...l} />
      </Block>
      <Block id="letters-proposals" title="Fees and proposals" description="What a letter that is written from now on starts with.">
        <Proposals {...l} />
      </Block>
      {!l.mayChange && <p className="text-[13px] text-fg-muted">A partner changes these.</p>}
      {dialog}
    </div>
  )
}

function Fees({ settings: { fees }, mayChange, saving, move, edit }: LettersSectionReady): JSX.Element {
  return (
    <>
      {fees.length === 0 ? (
        <QuietEmpty icon={Coins} title="No services yet" body="Add each service you offer, with its fee and how often you charge it." />
      ) : (
        <ol className="hairline flex flex-col divide-y" aria-label="Fee table">
          {fees.map((fee, i) => (
            <li key={fee.key} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
              <span className="min-w-0 flex-1">
                <span className={cx('flex flex-wrap items-center gap-2 text-sm font-medium', fee.on ? 'text-fg' : 'text-fg-muted')}>
                  {fee.label}
                  <span className="tabular font-normal">{feeWords(fee)}</span>
                  {!fee.on && (
                    <GlassBadge tone="neutral" size="sm">
                      Off
                    </GlassBadge>
                  )}
                </span>
                <span className="block text-xs leading-5 text-fg-muted">
                  {fee.label === serviceLabel(fee.service) ? '' : `${serviceLabel(fee.service)}. `}
                  {fee.about}
                </span>
              </span>
              {mayChange && (
                <span className="flex shrink-0 items-center gap-0.5">
                  <WriteButton size="sm" variant="ghost" iconOnly icon={ArrowUp} aria-label={`Move ${fee.label} up`} disabled={saving || i === 0} onClick={() => move(fee, -1)} />
                  <WriteButton size="sm" variant="ghost" iconOnly icon={ArrowDown} aria-label={`Move ${fee.label} down`} disabled={saving || i === fees.length - 1} onClick={() => move(fee, 1)} />
                  <WriteButton size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Change ${fee.label}`} disabled={saving} onClick={() => edit({ what: 'fee', fee })} />
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {mayChange && (
        <div className="mt-3">
          <WriteButton size="sm" icon={Plus} disabled={saving} onClick={() => edit({ what: 'fee', fee: 'new' })} data-testid="fee-add">
            Add a service
          </WriteButton>
        </div>
      )}
    </>
  )
}

function Wording({ settings: { wording }, unwritten, mayChange, saving, edit }: LettersSectionReady): JSX.Element {
  return (
    <ul className="hairline flex flex-col divide-y" aria-label="Wording">
      {LETTER_KINDS.map((kind) => (
        <li key={kind} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
              {LETTER_KIND_LABELS[kind]}
              <GlassBadge tone={unwritten.has(kind) ? 'warning' : 'success'} dot size="sm">
                {unwritten.has(kind) ? 'Still to be written' : 'Written'}
              </GlassBadge>
            </span>
            <span className="block truncate text-xs leading-5 text-fg-muted">{wording[kind].title}</span>
          </span>
          {mayChange && (
            <WriteButton size="sm" icon={Pencil} disabled={saving} onClick={() => edit({ what: 'wording', kind })} data-testid={`wording-${kind}`}>
              Change
            </WriteButton>
          )}
        </li>
      ))}
    </ul>
  )
}

function Proposals({ settings, mayChange, saving, setPlusVat, days, setDays, limits, daysError, daysChanged, saveDays }: LettersSectionReady): JSX.Element {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <Toggle checked={settings.plusVat} disabled={!mayChange || saving} onChange={setPlusVat} label="VAT is added to these fees" description="The table in a letter then says “Fee, plus VAT”." />
      <div className="max-w-xs">
        <Field label="Days a proposal stays open" hint={`From ${limits.min} to ${limits.max} days.`} error={daysError}>
          <TextInput inputMode="numeric" className="tabular" value={days} disabled={!mayChange} trailing={<span className="text-xs">days</span>} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </div>
      {mayChange && (
        <div>
          <WriteButton size="sm" variant="primary" loading={saving} disabled={!daysChanged} onClick={saveDays}>
            Save
          </WriteButton>
        </div>
      )}
    </div>
  )
}
