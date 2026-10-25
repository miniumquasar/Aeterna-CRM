import { useCallback, useEffect, useState } from 'react'
import type { RegisterCatalogue, RegisterPage } from '@shared/types'
import { useUiStore } from '@renderer/stores/ui'
import { call, Notice, Section, smallButton, inputClass } from './references/ui'
import { pageAsTsv, RegisterTable } from './data/RegisterTable'
import { useClientFileTarget, useDataTarget } from './data/target'

const PAGE_SIZE = 100

/** Every register in the database, organised by what it is for. Read-only. */
export function DataExplorer(): JSX.Element {
  const navigateTo = useUiStore((s) => s.navigateTo)
  const target = useDataTarget()
  const openClientFile = useClientFileTarget((s) => s.setClientRef)
  const [catalogue, setCatalogue] = useState<RegisterCatalogue | null>(null)
  const [table, setTable] = useState<string | null>(target.table)
  const [clientRef, setClientRef] = useState<string | null>(target.clientRef)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ column: string; direction: 'asc' | 'desc' } | undefined>()
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<RegisterPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const loadCatalogue = (): void => {
    setError(null)
    window.api.data
      .getCatalogue()
      .then((c) => {
        setCatalogue(c)
        setTable((t) => t ?? c.domains[0]?.tables[0]?.table ?? null)
      })
      .catch(() => setError('The list of registers couldn’t be read. Open Data again, or restart the app if it keeps happening.'))
  }
  useEffect(loadCatalogue, [])

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(search), 250)
    return () => window.clearTimeout(t)
  }, [search])

  const load = useCallback(async () => {
    if (!table) return
    setError(null)
    const next = await call(window.api.data.getRows({ table, clientRef: clientRef ?? undefined, search: query, sort, offset, limit: PAGE_SIZE }), setError)
    setPage(next)
  }, [table, clientRef, query, sort, offset])

  useEffect(() => {
    void load()
  }, [load])

  const choose = (next: string): void => {
    setTable(next)
    setSort(undefined)
    setOffset(0)
    setSearch('')
    setQuery('')
  }

  const toggleSort = (column: string): void => {
    setOffset(0)
    setSort((s) => (s?.column === column ? { column, direction: s.direction === 'asc' ? 'desc' : 'asc' } : { column, direction: 'asc' }))
  }

  const openClient = (ref: string): void => {
    openClientFile(ref)
    navigateTo('client-file')
  }

  const copy = async (): Promise<void> => {
    if (!page) return
    await navigator.clipboard.writeText(pageAsTsv(page))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="mx-auto max-w-[96rem] space-y-6">
      <header>
        <p className="mt-1 max-w-prose text-sm text-white/50">
          Every register in the database, organised by what it is for. Read-only: change things on the screens that own them.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[17rem_1fr]">
        <nav aria-label="Registers" className="space-y-5">
          {catalogue?.domains.map((d) => (
            <div key={d.key}>
              <h2 className="mb-1.5 text-xs text-white/60" title={d.description}>
                {d.label}
              </h2>
              <ul className="space-y-0.5">
                {d.tables.map((t) => (
                  <li key={t.table}>
                    <button
                      type="button"
                      onClick={() => choose(t.table)}
                      aria-current={t.table === table ? 'page' : undefined}
                      className={`flex w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm ${
                        t.table === table ? 'bg-aether/15 text-white' : 'text-white/70 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="truncate">{t.label}</span>
                      <span className={`text-xs tabular-nums ${t.rows ? 'text-white/60' : 'text-white/55'}`}>{t.rows.toLocaleString('en-GB')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="min-w-0">
          {page ? (
            <Section
              title={page.label}
              description={`${page.description} One row per ${page.grain}.`}
              actions={
                <button type="button" className={smallButton} onClick={() => void copy()} disabled={page.rows.length === 0}>
                  {copied ? 'Copied' : 'Copy this page'}
                </button>
              }
            >
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <input
                  className={`${inputClass} max-w-sm`}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setOffset(0)
                  }}
                  placeholder="Search this register"
                  aria-label="Search this register"
                />
                {clientRef && (
                  <span className="flex items-center gap-2 rounded-full border border-white/15 px-3 py-1 text-xs text-white/70">
                    Client <span className="font-mono">{clientRef}</span>
                    <button type="button" className="text-white/50 hover:text-white" onClick={() => setClientRef(null)} aria-label="Show every client">
                      ×
                    </button>
                  </span>
                )}
                <span className="ml-auto text-xs tabular-nums text-white/60">
                  {page.total === 0 ? 'No rows' : `Rows ${(page.offset + 1).toLocaleString('en-GB')}–${(page.offset + page.rows.length).toLocaleString('en-GB')} of ${page.total.toLocaleString('en-GB')}`}
                </span>
              </div>
              <RegisterTable page={page} sort={sort} onSort={toggleSort} onOpenClient={openClient} />
              {page.total > PAGE_SIZE && (
                <div className="mt-3 flex gap-2">
                  <button type="button" className={smallButton} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                    Previous
                  </button>
                  <button type="button" className={smallButton} disabled={offset + PAGE_SIZE >= page.total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                    Next
                  </button>
                </div>
              )}
            </Section>
          ) : (
            !error && <p role="status" className="text-sm text-white/60">Reading the register…</p>
          )}
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </div>
    </div>
  )
}
