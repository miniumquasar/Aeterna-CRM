/**
 * The client's full record, drawn in four groups: details, references,
 * contact and practice, with what HMRC's identity check found when it asks
 * before a save. Under the year end, a hint pointing to the Accounting
 * periods card on the Deadlines tab (07 §36.7); with Ceased or Dissolved
 * chosen, the offer of *Stop deadlines…* (07 §36.5). Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from useClientEditDialog(). Owned by the clients domain.
 */
import { Ban } from 'lucide-react'
import type { HmrcIdentityChangeCheck } from '@shared/contracts/hmrc'
import type { Client } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, VAT_SCHEMES, VAT_SCHEME_LABELS, VAT_STAGGERS, VAT_STAGGER_LABELS, tidyPostcode } from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_DESCRIPTIONS, CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import {
  checkAccountsOfficeReference,
  checkAuthenticationCode,
  checkCharityNumber,
  checkCompanyNumber,
  checkNino,
  checkPayeReference,
  checkUtr,
  checkVatNumber,
  formatAccountsOfficeReference,
  formatUtr,
  formatVatNumber
} from '@shared/domain/references'
import { DateInput, Field, Select, Tabs, TextArea, TextInput, Toggle } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PersonSelect, ReferenceField, SealedField, YearEndField } from './kit/fields'
import { FormDialog, Pair } from './kit/ui'
import type { ClientEditDialogState, Group } from './useClientEditDialog'

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))
const STAGGER_OPTIONS = VAT_STAGGERS.map((s) => ({ value: s, label: VAT_STAGGER_LABELS[s] }))
const SCHEME_OPTIONS = VAT_SCHEMES.map((s) => ({ value: s, label: VAT_SCHEME_LABELS[s] }))

/** What the check found, in main's words: the warning, the clients that may be the same business, and what to do. */
export function IdentityRecheckBody({ check }: { check: HmrcIdentityChangeCheck }): JSX.Element {
  const more = check.otherPossibleMatches
  return (
    <div className="flex flex-col gap-3">
      {check.warning && <p>{check.warning}</p>}
      {(check.possibleMatches.length > 0 || more > 0) && (
        <div>
          <p className="font-medium text-fg">Other clients that may be the same business</p>
          <ul className="mt-1 list-disc pl-5">
            {check.possibleMatches.map((m) => (
              <li key={m.id}>
                {m.name}: {m.sharesText}
              </li>
            ))}
            {more > 0 && <li>{check.possibleMatches.length > 0 ? `${more} more that you can’t open` : `${more} that you can’t open`}</li>}
          </ul>
        </div>
      )}
      <p>
        <span className="font-medium text-fg">Recommended: </span>
        {check.recommended.sentence}
      </p>
    </div>
  )
}

const TABS = [
  { id: 'details', label: 'Details' },
  { id: 'references', label: 'References' },
  { id: 'contact', label: 'Contact' },
  { id: 'practice', label: 'Practice' }
]

export type ClientEditDialogViewProps = ClientEditDialogState & { client: Client; onClose: () => void }

export function ClientEditDialogView({
  client,
  onClose,
  d,
  group,
  setGroup,
  set,
  err,
  company,
  person,
  noLongerNow,
  today,
  people,
  partners,
  saving,
  removing,
  problem,
  submit,
  tryDelete,
  offerStop,
  stopDeadlines
}: ClientEditDialogViewProps): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Edit ${client.name}`}
      what="change clients"
      description={`${client.code} · ${CLIENT_TYPE_LABELS[client.type]}`}
      size="lg"
      saveLabel="Save changes"
      saving={saving}
      onSave={() => void submit()}
      onRemove={client.can.delete ? () => void tryDelete() : undefined}
      removeLabel="Delete client…"
      removing={removing}
      problem={problem}
    >
      <Tabs label="Parts of the client record" variant="pill" tabs={TABS} value={group} onChange={(id) => setGroup(id as Group)} panelClassName="pt-5">
        {group === 'details' && (
          <div className="flex flex-col gap-4">
            <Field label="Client name" error={err('name')}>
              <TextInput value={d.name} onChange={(e) => set('name', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Trading name" optional hint="Other names it goes by are kept on the Registers tab" error={err('tradingName')}>
              <TextInput value={d.tradingName} onChange={(e) => set('tradingName', e.target.value)} autoComplete="off" />
            </Field>
            <Pair>
              <Field label="Type of client" error={err('type')}>
                <Select value={d.type} onChange={(v) => set('type', v)} options={TYPE_OPTIONS} />
              </Field>
              <Field label="Status" hint={CLIENT_STATUS_DESCRIPTIONS[d.status]} error={err('status')}>
                <Select value={d.status} onChange={(v) => set('status', v)} options={STATUS_OPTIONS} />
              </Field>
            </Pair>
            {offerStop && (
              <div
                role="note"
                aria-label="Stop deadlines"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning-soft px-3 py-2"
                data-testid="client-edit-stop-offer"
              >
                <p className="min-w-0 flex-1 text-[13px] leading-5 text-fg">
                  Add the date it stopped with Stop deadlines…: it stops the deadlines from that date and keeps the final ones. The changes here are saved first.
                </p>
                <WriteButton size="sm" icon={Ban} onClick={() => void stopDeadlines()} loading={saving} disabled={removing} data-testid="client-edit-stop">
                  Stop deadlines…
                </WriteButton>
              </div>
            )}
            <Pair>
              <Field
                label="Client code"
                hint={client.can.changeCode ? 'Can be changed, never removed: the client’s records are kept under it' : 'Only a manager or a partner can change it'}
                error={err('code')}
              >
                <TextInput value={d.code} onChange={(e) => set('code', e.target.value.toUpperCase())} readOnly={!client.can.changeCode} className="ref-figures" autoComplete="off" />
              </Field>
              <YearEndField value={d.yearEnd} onChange={(v) => set('yearEnd', v)} error={err('yearEnd')} />
            </Pair>
            <p className="-mt-2 text-[13px] leading-5 text-fg-muted" data-testid="client-edit-year-end-hint">
              A period that was shortened or extended, or a new year end given to Companies House on an AA01, is recorded with Change the accounting period… on the Accounting periods card of the Deadlines tab, which shows the deadlines it moves first. A year end changed here alone takes a period that now ends sooner as shortened.
            </p>
            <Pair>
              {(company || d.incorporationDate) && (
                <Field label="Incorporated on" optional error={err('incorporationDate')}>
                  <DateInput value={d.incorporationDate} onChange={(v) => set('incorporationDate', v)} max={today} />
                </Field>
              )}
              {(person || d.dateOfBirth) && (
                <Field label="Date of birth" optional error={err('dateOfBirth')}>
                  <DateInput value={d.dateOfBirth} onChange={(v) => set('dateOfBirth', v)} max={today} />
                </Field>
              )}
            </Pair>
            <Field label="Notes" optional error={err('notes')}>
              <TextArea value={d.notes} onChange={(e) => set('notes', e.target.value)} rows={4} />
            </Field>
          </div>
        )}
        {group === 'references' && (
          <div className="flex flex-col gap-4">
            <p className="text-[13px] leading-5 text-fg-muted">Each reference is checked as you type. One that doesn’t pass is still saved as entered, with a note, and flagged under Issues until it is corrected.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(company || d.companyNumber) && (
                <ReferenceField label="Company number" value={d.companyNumber} onChange={(v) => set('companyNumber', v)} check={checkCompanyNumber} shape="8 digits, or 2 letters and 6 digits" error={err('companyNumber')} />
              )}
              {(company || client.chAuthCode.set) && (
                <SealedField label="Companies House authentication code" held={client.chAuthCode.set} value={d.chAuthCode} onChange={(v) => set('chAuthCode', v)} check={checkAuthenticationCode} shape="6 letters and digits" error={err('chAuthCode')} />
              )}
              <ReferenceField label={company ? 'UTR' : 'Self Assessment UTR'} value={d.utr} onChange={(v) => set('utr', v)} check={checkUtr} format={formatUtr} shape="10 digits" error={err('utr')} />
              {(company || d.ctUtr) && <ReferenceField label="Corporation Tax UTR" value={d.ctUtr} onChange={(v) => set('ctUtr', v)} check={checkUtr} format={formatUtr} shape="10 digits" error={err('ctUtr')} />}
              {(person || client.nino.set) && (
                <SealedField label="National Insurance number" held={client.nino.set} value={d.nino} onChange={(v) => set('nino', v)} check={checkNino} shape="2 letters, 6 digits and a letter A to D" error={err('nino')} />
              )}
              <ReferenceField label="VAT number" value={d.vatNumber} onChange={(v) => set('vatNumber', v)} check={checkVatNumber} format={formatVatNumber} shape="9 digits; the GB prefix is optional" error={err('vatNumber')} />
              {(d.vatNumber.trim() || d.vatStagger || d.vatScheme || d.vatRegisteredOn || d.mtdVat) && (
                <>
                  <Field label="VAT periods" optional error={err('vatStagger')}>
                    <Select value={d.vatStagger} onChange={(v) => set('vatStagger', v)} options={STAGGER_OPTIONS} placeholder="Not set" />
                  </Field>
                  <Field label="VAT scheme" optional error={err('vatScheme')}>
                    <Select value={d.vatScheme} onChange={(v) => set('vatScheme', v)} options={SCHEME_OPTIONS} placeholder="Not set" />
                  </Field>
                  {/* No upper limit: HMRC can give a registration date still to come. */}
                  <Field label="VAT registration date" optional hint="As on the VAT registration certificate" error={err('vatRegisteredOn')}>
                    <DateInput value={d.vatRegisteredOn} onChange={(v) => set('vatRegisteredOn', v)} />
                  </Field>
                  <div className="sm:pt-6">
                    <Toggle label="Making Tax Digital for VAT" description="Returns go through MTD-compatible software" checked={d.mtdVat} onChange={(v) => set('mtdVat', v)} />
                  </div>
                </>
              )}
              <ReferenceField label="Employer PAYE reference" value={d.payeRef} onChange={(v) => set('payeRef', v)} check={checkPayeReference} shape="123/AB45678" error={err('payeRef')} />
              <ReferenceField
                label="Accounts Office reference"
                value={d.accountsOfficeRef}
                onChange={(v) => set('accountsOfficeRef', v)}
                check={checkAccountsOfficeReference}
                format={formatAccountsOfficeReference}
                shape="13 characters, like 123PA00123456"
                error={err('accountsOfficeRef')}
              />
              {(d.type === 'charity' || d.charityNumber) && (
                <ReferenceField label="Charity number" value={d.charityNumber} onChange={(v) => set('charityNumber', v)} check={checkCharityNumber} shape="Up to 7 digits, SC0 and 5 digits, or NIC and 6 digits" error={err('charityNumber')} />
              )}
            </div>
          </div>
        )}
        {group === 'contact' && (
          <div className="flex flex-col gap-4">
            <Pair>
              <Field label="Email" optional error={err('email')}>
                <TextInput type="email" value={d.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Phone" optional error={err('phone')}>
                <TextInput type="tel" value={d.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="off" />
              </Field>
            </Pair>
            <Field label="Website" optional error={err('website')}>
              <TextInput value={d.website} onChange={(e) => set('website', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Address line 1" optional error={err('address')}>
              <TextInput value={d.line1} onChange={(e) => set('line1', e.target.value, 'address')} autoComplete="off" />
            </Field>
            <Field label="Address line 2" optional>
              <TextInput value={d.line2} onChange={(e) => set('line2', e.target.value, 'address')} autoComplete="off" />
            </Field>
            <Pair>
              <Field label="Town or city" optional>
                <TextInput value={d.town} onChange={(e) => set('town', e.target.value, 'address')} autoComplete="off" />
              </Field>
              <Field label="County" optional>
                <TextInput value={d.county} onChange={(e) => set('county', e.target.value, 'address')} autoComplete="off" />
              </Field>
            </Pair>
            <Pair>
              <Field label="Postcode" optional warning={d.postcode.trim() && !tidyPostcode(d.postcode).looksRight && !d.country.trim() ? 'That doesn’t look like a UK postcode. It is kept as typed.' : null}>
                <TextInput value={d.postcode} onChange={(e) => set('postcode', e.target.value, 'address')} autoComplete="off" />
              </Field>
              <Field label="Country" optional hint="Leave empty for the United Kingdom">
                <TextInput value={d.country} onChange={(e) => set('country', e.target.value, 'address')} autoComplete="off" />
              </Field>
            </Pair>
          </div>
        )}
        {group === 'practice' && (
          <div className="flex flex-col gap-4">
            <Pair>
              <PersonSelect
                label="Looked after by"
                value={d.assignedToId}
                onChange={(v) => set('assignedToId', v)}
                people={people ?? (client.assignedTo ? [client.assignedTo] : [])}
                hint={client.can.assign ? 'Staff see only the clients they look after' : 'Only a manager or a partner can change this'}
                disabled={!client.can.assign}
                error={err('assignedToId')}
              />
              <PersonSelect
                label="Responsible partner"
                value={d.partnerId}
                onChange={(v) => set('partnerId', v)}
                people={partners ?? (client.partner ? [client.partner] : [])}
                emptyLabel="Not chosen"
                disabled={!client.can.assign}
                error={err('partnerId')}
              />
            </Pair>
            <Pair>
              <Field label="Engagement letter signed" optional error={err('engagementLetterOn')}>
                <DateInput value={d.engagementLetterOn} onChange={(v) => set('engagementLetterOn', v)} max={today} />
              </Field>
              {(noLongerNow || d.relationshipEndedOn) && (
                <Field label="Relationship ended" optional hint="AML records are kept five years from this date" error={err('relationshipEndedOn')}>
                  <DateInput value={d.relationshipEndedOn} onChange={(v) => set('relationshipEndedOn', v)} max={today} />
                </Field>
              )}
            </Pair>
          </div>
        )}
      </Tabs>
    </FormDialog>
  )
}
