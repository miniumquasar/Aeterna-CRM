/**
 * The import itself: state and actions for ImportFlowView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict), and for its Leave out…
 * panel (LeaveOutPanel.tsx). Owned by the import domain.
 *
 * The channels:
 *  - `import.chooseFile`: the main-process dialog; the file stays where it
 *    is, and a recognised workbook is read straight away;
 *  - `import.preview`: the workbook read and checked, nothing changed; read
 *    again by Try again (with the same omission), and by **Preview again
 *    with these left out** with the clients and sheets ticked in the Leave
 *    out… panel as `omit` (07 §5; none when nothing is ticked). The panel
 *    offers what the preview names in `canLeaveOut`, ticked as the report
 *    leaves them out (`report.leftOut`);
 *  - `import.commit`: the checked report put in (by its fingerprint, and
 *    the omission it was made with, from its `leftOut`; none when nothing is
 *    left out), then everything read again, with its own toast;
 *  - `import.saveReport`: the report saved where the person chooses;
 *  - `import.heldSummary`: read once the commit is done, for the soonest
 *    day a held email address is deleted, named in the done panel's
 *    sentence that nothing is lost (07 §4.2).
 *
 * Open Import corrections, in the done panel, goes to `importCorrections`
 * (07 §4.3).
 *
 * On a Mac only, a battery under 20 % and not charging (useBattery) puts a
 * note by the workbook's choice until the import is done; nothing is blocked
 * (M-077, P9.72m).
 *
 *   const f = useImportFlow({ imported, onImported })
 *   <ImportFlowView {...f} can={can} compact={compact} />
 */
import { useState } from 'react'
import type { ImportCommitResult, ImportFileToken, ImportLeaveOutClient, ImportOmission, ImportPreview } from '@shared/contracts/import'
import { toast } from '@renderer/stores/toast'
import { call, errorMessage, useApiQuery } from '@renderer/lib/api'
import { useBattery } from '@renderer/lib/useBattery'
import { navigate } from '@renderer/stores/router'
import { n, useRefreshEverything } from './kit'
import { correctionsAssurance } from './useCorrections'

/** What the flow is waiting on, if anything. */
export type ImportFlowBusy = 'choose' | 'preview' | 'import' | 'save' | null

/** The Leave out… panel under the report (07 §5): what may be left out of the import, ticked, and the way to preview again without it. */
export interface LeaveOutState {
  /** The panel is open. */
  open: boolean
  /** Opens the panel, ticked as the report leaves things out, or closes it. */
  toggle: () => void
  /** The optional sheets the workbook has, in its order. */
  sheets: readonly string[]
  /** The clients with an issue that needs fixing, and any left out, that match the search. */
  clients: readonly ImportLeaveOutClient[]
  /** How many clients the panel offers, whatever the search. */
  clientCount: number
  /** What is typed in the clients' search box. */
  search: string
  setSearch: (value: string) => void
  /** The ticked sheets and clients (by CLIENT_ID). */
  ticked: { sheets: ReadonlySet<string>; clients: ReadonlySet<string> }
  toggleSheet: (name: string) => void
  toggleClient: (key: string) => void
  /** What the report leaves out now, counted. */
  leftOut: { clients: number; sheets: number }
  /** The ticks differ from what the report leaves out, so previewing again would change it. */
  changed: boolean
  /** Reads the workbook again with the ticked clients and sheets left out. */
  previewAgain: () => void
}

const nothingLeftOut = (o: ImportOmission | null): boolean => !o || (o.clientKeys.length === 0 && o.sheets.length === 0)

/** Whether a set holds exactly the names in a list without repeats. */
const sameAs = (ticked: ReadonlySet<string>, names: readonly string[]): boolean => ticked.size === names.length && names.every((x) => ticked.has(x))

export interface ImportFlowOptions {
  /** An import is already in place (import.status `imported`): the passwords show under the report before Import. */
  imported?: boolean
  /** Told when an import is in place (the wizard's step). */
  onImported?: (result: ImportCommitResult) => void
}

export interface ImportFlowState {
  /** The chosen file, null until one is chosen. */
  file: ImportFileToken | null
  /** The checked report, null before it is read and after the commit. */
  preview: ImportPreview | null
  /** What the commit did, null until then. */
  done: ImportCommitResult | null
  /**
   * The sentence that nothing is lost, for the done panel (07 §4.2): null
   * until the commit is done and the held summary has been read; it names
   * the retention period when the summary can't be read.
   */
  assurance: string | null
  busy: ImportFlowBusy
  error: string | null
  /**
   * Clients in the workbook not linked here yet (new, or matched for the
   * first time), whose logins the passwords loader can't follow until the
   * import; 0 with no report.
   */
  unlinked: number
  /** The workbook's passwords show: after the commit or, once an import is in place, under the report. */
  showPasswords: boolean
  /** The passwords panel's key: a new file or a commit starts it afresh. */
  passwordsKey: string
  /** Opens the dialog, then reads a recognised workbook. */
  choose: () => void
  /** Reads the chosen workbook again (Try again). */
  retry: () => void
  /** Puts in exactly what the report shows. */
  commit: () => void
  /** Saves the report. */
  save: () => void
  /** Opens Import corrections, where what the import held back is dealt with. */
  openCorrections: () => void
  /** The Leave out… panel, while a report shows; null otherwise. */
  leaveOut: LeaveOutState | null
  /** On a Mac, the battery is under 20 % and not charging: a note says so before the import; false everywhere else (P9.72m). */
  batteryLow: boolean
}

export function useImportFlow({ imported = false, onImported }: ImportFlowOptions = {}): ImportFlowState {
  const [file, setFile] = useState<ImportFileToken | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [done, setDone] = useState<ImportCommitResult | null>(null)
  const [busy, setBusy] = useState<ImportFlowBusy>(null)
  const [error, setError] = useState<string | null>(null)
  // What the last preview asked to leave out, so Try again asks the same.
  const [requested, setRequested] = useState<ImportOmission | null>(null)
  const [leaveOutOpen, setLeaveOutOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [sheetsTicked, setSheetsTicked] = useState<ReadonlySet<string>>(new Set())
  const [clientsTicked, setClientsTicked] = useState<ReadonlySet<string>>(new Set())
  const refresh = useRefreshEverything()
  const battery = useBattery()
  // Once the commit is done: the soonest day a held email address is deleted, for the done panel's sentence.
  const held = useApiQuery('import.heldSummary', undefined, { enabled: done !== null })

  const check = async (f: ImportFileToken, omit: ImportOmission | null = null): Promise<void> => {
    setError(null)
    setBusy('preview')
    setRequested(omit)
    try {
      setPreview(await call('import.preview', omit && !nothingLeftOut(omit) ? { token: f.token, omit: { clientKeys: omit.clientKeys, sheets: omit.sheets } } : { token: f.token }))
      setLeaveOutOpen(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const choose = async (): Promise<void> => {
    setError(null)
    setBusy('choose')
    try {
      const picked = await call('import.chooseFile', undefined)
      if (!picked) return
      setFile(picked)
      setPreview(null)
      setDone(null)
      // A new file starts with nothing left out.
      setLeaveOutOpen(false)
      setRequested(null)
      if (picked.adapter) await check(picked)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const commit = async (): Promise<void> => {
    if (!file || !preview) return
    setError(null)
    setBusy('import')
    try {
      // Exactly the omission the report was made with: main refuses any other.
      const { clientKeys, sheets } = preview.report.leftOut
      const r = await call('import.commit', clientKeys.length || sheets.length ? { token: file.token, fingerprint: preview.fingerprint, omit: { clientKeys, sheets } } : { token: file.token, fingerprint: preview.fingerprint })
      setDone(r)
      setPreview(null)
      await refresh()
      toast.success('The workbook was imported', { description: `${n(r.totals.insert)} new records, ${n(r.totals.update)} changed.` })
      onImported?.(r)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const save = async (): Promise<void> => {
    if (!file) return
    setBusy('save')
    try {
      const r = await call('import.saveReport', { token: file.token })
      if (r.saved) toast.success('The report was saved', { description: r.path ?? undefined })
    } catch (err) {
      toast.error('The report wasn’t saved', { description: errorMessage(err) })
    } finally {
      setBusy(null)
    }
  }

  // Before the commit, clients the import adds or matches for the first time have no link the passwords loader can follow.
  const m = preview?.report.clientMatching
  const unlinked = m ? m.new + m.legacyRef + m.companyNumber + m.utr + m.name : 0

  const toggleIn = (set: ReadonlySet<string>, name: string): ReadonlySet<string> => {
    const next = new Set(set)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    return next
  }
  const leaveOut = ((): LeaveOutState | null => {
    if (!preview || !file) return null
    const { leftOut } = preview.report
    const q = search.trim().toLowerCase()
    const all = preview.canLeaveOut.clients
    return {
      open: leaveOutOpen,
      toggle: () => {
        // Opened afresh, the ticks are what the report leaves out.
        if (!leaveOutOpen) {
          setSheetsTicked(new Set(leftOut.sheets))
          setClientsTicked(new Set(leftOut.clientKeys))
          setSearch('')
        }
        setLeaveOutOpen(!leaveOutOpen)
      },
      sheets: preview.canLeaveOut.sheets,
      clients: q ? all.filter((c) => c.key.toLowerCase().includes(q) || (c.name ?? '').toLowerCase().includes(q)) : all,
      clientCount: all.length,
      search,
      setSearch,
      ticked: { sheets: sheetsTicked, clients: clientsTicked },
      toggleSheet: (name) => setSheetsTicked((t) => toggleIn(t, name)),
      toggleClient: (key) => setClientsTicked((t) => toggleIn(t, key)),
      leftOut: { clients: leftOut.clientKeys.length, sheets: leftOut.sheets.length },
      changed: !sameAs(sheetsTicked, leftOut.sheets) || !sameAs(clientsTicked, leftOut.clientKeys),
      previewAgain: () => void check(file, { clientKeys: [...clientsTicked].sort(), sheets: [...sheetsTicked].sort() })
    }
  })()

  return {
    file,
    preview,
    done,
    assurance: done && !held.isPending ? correctionsAssurance(held.data?.nextExpiry ?? null) : null,
    busy,
    error,
    unlinked,
    showPasswords: Boolean(file?.adapter && (done || (imported && preview && busy !== 'import'))),
    passwordsKey: file ? (done ? `${file.token}:${done.batchId}` : file.token) : '',
    choose: () => void choose(),
    retry: () => {
      if (file?.adapter) void check(file, requested)
    },
    commit: () => void commit(),
    save: () => void save(),
    openCorrections: () => navigate('importCorrections'),
    leaveOut,
    batteryLow: battery.low
  }
}
