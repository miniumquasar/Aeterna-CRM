/**
 * Finding a company at Companies House from inside a form: state and actions
 * for CompanyLookupView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channel:
 *  - `companiesHouse.search`: the companies whose name is like the one typed,
 *    asked for only when the button is pressed, and again when it is pressed
 *    after the name has changed. It leaves this PC, so nothing is searched
 *    for by itself.
 *
 *   <CompanyLookup name={name} onChoose={(company) => …} />
 */
import { useState } from 'react'
import type { CompanySearchResult } from '@shared/contracts/integrations'
import type { ClientType } from '@shared/domain/clients'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

/** The most companies listed: the register's first answers are its nearest. */
const MOST_SHOWN = 6

/** A company as a form takes it. */
export interface ChosenCompany {
  name: string
  companyNumber: string
  type: ClientType
}

export interface CompanyLookupProps {
  /** The name typed in the form. */
  name: string
  onChoose: (company: ChosenCompany) => void
}

export interface CompanyLookupState {
  /** Whether there is a name to look for. */
  canSearch: boolean
  search: () => void
  searching: boolean
  /** What was searched for; null before the first search and once the results are put away. */
  asked: string | null
  companies: CompanySearchResult[]
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  choose: (company: CompanySearchResult) => void
  close: () => void
}

/** What the register's own word for a company's type makes it as a client. */
const typeOf = (registered: string | null): ClientType => (registered === 'llp' ? 'llp' : registered?.includes('charit') ? 'charity' : 'company')

export function useCompanyLookup({ name, onChoose }: CompanyLookupProps): CompanyLookupState {
  const [asked, setAsked] = useState<string | null>(null)
  const found = useApiQuery('companiesHouse.search', { query: asked ?? '' }, { enabled: asked !== null, staleTime: 5 * 60_000, retry: false })
  const typed = name.trim()
  return {
    canSearch: typed.length > 1,
    search: () => setAsked(typed),
    searching: found.isFetching,
    asked,
    companies: (asked === null ? undefined : found.data)?.slice(0, MOST_SHOWN) ?? [],
    problem: asked !== null && found.isError ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    choose: (company) => {
      setAsked(null)
      onChoose({ name: company.title, companyNumber: company.companyNumber, type: typeOf(company.type) })
    },
    close: () => setAsked(null)
  }
}
