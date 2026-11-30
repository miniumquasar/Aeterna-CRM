/**
 * The Logins tab of Import corrections (07 §4.2, §8): state and actions for
 * LoginsTab.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the import domain. Partners only (OD-19 (a)): the route
 * asks for a partner, and main refuses everyone else.
 *
 * Two parts, each with its own channels:
 *  - the workbook (OD-24 (a): the passwords stay in the file and are loaded
 *    from it whenever it is chosen): `import.chooseFile` opens the
 *    main-process dialog and gives a token, never a path. Nothing else is
 *    read: no import preview and no Import, only the token handed to
 *    PasswordsPanel, which previews the Credentials sheet and loads it
 *    (`import.previewPasswords`, `import.loadPasswords`, `vault.status`,
 *    `vault.unlock`, `vault.recordConsents`, as under the Import screen's
 *    report). A file no adapter recognises gets no panel;
 *  - the logins the import held back because their CLIENT_ID names no
 *    client here (07 §7, §8): `import.heldList { kind: 'login' }`, each user
 *    ID masked in the main process ('ab•••'), never in clear;
 *    `import.revealHeld` shows one through `withReauth` with the action
 *    'show a held user ID' (HELD_REVEAL_ACTIONS), so a refusal for want of a
 *    recent password asks for it and tries once more, and a cancelled
 *    question shows nothing and says nothing (07 §4.4). What is shown lives
 *    only in this hook and goes when the tab does. **Attach to a client…**
 *    opens AttachHeldDialog (useAttachHeld.ts calls `import.attributeHeld`)
 *    for one row still held: this hook holds which row, as it was when
 *    opened, so the dialog stays on it while the list refreshes behind it.
 *    A login is attached whether or not its user ID can be shown: main needs
 *    only the client, and the next passwords preview matches its CRED_ID.
 *
 * Showing stays open while AETERNA CRM is read-only (P5.23; 07 §10: a look),
 * so the tab draws it as a plain button; attaching is refused then, so its
 * button is a WriteButton. Nothing opens a dialog or asks for a password at
 * load: the held logins are read, and the file dialog waits for the button.
 *
 *   const l = useLoginsTab()
 *   l.workbook.choose()
 *   if (l.held.state === 'ready') l.held.show(row.id)
 */
import { useState } from 'react'
import { HELD_REVEAL_ACTIONS, type HeldLoginValue, type HeldRow, type ImportFileToken } from '@shared/contracts/import'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { toast } from '@renderer/components/ui'
import { call, errorMessage, useApiQuery } from '@renderer/lib/api'

/** The workbook chosen on the tab, for its passwords only. */
export interface LoginsWorkbook {
  /** The chosen file, null until one is chosen; a file with no adapter isn't the workbook and gets no passwords panel. */
  file: ImportFileToken | null
  /** The file dialog is open. */
  choosing: boolean
  /** Why the file dialog failed, or null. */
  error: string | null
  /** Opens the file dialog; a cancelled one keeps the file there was. */
  choose: () => void
}

export interface HeldLoginsReady {
  state: 'ready'
  /** The held logins, in the workbook's order, in every state. */
  rows: readonly HeldRow[]
  /** Rows still held, of those listed. */
  held: number
  /** Rows shown in clear on this visit, by id; only while the row is still held. */
  shown: ReadonlyMap<number, HeldLoginValue>
  /** The row whose value is being fetched, or null. */
  showing: number | null
  /** Shows one row in clear, asking for the password again when main wants it. */
  show: (id: number) => void
  /** Folds a shown row back to its masked form. */
  hide: (id: number) => void
  /** The row Attach to a client… was pressed on, as it was then, or null. */
  attaching: HeldRow | null
  /** Opens Attach to a client… for one row still held. */
  attach: (id: number) => void
  closeAttach: () => void
}

export type HeldLoginsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HeldLoginsReady

export interface LoginsTabState {
  workbook: LoginsWorkbook
  held: HeldLoginsState
}

export function useLoginsTab(): LoginsTabState {
  const [file, setFile] = useState<ImportFileToken | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useApiQuery('import.heldList', { kind: 'login' })
  const [shown, setShown] = useState<ReadonlyMap<number, HeldLoginValue>>(() => new Map())
  const [showing, setShowing] = useState<number | null>(null)
  const [attaching, setAttaching] = useState<HeldRow | null>(null)

  const choose = async (): Promise<void> => {
    if (choosing) return
    setError(null)
    setChoosing(true)
    try {
      // Only the token: the passwords panel reads the Credentials sheet; nothing previews the import.
      const picked = await call('import.chooseFile', undefined)
      if (picked) setFile(picked)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setChoosing(false)
    }
  }

  const workbook: LoginsWorkbook = { file, choosing, error, choose: () => void choose() }

  if (list.isPending) return { workbook, held: { state: 'loading' } }
  if (list.isError) return { workbook, held: { state: 'error', error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } }

  const rows = list.data
  const stillHeld = rows.filter((r) => r.status === 'held')
  const heldIds = new Set(stillHeld.map((r) => r.id))
  const shownHeld = new Map([...shown].filter(([id]) => heldIds.has(id)))

  const show = async (id: number): Promise<void> => {
    if (shown.has(id) || showing !== null) return
    setShowing(id)
    try {
      const r = await withReauth(() => call('import.revealHeld', { id }), { action: HELD_REVEAL_ACTIONS.login })
      if (r.value.kind !== 'login') return
      const value = r.value
      setShown((s) => new Map(s).set(id, value))
      toast.info('This look is recorded in the audit log', { description: r.sourceRef })
    } catch (err) {
      // Cancelled: nothing shown and nothing recorded, so nothing to say (07 §4.4).
      if (!(err instanceof ReauthCancelled)) toast.error('The user ID couldn’t be shown', { description: errorMessage(err) })
    } finally {
      setShowing(null)
    }
  }

  const hide = (id: number): void =>
    setShown((s) => {
      const next = new Map(s)
      next.delete(id)
      return next
    })

  return {
    workbook,
    held: {
      state: 'ready',
      rows,
      held: stillHeld.length,
      shown: shownHeld,
      showing,
      show: (id) => void show(id),
      hide,
      attaching,
      attach: (id) => setAttaching(stillHeld.find((r) => r.id === id) ?? null),
      closeAttach: () => setAttaching(null)
    }
  }
}
