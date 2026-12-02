/**
 * The client file's Companies House tab: state and actions for
 * ClientCompaniesHouseTabView.tsx, which draws what these return (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the integrations domain.
 *
 * useClientCompaniesHouseTab(clientId) holds:
 *  - `clients.get`: the client, for their name;
 *  - `companiesHouse.forClient`: what the app holds about the client's
 *    company (its number, or why the number needs a look; the company as the
 *    daily check and the stream last saw it; the changes noticed in the last
 *    year; whether the practice's API key is saved and whether the person may
 *    change Settings → Companies House), read again whenever
 *    `companiesHouse.changed` fires;
 *  - with no company number, Open the overview.
 *
 * useCompaniesHouseCompany(company) holds, once the record has a number:
 *  - `companiesHouse.company`: the company as the register has it now (the
 *    profile, officers, people with significant control and filing history),
 *    read only while the API key is saved, kept five minutes and not tried
 *    again on a refusal, with Refresh;
 *  - the officers' Show resigned, the counts the cards' lines give, the year
 *    end in words (`formatYearEnd()` from `@shared/domain/clients`), the red
 *    flags (the register's, or as last seen), the last check's problem, the
 *    register's page, Open Settings, and whether Update the client from
 *    Companies House is open.
 *
 * Nothing here writes: Update the client from Companies House runs its own
 * preview and apply in UpdateFromCompaniesHouseDialog, which invalidates
 * through COMPANIES_HOUSE_QUERIES.
 *
 *   const t = useClientCompaniesHouseTab(clientId)
 *   if (t.state === 'company') <ClientCompaniesHouseTabView {...useCompaniesHouseCompany(t)} />
 */
import { useState } from 'react'
import type { ChChange, ChCompanyState, ClientCompaniesHouse, CompanyDetail, CompanyFiling, CompanyOfficer, CompanyPsc, CompanySection } from '@shared/contracts/integrations'
import { formatYearEnd } from '@shared/domain/clients'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** A company's page on the public register, before its number. */
const REGISTER = 'https://find-and-update.company-information.service.gov.uk/company/'

/** The client record holds no company number, or one Companies House wouldn't recognise. */
export interface ClientCompaniesHouseNoNumber {
  state: 'noNumber'
  clientName: string
  /** Why the record's company number can't be looked up; null when there is none. */
  problem: string | null
  /** Opens the client's overview, where the number is added. */
  openOverview: () => void
}

/** The client record holds a company number: what useCompaniesHouseCompany() takes. */
export interface ClientCompaniesHouseCompany {
  state: 'company'
  clientId: number
  clientName: string
  companyNumber: string
  /** What the app holds about the company. */
  local: ClientCompaniesHouse
}

export type ClientCompaniesHouseTabState =
  | { state: 'loading' }
  | { state: 'error'; /** What couldn't be read: "The client" or "Companies House". */ what: string; error: ApiCallError; retry: () => void; retrying: boolean }
  | ClientCompaniesHouseNoNumber
  | ClientCompaniesHouseCompany

export function useClientCompaniesHouseTab(clientId: number): ClientCompaniesHouseTabState {
  const client = useApiQuery('clients.get', { id: clientId })
  const local = useApiQuery('companiesHouse.forClient', { clientId })
  useApiEvent('companiesHouse.changed', () => void local.refetch())
  if (client.isError) return { state: 'error', what: 'The client', error: client.error, retry: () => void client.refetch(), retrying: client.isFetching }
  if (local.isError) return { state: 'error', what: 'Companies House', error: local.error, retry: () => void local.refetch(), retrying: local.isFetching }
  if (!client.data || !local.data) return { state: 'loading' }
  const l = local.data
  if (!l.companyNumber) {
    return { state: 'noNumber', clientName: client.data.name, problem: l.companyNumberProblem, openOverview: () => navigate('clientFile', { clientId, tab: 'overview' }, { replace: true }) }
  }
  return { state: 'company', clientId, clientName: client.data.name, companyNumber: l.companyNumber, local: l }
}

/** The officers on the register, current first, with Show resigned. */
export interface CompanyOfficers {
  section: CompanySection<CompanyOfficer>
  /** How many are current, and how many resigned. */
  current: number
  resigned: number
  /** The rows shown: the current officers, or every one while Show resigned is on. */
  rows: CompanyOfficer[]
  showResigned: boolean
  toggleResigned: () => void
}

/** The people with significant control on the register. */
export interface CompanyPscs {
  section: CompanySection<CompanyPsc>
  /** How many have control now, and how many have ceased. */
  current: number
  ceased: number
}

/** The last check's problem, such as "Not found at Companies House". */
export interface CompanyCheckProblem {
  problem: string
  /** The company number was not on the register at the last check. */
  notFound: boolean
  checkedAt: string
}

/** What ClientCompaniesHouseTabView draws for a client with a company number. */
export interface ClientCompaniesHouseTabReady {
  clientId: number
  clientName: string
  companyNumber: string
  /** The card's title: the register's name, the name as last seen, or the client's. */
  title: string
  /** The company's page on the public register. */
  registerUrl: string
  /** The practice's API key is saved, so the register can be read. */
  apiKey: boolean
  /** The person may change Settings → Companies House (managers and partners). */
  canChangeSettings: boolean
  openSettings: () => void
  /** The company as the daily check and the stream last saw it; null before the first check. */
  seen: ChCompanyState | null
  /** The last check's problem; null when there was none. */
  checkProblem: CompanyCheckProblem | null
  /** The company as the register has it now; null until it is read (or without the key). */
  detail: CompanyDetail | null
  /** The year end Companies House holds, in words ("31 March"); null when none is given. */
  yearEnd: string | null
  /** The red flags: the register's, or as last seen. */
  flags: string[]
  /** Reading the register for the first time. */
  reading: boolean
  /** Why the register couldn't be read; null when it could. */
  readProblem: ApiCallError | null
  /** Reads the register again (Refresh, and Try again). */
  refresh: () => void
  /** Reading again while what was read is shown (Refresh's spinner). */
  refreshing: boolean
  /** Any read of the register under way (Try again's spinner). */
  retrying: boolean
  /** The officers, people with significant control and filing history, once the register is read. */
  officers: CompanyOfficers | null
  pscs: CompanyPscs | null
  filings: CompanySection<CompanyFiling> | null
  /** What the daily check and the stream noticed in the last year, newest first. */
  changes: ChChange[]
  /** Whether Update the client from Companies House is open. */
  updating: boolean
  openUpdate: () => void
  closeUpdate: () => void
}

export function useCompaniesHouseCompany({ clientId, clientName, companyNumber, local: l }: Omit<ClientCompaniesHouseCompany, 'state'>): ClientCompaniesHouseTabReady {
  const live = useApiQuery('companiesHouse.company', { companyNumber }, { enabled: l.apiKey, staleTime: 5 * 60_000, retry: false })
  const [updating, setUpdating] = useState(false)
  const [showResigned, setShowResigned] = useState(false)
  const detail = live.data ?? null
  const p = detail?.profile ?? null
  const s = l.state

  const officers = detail?.officers
  const active = officers ? officers.items.filter((o) => o.active) : []
  const pscs = detail?.pscs

  return {
    clientId,
    clientName,
    companyNumber,
    title: p?.name ?? s?.companyName ?? clientName,
    registerUrl: `${REGISTER}${companyNumber}`,
    apiKey: l.apiKey,
    canChangeSettings: l.canChangeSettings,
    openSettings: () => navigate('settings', { section: 'companiesHouse' }),
    seen: s,
    checkProblem: s?.problem ? { problem: s.problem, notFound: s.problem.startsWith('Not found'), checkedAt: s.checkedAt } : null,
    detail,
    yearEnd: p?.accounts.referenceDate ? formatYearEnd(p.accounts.referenceDate, true) : null,
    flags: p?.redFlags ?? s?.redFlags ?? [],
    reading: l.apiKey && live.isPending,
    readProblem: live.isError ? live.error : null,
    refresh: () => void live.refetch(),
    refreshing: live.isFetching && !live.isPending,
    retrying: live.isFetching,
    officers: officers
      ? {
          section: officers,
          current: active.length,
          resigned: officers.items.length - active.length,
          rows: showResigned ? officers.items : active,
          showResigned,
          toggleResigned: () => setShowResigned((v) => !v)
        }
      : null,
    pscs: pscs ? { section: pscs, current: pscs.items.filter((x) => x.active).length, ceased: pscs.items.filter((x) => !x.active).length } : null,
    filings: detail?.filings ?? null,
    changes: l.changes,
    updating,
    openUpdate: () => setUpdating(true),
    closeUpdate: () => setUpdating(false)
  }
}
