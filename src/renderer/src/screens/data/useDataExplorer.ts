/**
 * The Data explorer: state and actions for DataExplorerView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the import
 * domain.
 *
 * The channels:
 *  - `data.catalogue`: every register the person may browse, by domain, with
 *    how many are described; a problem with Try again when it can't be read;
 *  - `data.rows`: one page of the open register (for one client when the
 *    route names one, the words searched and the column sorted), the last
 *    page kept while the next comes; a problem with Try again when it can't
 *    be read.
 *
 * Also here: the register open (read once from the route's `table`, else
 * the first listed), the client (the route's `clientId`, until cleared), the
 * search as typed and the words sent a moment later, the sort and the page
 * (each change going back to the first page, a new register starting
 * afresh), a client's row opened in their client file through navigate(),
 * and Copy this page (pageAsTsv(), through copyTable(), which on a Mac also
 * copies pageAsCells() as an HTML table, P9.74s). Nothing is changed here:
 * the explorer only reads.
 *
 *   const s = useDataExplorer(params)
 *   <DataExplorerView {...s} />
 */
import { useEffect, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { REGISTER_PAGE_SIZE, type RegisterCatalogue, type RegisterColumn, type RegisterPage, type RegisterValue } from '@shared/contracts/import'
import type { SortState } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { copyTable } from '@renderer/lib/copy-table'

/** A page's cells as text, with the column labels as the first row; money in pounds, tabs and line breaks as spaces. */
export function pageAsCells(page: RegisterPage): string[][] {
  const cell = (v: RegisterValue, c: RegisterColumn): string => (v === null ? '' : c.treatment === 'money' && typeof v === 'number' ? (v / 100).toFixed(2) : String(v).replace(/[\t\r\n]+/g, ' '))
  return [page.columns.map((c) => c.label), ...page.rows.map((r) => r.map((v, j) => cell(v, page.columns[j])))]
}

/** Tab-separated copy of a page, with the column labels as the first line; money in pounds. */
export function pageAsTsv(page: RegisterPage): string {
  return pageAsCells(page)
    .map((line) => line.join('\t'))
    .join('\n')
}

/** A read that failed, with its error and a way to ask again. */
export interface DataExplorerProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** One row of the open page, keyed by its place in the whole register. */
export interface ExplorerRow {
  i: number
  cells: RegisterValue[]
}

/** The open register's page as last read, with what the table and the count above it show. */
export interface ExplorerRegister {
  page: RegisterPage
  rows: ExplorerRow[]
  /** The first and last row shown, counted from 1; both 0 when the register has none. */
  from: number
  to: number
}

export interface DataExplorerState {
  /** The registers by domain, as last read; undefined until they come. */
  catalogue: RegisterCatalogue | undefined
  /** The list of registers couldn't be read. */
  catalogueProblem: DataExplorerProblem | null
  /** The register open: the route's, the one chosen, or the first listed. */
  table: string | null
  /** Opens another register, on its first page, unsorted and with no search. */
  choose: (table: string) => void
  /** The open register's page as last read; undefined until it comes. */
  register: ExplorerRegister | undefined
  /** The open register couldn't be read. */
  registerProblem: DataExplorerProblem | null
  /** A page is being read (the last one stays shown meanwhile). */
  fetching: boolean
  /** The search as typed. */
  search: string
  /** Changes the search and goes back to the first page. */
  setSearch: (v: string) => void
  sort: SortState | null
  /** Changes the sort and goes back to the first page. */
  setSort: (s: SortState | null) => void
  /** Where the page starts in the whole register. */
  offset: number
  setOffset: (o: number) => void
  /** The client the rows are narrowed to, or null for every client's. */
  clientId: number | null
  /** Shows every client's rows, from the first page. */
  clearClient: () => void
  /** Opens a client's file from their id in the register's client column. */
  openClient: (id: number) => void
  /** Copy this page: the page as tab-separated text, for a spreadsheet. */
  copyPage: () => void
}

export function useDataExplorer(params: RouteParams): DataExplorerState {
  const catalogue = useApiQuery('data.catalogue', undefined)
  const wanted = typeof params.table === 'string' ? params.table : null
  const paramClient = typeof params.clientId === 'number' ? params.clientId : null
  const [chosen, setChosen] = useState<string | null>(wanted)
  const [clientId, setClientId] = useState<number | null>(paramClient)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortState | null>(null)
  const [offset, setOffset] = useState(0)

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(search.trim()), 250)
    return () => window.clearTimeout(t)
  }, [search])

  const first = catalogue.data?.domains[0]?.tables[0]?.table ?? null
  const table = chosen ?? first
  const page = useApiQuery('data.rows', { table: table ?? '', clientId, search: query || null, sort: sort ? { column: sort.columnId, direction: sort.direction } : null, offset, limit: REGISTER_PAGE_SIZE }, { enabled: table !== null, placeholderData: keepPreviousData })

  const choose = (next: string): void => {
    setChosen(next)
    setSort(null)
    setOffset(0)
    setSearch('')
    setQuery('')
  }

  const p = page.data
  const register: ExplorerRegister | undefined = p && { page: p, rows: p.rows.map((cells, i) => ({ i: offset + i, cells })), from: p.total === 0 ? 0 : p.offset + 1, to: p.offset + p.rows.length }

  return {
    catalogue: catalogue.data,
    catalogueProblem: catalogue.isError ? { error: catalogue.error, retry: () => void catalogue.refetch(), retrying: catalogue.isFetching } : null,
    table,
    choose,
    register,
    registerProblem: page.isError ? { error: page.error, retry: () => void page.refetch(), retrying: page.isFetching } : null,
    fetching: page.isFetching,
    search,
    setSearch: (v) => {
      setSearch(v)
      setOffset(0)
    },
    sort,
    setSort: (s) => {
      setSort(s)
      setOffset(0)
    },
    offset,
    setOffset,
    clientId,
    clearClient: () => {
      setClientId(null)
      setOffset(0)
    },
    openClient: (id) => navigate('clientFile', { clientId: id }),
    copyPage: () => {
      if (p) void copyTable(pageAsTsv(p), pageAsCells(p), `This page (${plural(p.rows.length, 'row')} with headings, for a spreadsheet)`)
    }
  }
}
