/**
 * Adding an enquiry, or changing one, drawn: the name, with the way to
 * Companies House and whoever this may be already; the type and the company
 * number; who to speak to and how; where it came from; what they want; and,
 * for a manager or a partner, whose it is. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useEnquiryDialog(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, type ClientType } from '@shared/domain/clients'
import { ENQUIRY_LIMITS, ENQUIRY_SOURCES, ENQUIRY_SOURCE_LABELS } from '@shared/domain/intake'
import { Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { PersonSelect } from '@renderer/screens/clients/kit/fields'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import { CompanyLookup } from './CompanyLookup'
import { DuplicateLines, type DuplicateAction } from './enquiriesKit'
import type { EnquiryDialogState } from './useEnquiryDialog'

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const SOURCE_OPTIONS = ENQUIRY_SOURCES.map((s) => ({ value: s, label: ENQUIRY_SOURCE_LABELS[s] }))

export interface EnquiryDialogViewProps extends EnquiryDialogState {
  /** The words over a new one that is made of something, and its button. Where that came from isn't asked then. */
  words?: { title: string; description: string; save: string }
  /** What else it asks for, after the form. */
  extra?: ReactNode
  /** What can be done with somebody it may be already, where that isn't opening them. */
  matchAction?: DuplicateAction
}

export function EnquiryDialogView({ words, extra, matchAction, changing, form, typeFromName, change, offerLookup, takeCompany, found, openMatch, manager, people, error, problem, saving, save, onClose }: EnquiryDialogViewProps): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={words?.title ?? (changing ? 'Change the enquiry' : 'Add an enquiry')}
      description={words?.description ?? (changing ? undefined : 'Someone who has asked about your services. A name is enough to start; they become a client when you take them on.')}
      size="lg"
      what={changing ? 'change enquiries' : 'add enquiries'}
      saveLabel={words?.save ?? (changing ? 'Save' : 'Add and open')}
      saving={saving}
      onSave={save}
      problem={problem}
    >
      <Field label="Name" hint="The person’s, or the business’s" error={error('name')}>
        <TextInput value={form.name} maxLength={ENQUIRY_LIMITS.name} onChange={(e) => change('name', e.target.value)} data-autofocus data-testid="enquiry-name" autoComplete="off" />
      </Field>
      {offerLookup && <CompanyLookup name={form.name} onChoose={takeCompany} />}
      <DuplicateLines found={found} open={openMatch} action={matchAction} />
      <Pair>
        <Field label="What they would be as a client" optional hint={typeFromName ? 'From the name; change it if that’s wrong' : undefined} error={error('type')}>
          <Select value={form.type ?? ''} placeholder="Not known yet" options={TYPE_OPTIONS} onChange={(v) => change('type', (v || null) as ClientType | null)} />
        </Field>
        <Field label="Company number" optional error={error('companyNumber')}>
          <TextInput value={form.companyNumber} onChange={(e) => change('companyNumber', e.target.value)} className="ref-figures" autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Who to speak to" optional hint="When the name is a business’s" error={error('contactName')}>
        <TextInput value={form.contactName} maxLength={ENQUIRY_LIMITS.contactName} onChange={(e) => change('contactName', e.target.value)} autoComplete="off" />
      </Field>
      <Pair>
        <Field label="Email" optional error={error('email')}>
          <TextInput type="email" value={form.email} maxLength={ENQUIRY_LIMITS.email} onChange={(e) => change('email', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone" optional error={error('phone')}>
          <TextInput type="tel" value={form.phone} maxLength={ENQUIRY_LIMITS.phone} onChange={(e) => change('phone', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      {/* One made of a message came by that message's channel, which it starts with. */}
      {!words && (
        <Pair>
          <Field label="Where it came from" error={error('source')}>
            <Select value={form.source} options={SOURCE_OPTIONS} onChange={(v) => change('source', v)} />
          </Field>
          <Field label={form.source === 'referral' ? 'Who referred them' : 'More on that'} optional error={error('sourceDetail')}>
            <TextInput value={form.sourceDetail} maxLength={ENQUIRY_LIMITS.sourceDetail} onChange={(e) => change('sourceDetail', e.target.value)} autoComplete="off" />
          </Field>
        </Pair>
      )}
      <Field label="What they want" optional error={error('wants')}>
        <TextArea value={form.wants} rows={3} maxLength={ENQUIRY_LIMITS.wants} onChange={(e) => change('wants', e.target.value)} />
      </Field>
      {manager && <PersonSelect label="Owner" hint="Who follows it up. Staff see only the enquiries they own." value={form.ownerId} onChange={(id) => change('ownerId', id)} people={people} error={error('ownerId')} />}
      {extra}
    </FormDialog>
  )
}
