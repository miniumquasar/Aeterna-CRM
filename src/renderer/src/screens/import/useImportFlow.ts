/**
 * The import itself: state and actions for ImportFlowView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the import
 * domain.
 *
 * The channels:
 *  - `import.chooseFile`: the main-process dialog; the file stays where it
 *    is, and a recognised workbook is read straight away;
 *  - `import.preview`: the workbook read and checked, nothing changed; read
 *    again by Try again;
 *  - `import.commit`: the checked report put in (by its fingerprint), then
 *    everything read again, with its own toast;
 *  - `import.saveReport`: the report saved where the person chooses;
 *  - `import.heldSummary`: read once the commit is done, for the soonest
 *    day a held email address is deleted, named in the done panel's
 *    sentence that nothing is lost (07 §4.2).
 *
 * Open Import corrections, in the done panel, goes to `importCorrections`
 * (07 §4.3).
 *
 *   const f = useImportFlow({ imported, onImported })
 *   <ImportFlowView {...f} can={can} compact={compact} />
 */
import { useState } from 'react'
import type { ImportCommitResult, ImportFileToken, ImportPreview } from '@shared/contracts/import'
import { toast } from '@renderer/components/ui'
import { call, errorMessage, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { n, useRefreshEverything } from './kit'
import { correctionsAssurance } from './useCorrections'

/** What the flow is waiting on, if anything. */
export type ImportFlowBusy = 'choose' | 'preview' | 'import' | 'save' | null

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
}

export function useImportFlow({ imported = false, onImported }: ImportFlowOptions = {}): ImportFlowState {
  const [file, setFile] = useState<ImportFileToken | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [done, setDone] = useState<ImportCommitResult | null>(null)
  const [busy, setBusy] = useState<ImportFlowBusy>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useRefreshEverything()
  // Once the commit is done: the soonest day a held email address is deleted, for the done panel's sentence.
  const held = useApiQuery('import.heldSummary', undefined, { enabled: done !== null })

  const check = async (f: ImportFileToken): Promise<void> => {
    setError(null)
    setBusy('preview')
    try {
      setPreview(await call('import.preview', { token: f.token }))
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
      const r = await call('import.commit', { token: file.token, fingerprint: preview.fingerprint })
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
      if (file?.adapter) void check(file)
    },
    commit: () => void commit(),
    save: () => void save(),
    openCorrections: () => navigate('importCorrections')
  }
}
