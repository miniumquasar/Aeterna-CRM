import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Copy, KeyRound, LockOpen, ShieldOff, UserPlus } from 'lucide-react'
import type { IpcResult, PeopleOverview, Person, PendingInvite, UserRole } from '@shared/types'
import { IDLE_MINUTE_CHOICES } from '@shared/types'
import { spokenDuration } from '@shared/time'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText, shortWhen, whenText } from '@renderer/lib/dates'
import { call, dangerButton, Field, inputClass, Notice, Section, smallButton } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const ROLES: ReadonlyArray<{ value: UserRole; label: string; many: string; what: string }> = [
  { value: 'partner', label: 'Partner', many: 'Partners', what: 'everything, including people, deleting kept records and the vault' },
  { value: 'manager', label: 'Manager', many: 'Managers', what: 'every client, assigning clients and practice settings' },
  { value: 'staff', label: 'Staff', many: 'Staff', what: 'the clients assigned to them' }
]
const roleLabel = (r: UserRole): string => ROLES.find((x) => x.value === r)?.label ?? r
const idleLabel = (m: number): string => (m === 0 ? 'Never' : spokenDuration(m * 60))

/** A secret shown once — an invite code or a temporary password — with Copy. */
function ShownOnce({ title, value, children, onDone, testid }: { title: string; value: string; children: ReactNode; onDone: () => void; testid: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* the code is on screen to copy by hand */
    }
  }
  return (
    <div className="space-y-3 rounded-xl border border-aether/30 bg-aether/[0.06] p-4" role="region" aria-label={title}>
      <p className="text-sm text-white/80">{title}</p>
      <p className="select-all break-all font-mono text-xl tracking-wider text-white" data-testid={testid}>
        {value}
      </p>
      <div className="text-sm text-white/60">{children}</div>
      <div className="flex gap-2">
        <button type="button" onClick={() => void copy()} className={smallButton}>
          <Copy size={12} className="mr-1 inline" aria-hidden />
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={onDone} className={smallButton}>
          Done — hide it
        </button>
      </div>
    </div>
  )
}

/** The small state words beside a person's name. */
function PersonState({ p }: { p: Person }): JSX.Element | null {
  const chips: Array<{ text: string; tone: string }> = []
  if (!p.active) chips.push({ text: 'Access off', tone: 'border-rose-400/30 text-rose-200/90' })
  if (p.lockedUntil) chips.push({ text: `Paused until ${new Date(p.lockedUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} — too many wrong passwords`, tone: 'border-amber-300/30 text-amber-100/90' })
  if (p.noPassword) chips.push({ text: 'No password yet — reset it to give them one', tone: 'border-amber-300/30 text-amber-100/90' })
  else if (p.mustChangePassword) chips.push({ text: 'Chooses a new password at next sign-in', tone: 'border-white/15 text-white/55' })
  if (!chips.length) return null
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {chips.map((c) => (
        <span key={c.text} className={`rounded-full border px-2 py-0.5 text-[11px] ${c.tone}`}>
          {c.text}
        </span>
      ))}
    </span>
  )
}

/**
 * Settings → People. Partners invite people, change roles, turn access off and
 * on, lift a password pause, reset passwords and remove accounts made by
 * mistake, and choose when the app signs out. Managers see it all, read-only.
 * The main process checks every change (auth/service.ts).
 */
export function People(): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const [data, setData] = useState<PeopleOverview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [note, setNote] = useState<{ tone: 'info' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<UserRole>('staff')
  const [invite, setInvite] = useState<{ code: string; expiresAt: string; role: UserRole; email: string } | null>(null)
  const [temporary, setTemporary] = useState<{ name: string; password: string } | null>(null)

  const fail = useCallback((text: string) => setNote({ tone: 'error', text }), [])

  const staff = me?.role === 'staff'
  useEffect(() => {
    if (staff) return
    void (async () => {
      const r = await call(window.api.people.overview(), setLoadError)
      if (r) setData(r)
    })()
  }, [staff])

  /** Runs a change; the reply is the overview as it now stands. */
  const change = async (promise: Promise<IpcResult<PeopleOverview>>, done: string): Promise<boolean> => {
    setBusy(true)
    setNote(null)
    const r = await call(promise, fail)
    setBusy(false)
    if (!r) return false
    setData(r)
    setNote({ tone: 'info', text: done })
    return true
  }

  const makeInvite = async (): Promise<void> => {
    setBusy(true)
    setNote(null)
    const r = await call(window.api.people.invite({ email: email.trim(), role }), fail)
    if (r) {
      setInvite({ ...r, role, email: email.trim() })
      setEmail('')
      const fresh = await call(window.api.people.overview(), fail)
      if (fresh) setData(fresh)
    }
    setBusy(false)
  }

  const setPersonRole = async (p: Person, next: UserRole): Promise<void> => {
    if (next === p.role) return
    const what = ROLES.find((r) => r.value === next)?.what
    if (!(await confirmAction({ title: `Make ${p.name} a ${roleLabel(next).toLowerCase()}?`, body: `A ${roleLabel(next).toLowerCase()} can work on ${what}.`, confirm: `Make them a ${roleLabel(next).toLowerCase()}` }))) return
    void change(window.api.people.setRole(p.id, next), `${p.name} is now a ${roleLabel(next).toLowerCase()}.`)
  }

  const setPersonAccess = async (p: Person, active: boolean): Promise<void> => {
    if (!active && !(await confirmAction({ title: `Turn off ${p.name}’s access?`, body: 'They can no longer sign in. Their name, clients and history stay as they are.', confirm: 'Turn off access', tone: 'danger' }))) return
    void change(
      window.api.people.setAccess(p.id, active),
      active ? `${p.name} can sign in again.` : `${p.name} can no longer sign in. Their name and history stay theirs; assign their clients to someone else from the client list.`
    )
  }

  const resetPassword = async (p: Person): Promise<void> => {
    if (!(await confirmAction({ title: `Give ${p.name} a temporary password?`, body: 'Their current one stops working. They choose their own when they next sign in.', confirm: 'Give a temporary password' }))) return
    setBusy(true)
    setNote(null)
    const r = await call(window.api.people.resetPassword(p.id), fail)
    setBusy(false)
    if (!r) return
    setTemporary({ name: p.name, password: r.temporaryPassword })
    const fresh = await call(window.api.people.overview(), fail)
    if (fresh) setData(fresh)
  }

  const remove = async (p: Person): Promise<void> => {
    if (!(await confirmAction({ title: `Remove ${p.name}’s account?`, body: 'This is for an account made by mistake. Someone who has left keeps their account with access off.', confirm: 'Remove account', tone: 'danger' }))) return
    void change(window.api.people.remove(p.id), `${p.name}’s account is removed.`)
  }

  const cancelInvite = async (i: PendingInvite): Promise<void> => {
    const who = i.email || `the ${roleLabel(i.role).toLowerCase()} invite made ${dayText(i.createdAt)}`
    if (!i.expired && !(await confirmAction({ title: `Cancel the invite for ${who}?`, body: 'Its code stops working at once.', confirm: 'Cancel the invite', cancel: 'Keep it', tone: 'danger' }))) return
    void change(window.api.people.cancelInvite(i.id), i.expired ? 'The expired invite is cleared.' : 'The invite is cancelled. Its code no longer works.')
  }

  const setIdle = (minutes: number): void => {
    void change(
      window.api.people.setIdleMinutes(minutes),
      minutes === 0 ? 'The app no longer signs out by itself. Sign out when you leave the computer.' : `The app now signs out after ${idleLabel(minutes)} without use.`
    )
  }

  if (staff) return <Notice>People is for partners and managers. To change your own password, use Change password at the foot of the sidebar.</Notice>
  if (loadError) return <Notice tone="error">{loadError}</Notice>
  if (!data) return <p className="text-sm text-white/50" aria-busy="true">Loading people…</p>

  const manage = data.canManage
  return (
    <div className="max-w-5xl space-y-6" data-testid="people-screen">
      {note && (
        <div role={note.tone === 'error' ? 'alert' : 'status'} className="sticky top-0 z-10">
          <Notice tone={note.tone === 'error' ? 'error' : 'info'}>{note.text}</Notice>
        </div>
      )}
      {!manage && <Notice>Only partners change people and when the app signs out. You can see who has access and their roles.</Notice>}

      {temporary && (
        <ShownOnce title={`Temporary password for ${temporary.name} — shown once`} value={temporary.password} onDone={() => setTemporary(null)} testid="temporary-password">
          Give it to them yourself. They sign in with it, then choose their own password straight away.
        </ShownOnce>
      )}

      <Section title="People" description="Everyone who can sign in. When someone leaves, turn off their access: their name, clients and history stay theirs.">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="people-table">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="py-2 pr-4 font-normal">Person</th>
                <th scope="col" className="py-2 pr-4 font-normal">Role</th>
                <th scope="col" className="py-2 pr-4 font-normal">Can sign in</th>
                <th scope="col" className="py-2 pr-4 font-normal">Last signed in</th>
                <th scope="col" className="py-2 pr-4 text-right font-normal">Clients</th>
                {manage && (
                  <th scope="col" className="py-2 font-normal">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => {
                const self = p.id === me?.id
                const editable = manage && !self
                return (
                  <tr key={p.id} className="border-b border-white/5 align-top" data-testid={`person-${p.username ?? p.id}`}>
                    <td className="py-3 pr-4">
                      <p className={p.active ? 'text-white/90' : 'text-white/60'}>
                        {p.name}
                        {self && <span className="ml-2 rounded-full bg-aether/15 px-2 py-0.5 text-[11px] text-aether">You</span>}
                      </p>
                      <p className="text-xs text-white/60">{[p.username, p.email].filter(Boolean).join(' · ') || 'No username yet'}</p>
                      <PersonState p={p} />
                    </td>
                    <td className="py-3 pr-4">
                      {editable ? (
                        <select
                          aria-label={`Role for ${p.name}`}
                          value={p.role}
                          disabled={busy}
                          onChange={(e) => setPersonRole(p, e.target.value as UserRole)}
                          className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white/85 focus:border-aether/40 focus:outline-none"
                        >
                          {ROLES.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-white/75">{roleLabel(p.role)}</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {editable ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={p.active}
                          aria-label={`${p.name} can sign in`}
                          disabled={busy}
                          onClick={() => setPersonAccess(p, !p.active)}
                          className="flex items-center gap-2 text-sm text-white/75 disabled:opacity-50"
                        >
                          <span className={`relative h-5 w-9 rounded-full transition-colors ${p.active ? 'bg-aether/80' : 'bg-white/15'}`}>
                            <span className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${p.active ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                          </span>
                          {p.active ? 'Yes' : 'Access off'}
                        </button>
                      ) : (
                        <span className="text-white/75">{p.active ? 'Yes' : 'Access off'}</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-white/60">{p.lastLogin ? shortWhen(p.lastLogin) : 'Never'}</td>
                    <td className="py-3 pr-4 text-right tabular-nums text-white/75">{p.clients}</td>
                    {manage && (
                      <td className="py-3">
                        {!self && (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {p.lockedUntil && (
                              <button type="button" disabled={busy} onClick={() => void change(window.api.people.unlock(p.id), `${p.name} can try their password again now.`)} className={smallButton}>
                                <LockOpen size={12} className="mr-1 inline" aria-hidden />
                                Unlock
                              </button>
                            )}
                            <button type="button" disabled={busy} onClick={() => void resetPassword(p)} className={smallButton} data-testid={`reset-${p.username ?? p.id}`}>
                              <KeyRound size={12} className="mr-1 inline" aria-hidden />
                              Reset password
                            </button>
                            {p.holds.length === 0 && (
                              <button type="button" disabled={busy} onClick={() => remove(p)} className={dangerButton} title="For an account made by mistake">
                                Remove
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-white/60">
          {ROLES.map((r) => `${r.many}: ${r.what}.`).join(' ')} Nobody changes their own role or access; another partner does.
        </p>
      </Section>

      {manage && (
        <Section
          title="Invite someone"
          description="An invite code lets one person make their own account, with the role you choose. It works once, for 7 days. Only a fingerprint of the code is kept, so it is shown once."
        >
          {invite ? (
            <ShownOnce title={`Invite code for ${invite.email || `a new ${roleLabel(invite.role).toLowerCase()}`}`} value={invite.code} onDone={() => setInvite(null)} testid="invite-code">
              Works once, until {whenText(invite.expiresAt)}. Give it to them in person or by phone. On the sign-in screen they choose <em>Use an invite code</em>, then pick their username and password.
            </ShownOnce>
          ) : (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                void makeInvite()
              }}
            >
              <div className="min-w-[16rem] flex-1">
                <Field label="Their email (optional)">
                  <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" aria-describedby="invite-email-hint" data-testid="invite-email" />
                </Field>
              </div>
              <div className="w-48">
                <Field label="Role">
                  <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as UserRole)} data-testid="invite-role">
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <button type="submit" disabled={busy} className="mb-[2px] flex items-center gap-2 rounded-xl bg-aether/90 px-4 py-2 text-sm font-medium text-black hover:bg-aether disabled:opacity-50" data-testid="invite-make">
                <UserPlus size={14} aria-hidden /> Make an invite code
              </button>
              <p id="invite-email-hint" className="w-full text-xs text-white/60">
                The email is only to recognise the invite in the list below; nothing is sent.
              </p>
            </form>
          )}
        </Section>
      )}

      {data.invites.length > 0 && (
        <Section title="Invites not yet used" description="A code stops working when it is used, cancelled, or 7 days after it was made.">
          <ul className="divide-y divide-white/5" data-testid="invites">
            {data.invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm text-white/85">
                    {i.email || 'No email given'} · {roleLabel(i.role)}
                  </p>
                  <p className={`text-xs ${i.expired ? 'text-amber-200/80' : 'text-white/60'}`}>
                    Made by {i.createdBy ?? 'a partner'} on {dayText(i.createdAt)} · {i.expired ? `expired ${whenText(i.expiresAt)}` : `works until ${whenText(i.expiresAt)}`}
                  </p>
                </div>
                {manage && (
                  <button type="button" disabled={busy} onClick={() => cancelInvite(i)} className={i.expired ? smallButton : dangerButton}>
                    {i.expired ? 'Clear' : 'Cancel invite'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Signing out" description="After this long without anyone using the app, it signs out, so a computer left on doesn’t stay open. A warning shows a minute before; any key or mouse movement keeps you signed in.">
        <div className="flex flex-wrap items-center gap-3">
          <ShieldOff size={16} className="text-white/40" aria-hidden />
          {manage ? (
            <label className="flex items-center gap-3 text-sm text-white/75">
              Sign out after
              <select
                value={data.idleMinutes}
                disabled={busy}
                onChange={(e) => setIdle(Number(e.target.value))}
                className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white/85 focus:border-aether/40 focus:outline-none"
                data-testid="idle-minutes"
              >
                {IDLE_MINUTE_CHOICES.map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? 'Never (not recommended)' : idleLabel(m)}
                  </option>
                ))}
              </select>
              without use
            </label>
          ) : (
            <p className="text-sm text-white/75">{data.idleMinutes === 0 ? 'The app doesn’t sign out by itself.' : `The app signs out after ${idleLabel(data.idleMinutes)} without use.`}</p>
          )}
        </div>
        {data.idleMinutes === 0 && <p className="mt-3 text-xs text-amber-200/80">Anyone who sits down at a computer left signed in can see and change clients’ records. Sign out when you leave it.</p>}
      </Section>
    </div>
  )
}
