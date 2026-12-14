/**
 * The client's full record, edited: state and actions for
 * ClientEditDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the clients domain.
 *
 * The channels:
 *  - `clients.filterOptions`: the people and partners to choose from;
 *  - `clients.update`: only what changed is sent; a reference that fails its
 *    check is still saved, with a note. An edit that changes what HMRC's
 *    identity rests on is checked first (useIdentityRecheck), and the person
 *    is asked before it is saved when there is something to know;
 *  - `clients.deleteCheck`, then `clients.delete`, or `clients.setStatus` to
 *    mark the client as a former client when records the practice must keep
 *    stop the delete.
 *
 * Every mutation invalidates through CLIENT_QUERIES.
 *
 * Choosing Ceased or Dissolved offers *Stop deadlines…* (07 §36.5) to a
 * manager or partner while no ceased date is recorded: the changes are
 * saved as Save changes saves them, then the client file's Deadlines tab
 * opens with `stop: 'facts'` in the route, which asks for the Stop
 * deadlines dialog at its first step. The dates themselves are never
 * edited here: only Stop deadlines… sets them.
 *
 *   const s = useClientEditDialog(client, onClose, startAt)
 *   <ClientEditDialogView client={client} onClose={onClose} {...s} />
 */
import { createElement, useMemo, useState } from 'react'
import type { Client, ClientInput, ClientType, PersonRef, VatScheme, VatStagger, YearEnd } from '@shared/contracts/clients'
import { codeProblem, emailProblem, hasCompanyRecord, isPerson, phoneProblem } from '@shared/domain/clients'
import { isNoLongerStatus, type ClientStatus } from '@shared/domain/client-status'
import { todayInLondon } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { call, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { useFormErrors } from './kit/form'
import { CLIENT_QUERIES } from './kit/ui'
import { IdentityRecheckBody } from './ClientEditDialogView'
import { useIdentityRecheck } from './useIdentityRecheck'

export type Group = 'details' | 'references' | 'contact' | 'practice'

const GROUP_OF: Record<string, Group> = {
  name: 'details',
  tradingName: 'details',
  type: 'details',
  status: 'details',
  code: 'details',
  yearEnd: 'details',
  incorporationDate: 'details',
  dateOfBirth: 'details',
  notes: 'details',
  companyNumber: 'references',
  chAuthCode: 'references',
  utr: 'references',
  ctUtr: 'references',
  nino: 'references',
  vatNumber: 'references',
  vatStagger: 'references',
  vatScheme: 'references',
  vatRegisteredOn: 'references',
  mtdVat: 'references',
  payeRef: 'references',
  accountsOfficeRef: 'references',
  charityNumber: 'references',
  email: 'contact',
  phone: 'contact',
  website: 'contact',
  address: 'contact',
  assignedToId: 'practice',
  partnerId: 'practice',
  engagementLetterOn: 'practice',
  relationshipEndedOn: 'practice'
}

export interface Draft {
  name: string
  tradingName: string
  type: ClientType
  status: ClientStatus
  code: string
  yearEnd: YearEnd | null
  incorporationDate: string | null
  dateOfBirth: string | null
  notes: string
  companyNumber: string
  utr: string
  ctUtr: string
  vatNumber: string
  vatStagger: VatStagger | ''
  vatScheme: VatScheme | ''
  vatRegisteredOn: string | null
  mtdVat: boolean
  payeRef: string
  accountsOfficeRef: string
  charityNumber: string
  /** undefined: keep what's held; null: remove it; text: the new value. */
  nino: string | null | undefined
  chAuthCode: string | null | undefined
  email: string
  phone: string
  website: string
  line1: string
  line2: string
  town: string
  county: string
  postcode: string
  country: string
  assignedToId: number | null
  partnerId: number | null
  engagementLetterOn: string | null
  relationshipEndedOn: string | null
}

function draftOf(c: Client): Draft {
  return {
    name: c.name,
    tradingName: c.tradingName ?? '',
    type: c.type,
    status: c.status,
    code: c.code,
    yearEnd: c.yearEnd,
    incorporationDate: c.incorporationDate,
    dateOfBirth: c.dateOfBirth,
    notes: c.notes ?? '',
    companyNumber: c.companyNumber ?? '',
    utr: c.utr ?? '',
    ctUtr: c.ctUtr ?? '',
    vatNumber: c.vatNumber ?? '',
    vatStagger: c.vatStagger ?? '',
    vatScheme: c.vatScheme ?? '',
    vatRegisteredOn: c.vatRegisteredOn,
    mtdVat: c.mtdVat,
    payeRef: c.payeRef ?? '',
    accountsOfficeRef: c.accountsOfficeRef ?? '',
    charityNumber: c.charityNumber ?? '',
    nino: undefined,
    chAuthCode: undefined,
    email: c.email ?? '',
    phone: c.phone ?? '',
    website: c.website ?? '',
    line1: c.address.line1 ?? '',
    line2: c.address.line2 ?? '',
    town: c.address.town ?? '',
    county: c.address.county ?? '',
    postcode: c.address.postcode ?? '',
    country: c.address.country ?? '',
    assignedToId: c.assignedTo?.id ?? null,
    partnerId: c.partner?.id ?? null,
    engagementLetterOn: c.engagementLetterOn,
    relationshipEndedOn: c.relationshipEndedOn
  }
}

const blank = (s: string): string | null => (s.trim() === '' ? null : s.trim())

/** The statuses that offer Stop deadlines… (07 §36.5). */
const STOP_STATUSES: readonly ClientStatus[] = ['ceased', 'dissolved']

/** Only what changed, as the update channel takes it. */
function changes(c: Client, d: Draft): ClientInput {
  const out: ClientInput = {}
  const text = <K extends keyof ClientInput>(key: K, now: string, was: string | null): void => {
    if ((blank(now) ?? null) !== (was ?? null)) (out as Record<string, unknown>)[key] = blank(now)
  }
  if (d.name.trim() !== c.name) out.name = d.name.trim()
  text('tradingName', d.tradingName, c.tradingName)
  if (d.type !== c.type) out.type = d.type
  if (d.status !== c.status) out.status = d.status
  if (d.code.trim().toUpperCase() !== c.code.toUpperCase()) out.code = d.code.trim()
  if (JSON.stringify(d.yearEnd) !== JSON.stringify(c.yearEnd)) out.yearEnd = d.yearEnd
  if (d.incorporationDate !== c.incorporationDate) out.incorporationDate = d.incorporationDate
  if (d.dateOfBirth !== c.dateOfBirth) out.dateOfBirth = d.dateOfBirth
  text('notes', d.notes, c.notes)
  text('companyNumber', d.companyNumber, c.companyNumber)
  text('utr', d.utr, c.utr)
  text('ctUtr', d.ctUtr, c.ctUtr)
  text('vatNumber', d.vatNumber, c.vatNumber)
  if ((d.vatStagger || null) !== c.vatStagger) out.vatStagger = d.vatStagger || null
  if ((d.vatScheme || null) !== c.vatScheme) out.vatScheme = d.vatScheme || null
  if (d.vatRegisteredOn !== c.vatRegisteredOn) out.vatRegisteredOn = d.vatRegisteredOn
  if (d.mtdVat !== c.mtdVat) out.mtdVat = d.mtdVat
  text('payeRef', d.payeRef, c.payeRef)
  text('accountsOfficeRef', d.accountsOfficeRef, c.accountsOfficeRef)
  text('charityNumber', d.charityNumber, c.charityNumber)
  if (d.nino === null) out.nino = null
  else if (d.nino !== undefined && d.nino.trim()) out.nino = d.nino.trim()
  if (d.chAuthCode === null) out.chAuthCode = null
  else if (d.chAuthCode !== undefined && d.chAuthCode.trim()) out.chAuthCode = d.chAuthCode.trim()
  text('email', d.email, c.email)
  text('phone', d.phone, c.phone)
  text('website', d.website, c.website)
  const address = { line1: d.line1, line2: d.line2, town: d.town, county: d.county, postcode: d.postcode, country: d.country }
  const before = c.address
  const addressChanged = (Object.keys(address) as Array<keyof typeof address>).some((k) => (blank(address[k]) ?? null) !== (before[k] ?? null))
  if (addressChanged) out.address = Object.fromEntries(Object.entries(address).map(([k, v]) => [k, blank(v)]))
  if (d.assignedToId !== (c.assignedTo?.id ?? null)) out.assignedToId = d.assignedToId
  if (d.partnerId !== (c.partner?.id ?? null)) out.partnerId = d.partnerId
  if (d.engagementLetterOn !== c.engagementLetterOn) out.engagementLetterOn = d.engagementLetterOn
  if (d.relationshipEndedOn !== c.relationshipEndedOn) out.relationshipEndedOn = d.relationshipEndedOn
  return out
}

/** What ClientEditDialogView draws, and what it calls back. */
export interface ClientEditDialogState {
  /** The record as edited so far. */
  d: Draft
  /** The group shown, and a way to show another. */
  group: Group
  setGroup: (group: Group) => void
  /** Change one value; `field` names the error it clears, when that isn't the key (the address lines share 'address'). */
  set: <K extends keyof Draft>(key: K, value: Draft[K], field?: string) => void
  /** The error to show under a field: the dialog's own check first, then main's refusal. */
  err: (field: string) => string | null
  /** The type has a Companies House record; the type is a person. */
  company: boolean
  person: boolean
  /** The status says the practice no longer acts for the client. */
  noLongerNow: boolean
  /** Today in London, the upper limit for dates already past. */
  today: string
  /** The people and partners to choose from, once known. */
  people: PersonRef[] | undefined
  partners: PersonRef[] | undefined
  saving: boolean
  removing: boolean
  /** A refusal that names no field. */
  problem: string | null
  submit: () => Promise<void>
  tryDelete: () => Promise<void>
  /** Stop deadlines… is offered: Ceased or Dissolved is chosen, no ceased date is recorded, and the person is a manager or partner. */
  offerStop: boolean
  /** Save the changes as submit does, then open Stop deadlines… on the client file's Deadlines tab. */
  stopDeadlines: () => Promise<void>
}

export function useClientEditDialog(client: Client, onClose: () => void, startAt: Group = 'details'): ClientEditDialogState {
  const [d, setD] = useState<Draft>(() => draftOf(client))
  const [group, setGroup] = useState<Group>(startAt)
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const confirm = useConfirm()
  const options = useApiQuery('clients.filterOptions', undefined)
  const save = useApiMutation('clients.update', { invalidates: CLIENT_QUERIES })
  const setStatus = useApiMutation('clients.setStatus', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.delete', { invalidates: CLIENT_QUERIES })
  const [checking, setChecking] = useState(false)
  const identity = useIdentityRecheck(client)
  const today = useMemo(() => todayInLondon(), [])
  const manager = roleAtLeast(useActor()?.role, 'manager')

  const set = <K extends keyof Draft>(key: K, value: Draft[K], field: string = key): void => {
    setD((x) => ({ ...x, [key]: value }))
    form.clear(field)
    setLocal((l) => {
      if (!(field in l)) return l
      const next = { ...l }
      delete next[field]
      return next
    })
  }
  const err = (field: string): string | null => local[field] ?? form.errors[field] ?? null

  const company = hasCompanyRecord(d.type)
  const person = isPerson(d.type)

  /** Save what changed; once saved (or with nothing to save) the dialog closes, and `then` runs. */
  const saveThen = async (then?: () => void): Promise<void> => {
    const problems: Record<string, string> = {}
    if (!d.name.trim()) problems.name = 'Enter the client’s name.'
    const code = codeProblem(d.code)
    if (code) problems.code = code
    const email = emailProblem(d.email)
    if (email) problems.email = email
    const phone = phoneProblem(d.phone)
    if (phone) problems.phone = phone
    setLocal(problems)
    const first = Object.keys(problems)[0]
    if (first) {
      setGroup(GROUP_OF[first] ?? 'details')
      return
    }
    const values = changes(client, d)
    if (Object.keys(values).length === 0) {
      onClose()
      then?.()
      return
    }
    const answer = await identity.recheck(values)
    if (answer.kind === 'ask') {
      const go = await confirm({
        title: 'Check this before saving',
        body: createElement(IdentityRecheckBody, { check: answer.check }),
        confirmLabel: 'Save anyway',
        cancelLabel: 'Go back'
      })
      if (!go) return
    } else if (answer.kind === 'failed') {
      const go = await confirm({
        title: 'The check couldn’t be made',
        body: `These changes couldn’t be checked against the practice’s other clients and HMRC’s record. ${answer.message}\n\nYou can still save them.`,
        confirmLabel: 'Save anyway',
        cancelLabel: 'Go back'
      })
      if (!go) return
    }
    save.mutate(
      { id: client.id, values },
      {
        onSuccess: (r) => {
          if (r.notes.length) toast.warning('Saved, with a note', { description: r.notes.join(' '), durationMs: 9000 })
          else toast.success('Changes saved')
          onClose()
          then?.()
        },
        onError: (e) => {
          const field = form.fail(e)
          if (field) setGroup(GROUP_OF[field] ?? 'details')
        }
      }
    )
  }

  const tryDelete = async (): Promise<void> => {
    setChecking(true)
    let check
    try {
      check = await call('clients.deleteCheck', { id: client.id })
    } catch (e) {
      toast.error('The client couldn’t be checked for deleting', { description: errorMessage(e) })
      return
    } finally {
      setChecking(false)
    }
    if (!check.canDelete) {
      const former = check.suggestFormer && check.blockers.length > 0
      const ok = await confirm({
        title: `${client.name} can’t be deleted`,
        body: `${check.reason ?? ''}${former ? '\n\nMark them as a former client instead: everything is kept, and everyday work (deadlines, reminders, risk) leaves them out.' : ''}`,
        confirmLabel: former ? 'Mark as former client' : 'OK',
        cancelLabel: former ? 'Keep as they are' : 'Close'
      })
      if (ok && former) {
        setStatus.mutate(
          { ids: [client.id], status: 'former_client' },
          { onSuccess: () => toast.success(`${client.name} is now a former client`), onError: (e) => toast.error('The status couldn’t be changed', { description: e.message }) }
        )
        onClose()
      }
      return
    }
    const ok = await confirm({
      title: `Delete ${client.name}?`,
      body: `Their contacts, services and registers are deleted with them, and the code ${client.code} won’t be given out again. This can’t be undone.${check.suggestFormer ? '\n\nIf the practice has stopped acting for them, mark them as a former client instead.' : ''}`,
      confirmLabel: 'Delete client',
      tone: 'danger'
    })
    if (!ok) return
    remove.mutate(
      { id: client.id },
      {
        onSuccess: () => {
          toast.success(`${client.name} deleted`)
          onClose()
          navigate('clients', {}, { replace: true })
        },
        onError: (e) => toast.error(`${client.name} wasn’t deleted`, { description: e.message })
      }
    )
  }

  return {
    d,
    group,
    setGroup,
    set,
    err,
    company,
    person,
    noLongerNow: isNoLongerStatus(d.status),
    today,
    people: options.data?.people,
    partners: options.data?.partners,
    saving: identity.checking || save.isPending,
    removing: checking || remove.isPending,
    problem: form.problem,
    submit: () => saveThen(),
    tryDelete,
    offerStop: manager && STOP_STATUSES.includes(d.status) && client.ceasedOn === null,
    stopDeadlines: () => saveThen(() => navigate('clientFile', { clientId: client.id, tab: 'deadlines', stop: 'facts' }, { replace: true }))
  }
}
