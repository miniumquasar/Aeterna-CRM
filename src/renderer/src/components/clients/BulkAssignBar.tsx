import { useEffect, useState } from 'react'
import { UserCheck, X } from 'lucide-react'
import type { AssignableUser } from '@shared/types'
import { assignmentSummary } from './assignment-text'
import { confirmAction } from '@renderer/components/ui/Confirm'

const select = 'h-8 rounded-lg border border-white/10 bg-black/30 px-2 text-xs text-white/85 focus:border-aether/40 focus:outline-none'

/**
 * Shown above the client list while clients are ticked (partners and
 * managers): who to give them to, what moves with them, and Assign. The main
 * process does it in one go, with an audit entry per client
 * (records/assignment.ts).
 */
export function BulkAssignBar({ refs, hidden, onDone, onClear }: {
  /** Client codes ticked. */
  refs: readonly string[]
  /** How many of them the current search or filters hide. */
  hidden: number
  onDone: (message: string) => void
  onClear: () => void
}): JSX.Element {
  const [people, setPeople] = useState<AssignableUser[]>([])
  const [choice, setChoice] = useState('')
  const [moveServices, setMoveServices] = useState(true)
  const [moveDeadlines, setMoveDeadlines] = useState(true)
  const [moveWork, setMoveWork] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.api.getAssignableUsers().then(setPeople).catch(() => setPeople([]))
  }, [])

  const assign = async (): Promise<void> => {
    if (choice === '') return
    const userId = choice === 'nobody' ? null : Number(choice)
    const name = userId === null ? 'nobody' : people.find((p) => p.id === userId)?.name ?? 'them'
    const n = refs.length
    if (!(await confirmAction({ title: `Assign ${n === 1 ? 'this client' : `these ${n} clients`} to ${name}?`, confirm: n === 1 ? 'Assign client' : `Assign ${n} clients` }))) return
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.assignClients({ clientRefs: [...refs], userId, moveServices, moveDeadlines, moveWork })
      if (!res.ok) setError(res.error)
      else onDone(assignmentSummary(res.data))
    } catch {
      setError('The clients couldn’t be assigned. Nothing was changed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 border-b border-aether/20 bg-aether/[0.05] px-6 py-3" role="region" aria-label="Assign the ticked clients" data-testid="bulk-assign">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-white/80">
          <span className="font-medium" data-testid="bulk-count">
            {refs.length} client{refs.length === 1 ? '' : 's'} ticked
          </span>
          {hidden > 0 && <span className="text-white/60"> ({hidden} not shown by the search or filters)</span>}
        </p>
        <label className="flex items-center gap-2 text-xs text-white/60">
          Assign to
          <select className={select} value={choice} onChange={(e) => setChoice(e.target.value)} data-testid="bulk-person">
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.role})
              </option>
            ))}
            <option value="nobody">Nobody</option>
          </select>
        </label>
        <button
          type="button"
          disabled={busy || choice === ''}
          onClick={() => void assign()}
          className="flex h-8 items-center gap-1.5 rounded-lg bg-aether/90 px-3 text-xs font-medium text-black hover:bg-aether disabled:opacity-40"
          data-testid="bulk-assign-go"
        >
          <UserCheck size={13} aria-hidden /> {busy ? 'Assigning…' : 'Assign'}
        </button>
        <button type="button" onClick={onClear} className="ml-auto flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-white/55 hover:bg-white/[0.06] hover:text-white/80">
          <X size={12} aria-hidden /> Clear the ticks
        </button>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-white/55">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={moveServices} onChange={(e) => setMoveServices(e.target.checked)} /> Move their services too
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={moveDeadlines} onChange={(e) => setMoveDeadlines(e.target.checked)} /> Move their open deadlines too
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={moveWork} onChange={(e) => setMoveWork(e.target.checked)} /> Move their open tasks and work in progress too
        </label>
        <span className="text-white/60">Only what is with the previous person, or with nobody, moves; anything given to someone else stays with them.</span>
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
    </div>
  )
}
