import { useEffect, useState, type FormEvent } from 'react'
import type { CheckResult, DeskStatus, FirmKeyRow, FirmRow, IssuedKey, TrustFile } from '../../api'
import { Done, Field, KeyResult, longDate, Problem, TermField, todayIso, useRequest } from './ui'

const MIN_PASSPHRASE = 12

// ── Setting up a signing key ─────────────────────────────────────────────────

export function SetUpPage({ status, keyId, onDone, first }: { status: DeskStatus; keyId: number; onDone: (s: DeskStatus) => void; first: boolean }): JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [repeat, setRepeat] = useState('')
  const { busy, problem, run } = useRequest()
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const s = await run(window.desk.setUp({ passphrase, repeat, keyId }))
    if (s) onDone(s)
  }
  return (
    <form className="card narrow" onSubmit={(e) => void submit(e)} data-testid="set-up">
      <div className="page-head">
        <h1>{first ? 'Set up your signing key' : `Add signing key ${keyId}`}</h1>
        <p className="muted">
          {first
            ? 'Every licence key is signed with it. AETERNA CRM accepts a key only if this signing key made it.'
            : 'A second signing key, for rotating the first or for keys issued elsewhere (the website, later). The app accepts it once its public key is in a release.'}
        </p>
      </div>
      <dl className="facts">
        <dt>Folder</dt>
        <dd className="mono small">{status.home}</dd>
        <dt>Key</dt>
        <dd>signing key {keyId}, sealed with the passphrase below</dd>
      </dl>
      <Field label="Passphrase" hint={`At least ${MIN_PASSPHRASE} characters. A short sentence you won’t forget is good.`}>
        <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password" autoFocus data-testid="set-up-passphrase" />
      </Field>
      <Field label="The passphrase again">
        <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" data-testid="set-up-repeat" />
      </Field>
      <p className="notice small">
        Afterwards, back up the whole folder to two offline places (two USB drives in different buildings), and keep the passphrase apart from them. Without both you can’t issue keys
        the app accepts; anyone with both can.
      </p>
      <Problem text={problem} />
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || passphrase.length < MIN_PASSPHRASE || passphrase !== repeat} data-testid="set-up-create">
          Create the signing key
        </button>
      </div>
    </form>
  )
}

// ── Unlocking ────────────────────────────────────────────────────────────────

export function UnlockPage({ status, onUnlocked, onFolder, note }: { status: DeskStatus; onUnlocked: (s: DeskStatus) => void; onFolder: (s: DeskStatus) => void; note: string | null }): JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const { busy, problem, run } = useRequest()
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const s = await run(window.desk.unlock(passphrase))
    setPassphrase('')
    if (s) onUnlocked(s)
  }
  return (
    <form className="card narrow" onSubmit={(e) => void submit(e)} data-testid="unlock">
      <div className="page-head">
        <h1>AETERNA Licence Desk</h1>
        <p className="muted">Enter the signing key’s passphrase to issue and look up licence keys.</p>
      </div>
      {note && <p className="notice">{note}</p>}
      <Field label="Passphrase">
        <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" autoFocus data-testid="unlock-passphrase" />
      </Field>
      <Problem text={problem} />
      {status.registerProblem && <Problem text={`The register: ${status.registerProblem}. Restore it from your backup before issuing keys.`} />}
      <div className="row between">
        <button type="submit" className="btn primary" disabled={busy || !passphrase} data-testid="unlock-go">
          Unlock
        </button>
        <span className="small muted">
          Folder: <span className="mono">{status.home}</span>{' '}
          <button type="button" className="btn quiet" onClick={() => void window.desk.chooseFolder().then((r) => r.ok && onFolder(r.data))}>
            Use another folder…
          </button>
        </span>
      </div>
    </form>
  )
}

// ── Issuing ──────────────────────────────────────────────────────────────────

export function IssuePage({ onIssued }: { onIssued?: () => void }): JSX.Element {
  const [firm, setFirm] = useState('')
  const [term, setTerm] = useState('12m')
  const [startsOn, setStartsOn] = useState(todayIso())
  const [machine, setMachine] = useState('')
  const [reference, setReference] = useState('')
  const [newAccount, setNewAccount] = useState(false)
  const [issued, setIssued] = useState<IssuedKey | null>(null)
  const { busy, problem, run } = useRequest()
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setIssued(null)
    const r = await run(window.desk.issue({ firm, term, startsOn: startsOn || null, machine: machine || null, reference: reference || null, newAccount }))
    if (r) {
      setIssued(r)
      onIssued?.()
      setFirm('')
      setMachine('')
      setReference('')
      setNewAccount(false)
    }
  }
  return (
    <div className="page">
      <div className="page-head">
        <h1>Issue a key</h1>
        <p className="muted">A new firm’s first licence. For a firm that already has one, renew it from Firms: the new year then starts the day after the current one ends.</p>
      </div>
      <form className="card" onSubmit={(e) => void submit(e)} data-testid="issue">
        <Field label="The firm’s name" hint="Exactly as it should show in the app: the title bar, reports and exports carry it.">
          <input value={firm} onChange={(e) => setFirm(e.target.value)} autoFocus data-testid="issue-firm" />
        </Field>
        <div className="grid2">
          <TermField value={term} onChange={setTerm} />
          <Field label="First day covered" hint="Usually today.">
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Field>
          <Field label="Invoice reference (optional)" hint="Kept in the register beside the key.">
            <input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
          <Field label="Machine code (optional)" hint="Only to lock the key to one computer. Leave empty: one key covers every PC in the firm.">
            <input className="mono" value={machine} onChange={(e) => setMachine(e.target.value)} placeholder="ABCDE-FGHJK-MNPQ" />
          </Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={newAccount} onChange={(e) => setNewAccount(e.target.checked)} />
          <span>A different firm with the same name as one already in the register</span>
        </label>
        <Problem text={problem} />
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy || firm.trim().length < 2} data-testid="issue-go">
            {busy ? 'Signing…' : 'Issue the key'}
          </button>
        </div>
      </form>
      {issued && <KeyResult issued={issued} heading={`Licence ${issued.label} for ${issued.firm}`} />}
    </div>
  )
}

// ── Firms ────────────────────────────────────────────────────────────────────

const STANDING = { current: 'Covered', ended: 'Ended', withdrawn: 'Withdrawn' } as const

function standingText(f: FirmRow): string {
  if (f.standing === 'withdrawn' || !f.coveredUntil) return 'Every key withdrawn'
  return f.standing === 'current' ? `Covered to ${longDate(f.coveredUntil)}` : `Ended ${longDate(f.coveredUntil)}`
}

type Action = { kind: 'renew' } | { kind: 'replace' } | { kind: 'clock' } | { kind: 'withdraw'; key: FirmKeyRow } | null

function FirmCard({ firm, onChanged, open, onToggle }: { firm: FirmRow; onChanged: () => void; open: boolean; onToggle: () => void }): JSX.Element {
  const [action, setAction] = useState<Action>(null)
  const [term, setTerm] = useState('12m')
  const [startsOn, setStartsOn] = useState('')
  const [reference, setReference] = useState('')
  const [newName, setNewName] = useState(firm.firm)
  const [machine, setMachine] = useState('')
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<{ issued: IssuedKey; heading: string; note?: string | null } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { busy, problem, setProblem, run } = useRequest()
  const current = firm.current

  const start = (a: Action): void => {
    setAction(a)
    setResult(null)
    setDone(null)
    setProblem(null)
    setReason('')
  }

  const renew = async (): Promise<void> => {
    if (!current) return
    const r = await run(window.desk.renew({ serial: current.serial, keyId: current.keyId, term, startsOn: startsOn || null, reference: reference || null }))
    if (r) {
      setResult({ issued: r, heading: `Renewal ${r.label} for ${r.firm}`, note: r.endedOn ? `The licence had ended on ${longDate(r.endedOn)}; this one starts the day after.` : null })
      setAction(null)
      onChanged()
    }
  }
  const replace = async (): Promise<void> => {
    if (!current) return
    const r = await run(window.desk.replace({ serial: current.serial, keyId: current.keyId, firm: newName, reference: reference || null }))
    if (r) {
      setResult({ issued: r, heading: `Replacement ${r.label} for ${r.firm}`, note: `It replaces ${r.replaced}, which is withdrawn in the next release.` })
      setAction(null)
      onChanged()
    }
  }
  const clock = async (): Promise<void> => {
    const r = await run(window.desk.clockReset({ machine, serial: current?.serial ?? null, keyId: current?.keyId ?? null, reference: reference || null }))
    if (r) {
      setResult({ issued: r, heading: `Clock reset ${r.label}`, note: 'It works on that one computer only, today.' })
      setAction(null)
      onChanged()
    }
  }
  const show = async (k: FirmKeyRow): Promise<void> => {
    const r = await run(window.desk.show({ serial: k.serial, keyId: k.keyId }))
    if (r) setResult({ issued: r, heading: `${r.type === 'term' ? 'Licence' : 'Clock reset'} ${r.label}`, note: r.withdrawn ? `Withdrawn: ${r.withdrawn}` : null })
  }
  const withdraw = async (k: FirmKeyRow): Promise<void> => {
    const r = await run(window.desk.withdraw({ serial: k.serial, keyId: k.keyId, reason }))
    if (r) {
      setDone(`${r.label} is withdrawn. It stops working on the firm’s computers once they install a release built after you save the trust file again (Releases).`)
      setAction(null)
      onChanged()
    }
  }

  return (
    <div className="firm" data-testid={`firm-${firm.account}`}>
      <button type="button" className="head" aria-expanded={open} onClick={onToggle}>
        <span>
          <strong>{firm.firm}</strong>
          <span className="small muted"> · {firm.keys.length} key{firm.keys.length === 1 ? '' : 's'}</span>
        </span>
        <span className="small muted">{standingText(firm)}</span>
        <span className={`badge ${firm.standing}`}>{STANDING[firm.standing]}</span>
      </button>
      {open && (
        <div className="body">
          <table>
            <caption className="sr-only">Keys issued to {firm.firm}</caption>
            <thead>
              <tr>
                <th>Key</th>
                <th>Covers</th>
                <th>Issued</th>
                <th>Notes</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {firm.keys.map((k) => (
                <tr key={`${k.keyId}:${k.serial}`}>
                  <td className="mono">{k.label}</td>
                  <td>{k.type === 'term' ? `${longDate(k.startsOn)} – ${longDate(k.validUntil)}` : 'Clock reset'}</td>
                  <td>{longDate(k.issuedOn)}</td>
                  <td className="small">
                    {[k.firm !== firm.firm ? `as ${k.firm}` : null, k.machineCode ? `this PC only: ${k.machineCode}` : null, k.reference, k.withdrawn ? `withdrawn: ${k.withdrawn}` : null]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      <button type="button" className="btn quiet" onClick={() => void show(k)} aria-label={`Show key ${k.label}`}>
                        Show
                      </button>
                      {!k.withdrawn && (
                        <button type="button" className="btn quiet" onClick={() => start({ kind: 'withdraw', key: k })} aria-label={`Withdraw key ${k.label}`}>
                          Withdraw
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {current && (
            <div className="row">
              <button type="button" className="btn" onClick={() => start({ kind: 'renew' })} data-testid="firm-renew">
                Renew
              </button>
              <button type="button" className="btn" onClick={() => start({ kind: 'replace' })}>
                Replace after a change of name
              </button>
              <button type="button" className="btn" onClick={() => start({ kind: 'clock' })}>
                Clock reset…
              </button>
            </div>
          )}

          {action?.kind === 'renew' && current && (
            <div className="card">
              <h3>Renew {firm.firm}</h3>
              <p className="small muted">
                {firm.coveredUntil ? `The new term starts on ${longDate(nextDay(firm.coveredUntil))}, the day after the current licence ends, unless you choose another day.` : ''}
              </p>
              <div className="grid2">
                <TermField value={term} onChange={setTerm} />
                <Field label="First day covered (optional)" hint="Leave empty for the renewal rule.">
                  <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
                </Field>
                <Field label="Invoice reference (optional)">
                  <input value={reference} onChange={(e) => setReference(e.target.value)} />
                </Field>
              </div>
              <div className="row">
                <button type="button" className="btn primary" disabled={busy} onClick={() => void renew()} data-testid="firm-renew-go">
                  Issue the renewal
                </button>
                <button type="button" className="btn quiet" onClick={() => setAction(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {action?.kind === 'replace' && current && (
            <div className="card">
              <h3>Replace {current.label} after a change of name</h3>
              <p className="small muted">Same dates, no extra time. The old key is withdrawn at the next release.</p>
              <Field label="The firm’s new name">
                <input value={newName} onChange={(e) => setNewName(e.target.value)} />
              </Field>
              <Field label="Reference (optional)">
                <input value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
              <div className="row">
                <button type="button" className="btn primary" disabled={busy || newName.trim() === firm.firm} onClick={() => void replace()}>
                  Issue the replacement
                </button>
                <button type="button" className="btn quiet" onClick={() => setAction(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {action?.kind === 'clock' && (
            <div className="card">
              <h3>Clock reset</h3>
              <p className="small muted">For one computer whose clock ran far ahead and has been put right. The machine code is on the firm’s Licence screen.</p>
              <Field label="Machine code">
                <input className="mono" value={machine} onChange={(e) => setMachine(e.target.value)} placeholder="ABCDE-FGHJK-MNPQ" />
              </Field>
              <div className="row">
                <button type="button" className="btn primary" disabled={busy || !machine.trim()} onClick={() => void clock()}>
                  Issue the clock reset
                </button>
                <button type="button" className="btn quiet" onClick={() => setAction(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {action?.kind === 'withdraw' && (
            <div className="card">
              <h3>Withdraw {action.key.label}?</h3>
              <p className="small muted">For a refund, a leaked key, or one issued in error. It can’t be undone: a withdrawn key stays withdrawn.</p>
              <Field label="Reason" hint="Goes in the register and in the trust file.">
                <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
              </Field>
              <div className="row">
                <button type="button" className="btn danger" disabled={busy || !reason.trim()} onClick={() => void withdraw(action.key)}>
                  Withdraw {action.key.label}
                </button>
                <button type="button" className="btn quiet" onClick={() => setAction(null)}>
                  Keep it
                </button>
              </div>
            </div>
          )}

          <Problem text={problem} />
          <Done text={done} />
          {result && <KeyResult issued={result.issued} heading={result.heading} note={result.note} />}
        </div>
      )}
    </div>
  )
}

const nextDay = (iso: string): string => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function FirmsPage({ initialFilter = '', onChanged }: { initialFilter?: string; onChanged?: () => void }): JSX.Element {
  const [filter, setFilter] = useState(initialFilter)
  const [list, setList] = useState<FirmRow[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const { problem, run } = useRequest()
  const load = async (f = filter): Promise<void> => {
    const r = await run(window.desk.firms(f))
    if (r) setList(r)
  }
  useEffect(() => {
    void load(initialFilter)
  }, [])
  useEffect(() => {
    if (list && list.length === 1) setOpen(list[0].account)
  }, [list])
  return (
    <div className="page">
      <div className="page-head">
        <h1>Firms</h1>
        <p className="muted">Every firm you have issued a key to, newest first. Open one to renew it, show a key again, replace it after a change of name, or withdraw a key.</p>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void load()
        }}
      >
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Part of a firm’s name, or a licence number" aria-label="Find a firm" style={{ flex: '1 1 300px' }} />
        <button type="submit" className="btn">
          Find
        </button>
      </form>
      <Problem text={problem} />
      {list && list.length === 0 && <p className="muted">{filter ? 'No firm matches.' : 'No keys issued yet. Issue the first one under Issue a key.'}</p>}
      {list?.map((f) => (
        <FirmCard
          key={f.account}
          firm={f}
          open={open === f.account}
          onToggle={() => setOpen(open === f.account ? null : f.account)}
          onChanged={() => {
            void load()
            onChanged?.()
          }}
        />
      ))}
    </div>
  )
}

// ── Renewals due ─────────────────────────────────────────────────────────────

export function DuePage({ onOpenFirm }: { onOpenFirm: (firm: string) => void }): JSX.Element {
  const [days, setDays] = useState(30)
  const [list, setList] = useState<FirmRow[] | null>(null)
  const { problem, run } = useRequest()
  useEffect(() => {
    void run(window.desk.due(days)).then((r) => r && setList(r))
  }, [days])
  return (
    <div className="page">
      <div className="page-head">
        <h1>Renewals due</h1>
        <p className="muted">Firms whose licence ends soon and hasn’t been renewed beyond it. The app shows them a banner for the last 30 days, then 3 days’ grace.</p>
      </div>
      <Field label="Ending within">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 220 }}>
          <option value={30}>the next 30 days</option>
          <option value={60}>the next 60 days</option>
          <option value={90}>the next 90 days</option>
        </select>
      </Field>
      <Problem text={problem} />
      {list && list.length === 0 && <p className="muted">None.</p>}
      {list && list.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Firm</th>
              <th>Covered to</th>
              <th>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((f) => (
              <tr key={f.account}>
                <td>{f.firm}</td>
                <td>{f.coveredUntil ? longDate(f.coveredUntil) : '—'}</td>
                <td style={{ textAlign: 'right' }}>
                  <button type="button" className="btn quiet" onClick={() => onOpenFirm(f.firm)}>
                    Open to renew
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ── Checking a key ───────────────────────────────────────────────────────────

export function CheckPage(): JSX.Element {
  const [key, setKey] = useState('')
  const [machine, setMachine] = useState('')
  const [result, setResult] = useState<CheckResult | null>(null)
  const { busy, problem, run } = useRequest()
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setResult(await run(window.desk.check({ key, machine: machine || null })))
  }
  return (
    <div className="page">
      <div className="page-head">
        <h1>Check a key</h1>
        <p className="muted">Paste a key a firm sent back, to see who it is for, the days it covers, and whether it was withdrawn.</p>
      </div>
      <form className="card" onSubmit={(e) => void submit(e)}>
        <Field label="The key">
          <textarea value={key} onChange={(e) => setKey(e.target.value)} data-testid="check-key" />
        </Field>
        <Field label="Machine code (optional)" hint="To check a key locked to one computer against that computer.">
          <input className="mono" value={machine} onChange={(e) => setMachine(e.target.value)} />
        </Field>
        <Problem text={problem} />
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy || !key.trim()} data-testid="check-go">
            Check
          </button>
        </div>
      </form>
      {result && !result.ok && <Problem text={result.message} />}
      {result && result.ok && (
        <section className="card" data-testid="check-result">
          <h2>
            {result.type === 'term' ? 'Licence' : 'Clock reset'} {result.label}
            {result.withdrawn ? ' — withdrawn' : ' — genuine'}
          </h2>
          <dl className="facts">
            <dt>Firm</dt>
            <dd>{result.firm || '—'}</dd>
            {result.type === 'term' && (
              <>
                <dt>Covers</dt>
                <dd>
                  {longDate(result.startsOn)} to {longDate(result.validUntil)} ({result.termLabel})
                </dd>
              </>
            )}
            <dt>Issued</dt>
            <dd>{longDate(result.issuedOn)}</dd>
            <dt>Computers</dt>
            <dd>
              {result.machineCode ? `only ${result.machineCode}` : 'any in the firm'}
              {result.machineMatches === true && ' — matches the code given'}
              {result.machineMatches === false && ' — does NOT match the code given'}
            </dd>
            {result.withdrawn && (
              <>
                <dt>Withdrawn</dt>
                <dd>{result.withdrawn}</dd>
              </>
            )}
          </dl>
        </section>
      )}
    </div>
  )
}

// ── Releases: the trust file ─────────────────────────────────────────────────

export function ReleasesPage(): JSX.Element {
  const [trust, setTrust] = useState<TrustFile | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { busy, problem, run } = useRequest()
  useEffect(() => {
    void run(window.desk.trustFile()).then((r) => r && setTrust(r))
  }, [])
  const save = async (): Promise<void> => {
    const r = await run(window.desk.saveTrustFile())
    if (r?.path) setDone(`Saved to ${r.path}.`)
  }
  return (
    <div className="page">
      <div className="page-head">
        <h1>Releases</h1>
        <p className="muted">
          The trust file tells each release of AETERNA CRM which signing keys to accept, and which licence keys you have withdrawn. Write it before every release.
        </p>
      </div>
      <ol className="card" style={{ paddingLeft: 36 }}>
        <li>Save the file below as <code>src/main/licence/public-keys.ts</code> in the app’s code, replacing the one there.</li>
        <li>Commit it, then tag the release (for example <code>v5.0.1</code>). The build workflow makes the installers.</li>
        <li>Withdrawn keys stop working on a firm’s computers once they install that release.</li>
      </ol>
      {trust && (
        <p>
          {trust.signingKeys} signing key{trust.signingKeys === 1 ? '' : 's'} trusted, {trust.withdrawn} key{trust.withdrawn === 1 ? '' : 's'} withdrawn.
        </p>
      )}
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || !trust} onClick={() => void save()} data-testid="trust-save">
          Save the trust file…
        </button>
        <button type="button" className="btn" disabled={busy || !trust} onClick={() => trust && void run(window.desk.copy(trust.text)).then((r) => r !== null && setDone('Copied.'))}>
          Copy it
        </button>
      </div>
      <Done text={done} />
      <Problem text={problem} />
      {trust && (
        <pre className="code" data-testid="trust-text" tabIndex={0} aria-label="The trust file">
          {trust.text}
        </pre>
      )}
    </div>
  )
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function SettingsPage({ status, onStatus }: { status: DeskStatus; onStatus: (s: DeskStatus) => void }): JSX.Element {
  const [adding, setAdding] = useState(false)
  const nextId = Math.max(-1, ...status.keys.map((k) => k.keyId)) + 1
  return (
    <div className="page">
      <div className="page-head">
        <h1>Settings</h1>
        <p className="muted">The folder the Desk works in, and its signing keys.</p>
      </div>
      <section className="card">
        <h2>Licensing folder</h2>
        <p className="mono small">{status.home}</p>
        <p className="small muted">
          The signing keys and the register of every key issued live here, outside the app’s code. The command-line tool (<code>npm run licence -- …</code>) uses the same folder.
          {` ${status.registerLines} line${status.registerLines === 1 ? '' : 's'} in the register.`}
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => void window.desk.chooseFolder().then((r) => r.ok && onStatus(r.data))}>
            Use another folder…
          </button>
        </div>
      </section>
      <section className="card">
        <h2>Signing keys</h2>
        <table>
          <thead>
            <tr>
              <th>Id</th>
              <th>Created</th>
              <th>Public key</th>
            </tr>
          </thead>
          <tbody>
            {status.keys.map((k) => (
              <tr key={k.keyId}>
                <td>{k.keyId}</td>
                <td>{longDate(k.createdAt.slice(0, 10))}</td>
                <td className="mono small" style={{ overflowWrap: 'anywhere' }}>
                  {k.publicKey}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!adding ? (
          <div className="row">
            <button type="button" className="btn" onClick={() => setAdding(true)}>
              Add signing key {nextId}…
            </button>
          </div>
        ) : (
          <SetUpPage
            status={status}
            keyId={nextId}
            first={false}
            onDone={(s) => {
              setAdding(false)
              onStatus(s)
            }}
          />
        )}
      </section>
      <section className="card">
        <h2>Locking</h2>
        <p className="small muted">The Desk forgets the passphrase after {status.lockMinutes} minutes without use, and whenever you choose Lock.</p>
        <p className="small muted">AETERNA Licence Desk {status.version}. It never connects to the internet.</p>
      </section>
    </div>
  )
}
