/**
 * The Request authorisation dialog, drawn (07 §30.4): choose the service
 * (VAT, or Income Tax as the main or a supporting agent) and, when the
 * practice has several, the agent services account; the client's known
 * facts (VAT: the VRN and VAT registration date, from the record and
 * editable; Income Tax: the NINO and the postcode as HMRC holds it, then a
 * confirm step); the result, with the client's link, Copy, Email it to the
 * client and "Expires on {date}"; or HMRC's refusal as a sentence. Visual
 * only (CLAUDE.md, State Separation): everything it shows and does comes
 * from useRequestAuthorisation().
 */
import { ArrowLeft, Copy, Eye, Mail, Send } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, DateInput, Field, GlassButton, GlassPanel, Loading, LoadProblem, RadioCards, Select, TextInput, GlassModal } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { HMRC_SERVICE_CHOICES, choiceLabel, serviceOfChoice, type HmrcServiceChoice, type RequestAuthorisationState } from './useRequestAuthorisation'

const CHOICE_DESCRIPTION: Record<HmrcServiceChoice, string> = {
  'MTD-VAT': 'Making Tax Digital for VAT: read the client’s VAT periods and submit returns.',
  'MTD-IT:main': 'Making Tax Digital for Income Tax, as the client’s main agent.',
  'MTD-IT:supporting': 'Income Tax as a supporting agent, alongside another main agent: fewer permissions at HMRC.'
}

const STEP_DESCRIPTION: Partial<Record<RequestAuthorisationState['step'], string>> = {
  choose: 'Which service the client is to authorise the practice for.',
  facts: 'HMRC checks these against what it holds before it gives the client a link.',
  confirm: 'Check the details once more before the request goes to HMRC.'
}

export function RequestAuthorisationDialog(s: RequestAuthorisationState): JSX.Element {
  const title = s.clientName ? `Request authorisation from ${s.clientName}` : 'Request authorisation'
  return (
    <GlassModal
      open
      onClose={s.close}
      title={title}
      description={STEP_DESCRIPTION[s.step]}
      size="md"
      closeOnBackdrop={false}
      onSubmit={s.step === 'choose' || s.step === 'facts' || s.step === 'confirm' ? () => s.next() : undefined}
      footer={<Footer s={s} />}
    >
      <div data-testid="hmrc-request-authorisation" data-step={s.step}>
        <Body s={s} />
      </div>
    </GlassModal>
  )
}

function Body({ s }: { s: RequestAuthorisationState }): JSX.Element {
  switch (s.step) {
    case 'loading':
      return <Loading label="Reading the client’s record…" />
    case 'problem':
      return <LoadProblem size="sm" title="The client’s record couldn’t be read" error={s.problem} onRetry={s.retry} />
    case 'choose':
      return <Choose s={s} />
    case 'facts':
      return serviceOfChoice(s.choice) === 'MTD-VAT' ? <VatFacts s={s} /> : <IncomeTaxFacts s={s} />
    case 'confirm':
      return <Confirm s={s} />
    case 'result':
      return <Result s={s} />
    case 'refused':
      return <Refused s={s} />
  }
}

function Choose({ s }: { s: RequestAuthorisationState }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <RadioCards
        label="Service"
        columns={3}
        value={s.choice}
        onChange={s.setChoice}
        options={HMRC_SERVICE_CHOICES.map((c) => ({ value: c, label: choiceLabel(c), description: CHOICE_DESCRIPTION[c] }))}
        choiceAttribute="data-hmrc-service"
      />
      {s.connections.length > 1 ? (
        <Field label="Agent services account" hint="The account the request is sent from; the client authorises that account." error={s.errors.connectionId}>
          <Select value={s.connectionId === null ? '' : String(s.connectionId)} onChange={(v) => s.setConnectionId(Number(v))} options={s.connections.map((c) => ({ value: String(c.id), label: c.arn }))} />
        </Field>
      ) : s.connections.length === 1 ? (
        <p className="text-[13px] text-fg-muted">
          Sent from the agent services account <span className="ref-figures text-fg">{s.connections[0].arn}</span>.
        </p>
      ) : (
        <p className="text-[13px] text-danger" role="alert">
          {s.errors.connectionId ?? 'No agent services account is connected. Connect one in Settings → HMRC first.'}
        </p>
      )}
    </div>
  )
}

function VatFacts({ s }: { s: RequestAuthorisationState }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <Field label="VAT registration number" hint={s.vrnFromRecord ? 'From the client’s record; change it here if HMRC holds another.' : '9 digits; the GB prefix is optional.'} error={s.errors.vrn} required>
        <TextInput value={s.vrn} onChange={(e) => s.setVrn(e.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
      <Field
        label="VAT registration date"
        hint={s.vatDateFromRecord ? 'From the client’s record. It must match the date on the client’s VAT registration certificate.' : 'As on the client’s VAT registration certificate.'}
        error={s.errors.vatRegistrationDate}
        required
      >
        <DateInput value={s.vatRegistrationDate} onChange={s.setVatRegistrationDate} />
      </Field>
    </div>
  )
}

function IncomeTaxFacts({ s }: { s: RequestAuthorisationState }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <Field label="National Insurance number" hint="Like AB 12 34 56 C." error={s.errors.nino} required>
        <TextInput value={s.nino} onChange={(e) => s.setNino(e.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
      {s.ninoOnRecord && !s.nino && (
        <div>
          <GlassButton size="sm" variant="ghost" icon={Eye} loading={s.revealingNino} onClick={s.revealNino}>
            Use the one on the record
          </GlassButton>
        </div>
      )}
      <Field
        label="Postcode, as HMRC holds it"
        hint={s.postcodeFromRecord ? 'From the client’s address on the record. HMRC checks it against the address it holds, which may be an older one.' : 'The postcode of the address HMRC holds for the client.'}
        error={s.errors.postcode}
        required
      >
        <TextInput value={s.postcode} onChange={(e) => s.setPostcode(e.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
    </div>
  )
}

function Confirm({ s }: { s: RequestAuthorisationState }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <GlassPanel padding="sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
          <dt className="text-fg-muted">Service</dt>
          <dd className="text-fg">{choiceLabel(s.choice)}</dd>
          <dt className="text-fg-muted">National Insurance number</dt>
          <dd className="ref-figures text-fg">{s.nino}</dd>
          <dt className="text-fg-muted">Postcode</dt>
          <dd className="ref-figures text-fg">{s.postcode}</dd>
        </dl>
      </GlassPanel>
      <Checkbox
        checked={s.postcodeConfirmed}
        onChange={s.setPostcodeConfirmed}
        label="This is the postcode HMRC holds for the client"
        description="If the client has moved and not told HMRC, HMRC still holds the old one, and refuses the request with the new."
      />
      {s.errors.postcodeConfirmed && (
        <p className="text-[13px] text-danger" role="alert">
          {s.errors.postcodeConfirmed}
        </p>
      )}
    </div>
  )
}

function Result({ s }: { s: RequestAuthorisationState }): JSX.Element {
  const r = s.request
  if (!r) return <></>
  return (
    <div className="flex flex-col gap-3" data-testid="hmrc-request-result">
      <p>
        {s.recovered
          ? `A ${choiceLabel(s.choice)} request was already waiting for ${s.clientName} at HMRC, so that one is used. Give the client its link.`
          : `HMRC has the request. Give ${s.clientName} the link below: they open it, sign in to HMRC and accept.`}
      </p>
      {r.clientLink ? (
        <GlassPanel padding="sm">
          <p className="break-all text-[13px] text-fg ref-figures" data-testid="hmrc-request-link">
            {r.clientLink}
          </p>
        </GlassPanel>
      ) : (
        <p className="text-[13px] text-fg-muted">HMRC didn’t give the client’s link this time. Close this and use Refresh from HMRC on the tab to read it again.</p>
      )}
      <p className="text-[13px] text-fg-muted">Expires on {formatDate(r.expiresOn, 'long')}.</p>
    </div>
  )
}

function Refused({ s }: { s: RequestAuthorisationState }): JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid="hmrc-request-refused" role="alert">
      <p className="font-medium text-fg">HMRC refused the request</p>
      <p>{s.refusal}</p>
      {s.refusalOnFact && <p className="text-[13px] text-fg-muted">Check the detail against the client’s papers, change it and send again. If it’s wrong on the record, correct the record too.</p>}
    </div>
  )
}

function Footer({ s }: { s: RequestAuthorisationState }): JSX.Element {
  switch (s.step) {
    case 'loading':
    case 'problem':
      return (
        <GlassButton variant="ghost" onClick={s.close}>
          Cancel
        </GlassButton>
      )
    case 'choose':
      return (
        <>
          <GlassButton variant="ghost" onClick={s.close}>
            Cancel
          </GlassButton>
          <GlassButton variant="primary" type="submit" disabled={s.connections.length === 0}>
            Next
          </GlassButton>
        </>
      )
    case 'facts':
    case 'confirm': {
      const sends = s.step === 'confirm' || serviceOfChoice(s.choice) === 'MTD-VAT'
      return (
        <>
          <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back} disabled={s.sending}>
            Back
          </GlassButton>
          {sends ? (
            <WriteButton variant="primary" type="submit" icon={Send} loading={s.sending}>
              Send to HMRC
            </WriteButton>
          ) : (
            <GlassButton variant="primary" type="submit">
              Next
            </GlassButton>
          )}
        </>
      )
    }
    case 'result':
      return (
        <>
          {s.request?.clientLink && (
            <>
              <GlassButton variant="secondary" icon={Copy} onClick={s.copyLink}>
                Copy
              </GlassButton>
              <GlassButton variant="secondary" icon={Mail} onClick={s.emailLink}>
                Email it to the client
              </GlassButton>
            </>
          )}
          <GlassButton variant="primary" onClick={s.close}>
            Done
          </GlassButton>
        </>
      )
    case 'refused':
      return (
        <>
          <GlassButton variant="ghost" onClick={s.close}>
            Close
          </GlassButton>
          <GlassButton variant="primary" icon={ArrowLeft} onClick={s.back}>
            {s.refusalOnFact ? 'Change the details' : 'Back'}
          </GlassButton>
        </>
      )
  }
}
