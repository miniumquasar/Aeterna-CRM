/**
 * The Request authorisation dialog, its state and actions (07 §30.4, §30.7):
 * the steps from choosing the service and the connection, through the
 * client's known facts (VAT: the VRN and VAT registration date from the
 * record, editable; Income Tax: the NINO and the postcode as HMRC holds it,
 * confirmed before sending), to the client's link or HMRC's refusal as a
 * sentence. Sending goes through `hmrcAgent.request`; main checks the
 * person may work on the client, normalises the facts and recovers a
 * request already waiting (DUPLICATE_AUTHORISATION_REQUEST), which comes
 * back as the result with `recovered`. RequestAuthorisationDialog.tsx draws
 * what this returns; ClientHmrcTab.tsx mounts the two on useClientHmrc()'s
 * requestTarget.
 *
 *   const r = useRequestAuthorisation({ clientId, target, connections, onClose })
 *   if (r.step === 'facts') r.next()
 *
 * The known facts live in the dialog's state only while it is open: they
 * are sent to HMRC once and never kept. The NINO is revealed from the record
 * (an audited read) only when the person asks for it.
 */
import { useState } from 'react'
import {
  type HmrcAgentService,
  type HmrcAgentType,
  type HmrcAuthorisationRequestInfo,
  type HmrcConnectionRef,
  type HmrcConnectionState,
  type HmrcRequestAuthorisationInput
} from '@shared/contracts/hmrc'
import { formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { checkNino, checkVatNumber } from '@shared/domain/references'
import { toast } from '@renderer/components/ui'
import { ApiCallError, call, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { CLIENT_HMRC_QUERIES, HMRC_AGENT_TYPE_LABELS, HMRC_SERVICE_LABELS, type HmrcRequestTarget } from './useClientHmrc'

/** The service and, for Income Tax, the agent type, as one choice. */
export type HmrcServiceChoice = 'MTD-VAT' | 'MTD-IT:main' | 'MTD-IT:supporting'
export const HMRC_SERVICE_CHOICES: readonly HmrcServiceChoice[] = ['MTD-VAT', 'MTD-IT:main', 'MTD-IT:supporting']

export const choiceOf = (service: HmrcAgentService, agentType: HmrcAgentType | null): HmrcServiceChoice => (service === 'MTD-VAT' ? 'MTD-VAT' : agentType === 'supporting' ? 'MTD-IT:supporting' : 'MTD-IT:main')
export const serviceOfChoice = (c: HmrcServiceChoice): HmrcAgentService => (c === 'MTD-VAT' ? 'MTD-VAT' : 'MTD-IT')
export const agentTypeOfChoice = (c: HmrcServiceChoice): HmrcAgentType => (c === 'MTD-IT:supporting' ? 'supporting' : 'main')

/** "VAT", "Income Tax (main agent)". */
export const choiceLabel = (c: HmrcServiceChoice): string => (c === 'MTD-VAT' ? HMRC_SERVICE_LABELS['MTD-VAT'] : `${HMRC_SERVICE_LABELS['MTD-IT']} (${HMRC_AGENT_TYPE_LABELS[agentTypeOfChoice(c)].toLowerCase()})`)

export type RequestStep = 'loading' | 'problem' | 'choose' | 'facts' | 'confirm' | 'result' | 'refused'

/** The form's fields, named as main names them in a refusal. */
export type RequestField = 'connectionId' | 'vrn' | 'vatRegistrationDate' | 'nino' | 'postcode' | 'postcodeConfirmed'

export interface UseRequestAuthorisationArgs {
  clientId: number
  target: HmrcRequestTarget
  /** The environment's connections that have not been disconnected. */
  connections: Array<HmrcConnectionRef & { status: HmrcConnectionState }>
  onClose: () => void
}

export interface RequestAuthorisationState {
  step: RequestStep
  clientName: string
  /** Why the client record couldn't be read (step 'problem'). */
  problem: unknown
  retry: () => void

  choice: HmrcServiceChoice
  setChoice: (c: HmrcServiceChoice) => void
  /** The connected agent services accounts a request can be sent under. */
  connections: HmrcConnectionRef[]
  connectionId: number | null
  setConnectionId: (id: number) => void

  vrn: string
  setVrn: (v: string) => void
  vatRegistrationDate: CivilDate | null
  setVatRegistrationDate: (d: CivilDate | null) => void
  /** Where each VAT fact came from, for the hint under it. */
  vrnFromRecord: boolean
  vatDateFromRecord: boolean

  nino: string
  setNino: (v: string) => void
  /** The record holds a NINO that can be revealed into the field. */
  ninoOnRecord: boolean
  revealNino: () => void
  revealingNino: boolean
  postcode: string
  setPostcode: (v: string) => void
  postcodeFromRecord: boolean
  postcodeConfirmed: boolean
  setPostcodeConfirmed: (v: boolean) => void

  errors: Partial<Record<RequestField, string>>

  /** Moves on a step: choose → facts → (Income Tax) confirm → sent; the last one sends. */
  next: () => void
  back: () => void
  sending: boolean

  /** The request HMRC gave (step 'result'). */
  request: HmrcAuthorisationRequestInfo | null
  /** HMRC said one was already waiting, and this is it. */
  recovered: boolean
  copyLink: () => void
  emailLink: () => void
  /** HMRC's refusal as a sentence (step 'refused'). */
  refusal: string | null
  /** The refusal concerns one of the facts, so the person can change it. */
  refusalOnFact: boolean
  close: () => void
}

const FACT_FIELDS: readonly RequestField[] = ['vrn', 'vatRegistrationDate', 'nino', 'postcode']
const isFactField = (f: string | undefined): f is RequestField => f !== undefined && (FACT_FIELDS as readonly string[]).includes(f)

/** The message the client is sent with the link (in the person's own mail app). */
export function authorisationEmail(clientName: string, choice: HmrcServiceChoice, link: string, expiresOn: string): { subject: string; body: string } {
  const service = serviceOfChoice(choice) === 'MTD-VAT' ? 'VAT' : 'Income Tax'
  return {
    subject: `Please authorise us with HMRC for your ${service}`,
    body: [
      `Dear ${clientName},`,
      '',
      `So that we can deal with HMRC for your ${service} through our software, HMRC needs you to authorise us. Please open the link below and sign in with your HMRC (Government Gateway) user ID:`,
      '',
      link,
      '',
      `The link works until ${expiresOn}. If you have any questions, just reply to this email.`
    ].join('\n')
  }
}

export function useRequestAuthorisation({ clientId, target, connections, onClose }: UseRequestAuthorisationArgs): RequestAuthorisationState {
  const client = useApiQuery('clients.get', { id: clientId })
  const send = useApiMutation('hmrcAgent.request', { invalidates: CLIENT_HMRC_QUERIES })
  const usable = connections.filter((c) => c.status === 'connected').map(({ id, arn }) => ({ id, arn }))

  const [step, setStep] = useState<'choose' | 'facts' | 'confirm' | 'result' | 'refused'>('choose')
  const [choice, setChoiceState] = useState<HmrcServiceChoice>(choiceOf(target.service, target.agentType))
  const [connectionId, setConnectionIdState] = useState<number | null>(usable[0]?.id ?? null)
  // Null until the person types: the record's value shows until then.
  const [vrnTyped, setVrnTyped] = useState<string | null>(null)
  const [vatDateTyped, setVatDateTyped] = useState<{ value: CivilDate | null } | null>(null)
  const [nino, setNinoState] = useState('')
  const [revealingNino, setRevealingNino] = useState(false)
  const [postcodeTyped, setPostcodeTyped] = useState<string | null>(null)
  const [postcodeConfirmed, setPostcodeConfirmedState] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<RequestField, string>>>({})
  const [request, setRequest] = useState<HmrcAuthorisationRequestInfo | null>(null)
  const [recovered, setRecovered] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [refusalOnFact, setRefusalOnFact] = useState(false)

  const record = client.data
  const vrn = vrnTyped ?? record?.vatNumber ?? ''
  const vatRegistrationDate = vatDateTyped ? vatDateTyped.value : (record?.vatRegisteredOn ?? null)
  const postcode = postcodeTyped ?? record?.address.postcode ?? ''
  const service = serviceOfChoice(choice)

  const clear = (field: RequestField): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  /** The facts checked here before anything is sent; main checks them again. */
  const factErrors = (): Partial<Record<RequestField, string>> => {
    const e: Partial<Record<RequestField, string>> = {}
    if (service === 'MTD-VAT') {
      if (!vrn.trim()) e.vrn = 'Enter the client’s VAT registration number.'
      else if (checkVatNumber(vrn).verdict === 'invalid') e.vrn = checkVatNumber(vrn).note ?? 'This isn’t a UK VAT number.'
      if (!vatRegistrationDate) e.vatRegistrationDate = 'Enter the date the client was registered for VAT, as HMRC holds it.'
    } else {
      if (!nino.trim()) e.nino = 'Enter the client’s National Insurance number.'
      else if (checkNino(nino).verdict === 'invalid') e.nino = checkNino(nino).note ?? 'This isn’t a National Insurance number.'
      if (!postcode.trim()) e.postcode = 'Enter the postcode HMRC holds for the client.'
    }
    return e
  }

  const input = (): HmrcRequestAuthorisationInput | null => {
    if (connectionId === null) return null
    if (service === 'MTD-VAT') return vatRegistrationDate ? { service: 'MTD-VAT', vrn: vrn.trim(), vatRegistrationDate, clientId, connectionId } : null
    return { service: 'MTD-IT', nino: nino.trim(), postcode: postcode.trim(), agentType: agentTypeOfChoice(choice), clientId, connectionId }
  }

  const submit = async (): Promise<void> => {
    const body = input()
    if (!body) return
    try {
      const r = await send.mutateAsync(body)
      setRequest(r.request)
      setRecovered(r.recovered)
      setStep('result')
    } catch (err) {
      const message = err instanceof ApiCallError ? err.message : 'HMRC couldn’t be asked just now. Try again in a moment.'
      const field = err instanceof ApiCallError ? err.field : undefined
      setRefusal(message)
      setRefusalOnFact(isFactField(field))
      if (isFactField(field)) setErrors({ [field]: message })
      setStep('refused')
    }
  }

  const next = (): void => {
    if (send.isPending) return
    if (step === 'choose') {
      if (connectionId === null) {
        setErrors({ connectionId: 'Connect the practice’s agent services account in Settings → HMRC first.' })
        return
      }
      setErrors({})
      setStep('facts')
      return
    }
    if (step === 'facts') {
      const e = factErrors()
      setErrors(e)
      if (Object.keys(e).length > 0) return
      if (service === 'MTD-IT') {
        setPostcodeConfirmedState(false)
        setStep('confirm')
        return
      }
      void submit()
      return
    }
    if (step === 'confirm') {
      if (!postcodeConfirmed) {
        setErrors({ postcodeConfirmed: 'Confirm this is the postcode HMRC holds for the client.' })
        return
      }
      void submit()
    }
  }

  const back = (): void => {
    if (send.isPending) return
    if (step === 'facts') setStep('choose')
    else if (step === 'confirm' || step === 'refused') setStep('facts')
  }

  const revealNino = async (): Promise<void> => {
    setRevealingNino(true)
    try {
      const r = await call('clients.reveal', { kind: 'client', id: clientId, field: 'nino' })
      if (r.value) {
        setNinoState(r.display ?? r.value)
        clear('nino')
      } else toast.info('No National Insurance number on the record', { description: 'Type it in, from the client’s papers.' })
    } catch (err) {
      toast.error('The National Insurance number couldn’t be shown', { description: err instanceof ApiCallError ? err.message : 'Type it in instead.' })
    } finally {
      setRevealingNino(false)
    }
  }

  const copyLink = async (): Promise<void> => {
    if (!request?.clientLink) return
    try {
      await navigator.clipboard.writeText(request.clientLink)
      toast.success('Link copied', { description: 'Paste it into a message to the client.' })
    } catch {
      toast.error('The link couldn’t be copied', { description: 'Select it and copy it with Ctrl+C instead.' })
    }
  }

  const emailLink = (): void => {
    if (!request?.clientLink || !record) return
    const { subject, body } = authorisationEmail(record.name, choice, request.clientLink, formatCivilDate(request.expiresOn, 'long'))
    window.open(`mailto:${encodeURIComponent(record.email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`)
  }

  const common = {
    clientName: record?.name ?? '',
    problem: client.error,
    retry: () => void client.refetch(),
    choice,
    setChoice: (c: HmrcServiceChoice) => {
      setChoiceState(c)
      setErrors({})
    },
    connections: usable,
    connectionId,
    setConnectionId: (id: number) => {
      setConnectionIdState(id)
      clear('connectionId')
    },
    vrn,
    setVrn: (v: string) => {
      setVrnTyped(v)
      clear('vrn')
    },
    vatRegistrationDate,
    setVatRegistrationDate: (d: CivilDate | null) => {
      setVatDateTyped({ value: d })
      clear('vatRegistrationDate')
    },
    vrnFromRecord: vrnTyped === null && !!record?.vatNumber,
    vatDateFromRecord: vatDateTyped === null && !!record?.vatRegisteredOn,
    nino,
    setNino: (v: string) => {
      setNinoState(v)
      clear('nino')
    },
    ninoOnRecord: !!record?.nino.set,
    revealNino: () => void revealNino(),
    revealingNino,
    postcode,
    setPostcode: (v: string) => {
      setPostcodeTyped(v)
      clear('postcode')
    },
    postcodeFromRecord: postcodeTyped === null && !!record?.address.postcode,
    postcodeConfirmed,
    setPostcodeConfirmed: (v: boolean) => {
      setPostcodeConfirmedState(v)
      clear('postcodeConfirmed')
    },
    errors,
    next,
    back,
    sending: send.isPending,
    request,
    recovered,
    copyLink: () => void copyLink(),
    emailLink,
    refusal,
    refusalOnFact,
    close: onClose
  }

  if (client.isPending) return { ...common, step: 'loading' }
  if (client.isError) return { ...common, step: 'problem' }
  return { ...common, step }
}

