import { useCallback, useEffect, useState } from 'react'
import type { DeskStatus } from '../../api'
import { CheckPage, DuePage, FirmsPage, IssuePage, ReleasesPage, SetUpPage, SettingsPage, UnlockPage } from './pages'
import { Problem } from './ui'

type Page = 'issue' | 'firms' | 'due' | 'check' | 'releases' | 'settings'

const PAGES: ReadonlyArray<{ id: Page; label: string }> = [
  { id: 'issue', label: 'Issue a key' },
  { id: 'firms', label: 'Firms' },
  { id: 'due', label: 'Renewals due' },
  { id: 'check', label: 'Check a key' },
  { id: 'releases', label: 'Releases' },
  { id: 'settings', label: 'Settings' }
]

export function App(): JSX.Element {
  const [status, setStatus] = useState<DeskStatus | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [page, setPage] = useState<Page>('issue')
  const [firmFilter, setFirmFilter] = useState('')
  const [lockNote, setLockNote] = useState<string | null>(null)
  const [due, setDue] = useState(0)

  const refresh = useCallback(async () => {
    const r = await window.desk.status()
    if (r.ok) setStatus(r.data)
    else setProblem(r.error)
  }, [])

  useEffect(() => {
    void refresh()
    return window.desk.onLocked(() => {
      setLockNote('Locked after a spell of no use. Enter the passphrase to carry on.')
      void refresh()
    })
  }, [refresh])

  // The register's size and the renewals due, read again whenever the page changes.
  useEffect(() => {
    if (!status?.unlocked) return
    void window.desk.due(30).then((r) => r.ok && setDue(r.data.length))
  }, [status?.unlocked, page])
  useEffect(() => {
    void refresh()
  }, [page, refresh])

  useEffect(() => {
    const name = PAGES.find((p) => p.id === page)?.label
    document.title = status?.unlocked && name ? `${name} — AETERNA Licence Desk` : 'AETERNA Licence Desk'
  }, [page, status])

  if (problem) {
    return (
      <div className="center">
        <div className="card narrow">
          <h1>AETERNA Licence Desk</h1>
          <Problem text={problem} />
        </div>
      </div>
    )
  }
  if (!status) return <div className="center muted">Opening…</div>

  if (status.keys.length === 0) {
    return (
      <div className="center">
        <SetUpPage status={status} keyId={0} first onDone={setStatus} />
      </div>
    )
  }

  if (!status.unlocked) {
    return (
      <div className="center">
        <UnlockPage
          status={status}
          note={lockNote}
          onFolder={setStatus}
          onUnlocked={(s) => {
            setLockNote(null)
            setStatus(s)
          }}
        />
      </div>
    )
  }

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <strong>Licence Desk</strong>
          <span className="small muted">AETERNA CRM</span>
        </div>
        <nav className="nav" aria-label="The Desk">
          {PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-current={page === p.id ? 'page' : undefined}
              onClick={() => {
                setFirmFilter('')
                setPage(p.id)
              }}
              data-testid={`nav-${p.id}`}
            >
              <span>{p.label}</span>
              {p.id === 'due' && due > 0 && (
                <span className="count" aria-label={`${due} due`}>
                  {due}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          {status.registerProblem && <Problem text={status.registerProblem} />}
          <span className="small muted">
            {status.registerLines} line{status.registerLines === 1 ? '' : 's'} in the register
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => void window.desk.lock().then((r) => r.ok && setStatus(r.data))}
            data-testid="lock"
          >
            Lock
          </button>
        </div>
      </aside>
      <main className="main" id="main">
        {page === 'issue' && <IssuePage onIssued={() => void refresh()} />}
        {page === 'firms' && <FirmsPage key={firmFilter} initialFilter={firmFilter} onChanged={() => void refresh()} />}
        {page === 'due' && (
          <DuePage
            onOpenFirm={(f) => {
              setFirmFilter(f)
              setPage('firms')
            }}
          />
        )}
        {page === 'check' && <CheckPage />}
        {page === 'releases' && <ReleasesPage />}
        {page === 'settings' && <SettingsPage status={status} onStatus={setStatus} />}
      </main>
    </div>
  )
}
