/**
 * The import itself, as the Import screen and the setup wizard's step use
 * it: choose the workbook (a main-process dialog; the file stays where it
 * is), read it and check the report (nothing changes), then Import (a
 * partner) and load its passwords into the vault. The passwords come after
 * the commit or, once an import is in place, straight under the report, so
 * they can be loaded without importing again. Owned by the import domain.
 */
import { useState } from 'react'
import { CheckCircle2, FileSpreadsheet, FileText, ShieldCheck, Upload } from 'lucide-react'
import type { ImportCommitResult, ImportFileToken, ImportPreview } from '@shared/contracts/import'
import { Banner } from '@renderer/components/system/Banner'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, GlassPanel, Loading, toast } from '@renderer/components/ui'
import { call, errorMessage } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { PasswordsPanel } from './PasswordsPanel'
import { ReportView, n, sizeWords, useRefreshEverything } from './kit'

export interface ImportFlowProps {
  /** What the person may do (from import.status). */
  can: { preview: boolean; commit: boolean }
  /**
   * An import is already in place (import.status `imported`): the workbook's
   * passwords then show under the report as soon as a recognised workbook is
   * read, before Import. The wizard leaves it out, so there they come only
   * after the commit.
   */
  imported?: boolean
  /** The wizard's version: tighter, and it tells the wizard when an import is in place. */
  compact?: boolean
  onImported?: (result: ImportCommitResult) => void
}

type Busy = 'choose' | 'preview' | 'import' | 'save' | null

export function ImportFlow({ can, imported = false, compact = false, onImported }: ImportFlowProps): JSX.Element {
  const [file, setFile] = useState<ImportFileToken | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [done, setDone] = useState<ImportCommitResult | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useRefreshEverything()

  if (!can.preview) {
    return <QuietEmpty icon={FileSpreadsheet} title="A partner imports the master workbook" body="Partners and managers can read the workbook and check its report; a partner presses Import. Ask one of them if the practice’s records need bringing in." />
  }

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

  const Shell = compact ? GlassPanel : GlassCard
  // Before the commit, clients the import adds or matches for the first time have no link the passwords loader can follow.
  const m = preview?.report.clientMatching
  const unlinked = m ? m.new + m.legacyRef + m.companyNumber + m.utr + m.name : 0
  return (
    <div className={compact ? 'flex flex-col gap-4' : 'flex flex-col gap-[var(--gap-section)]'}>
      <Shell
        {...(compact ? { padding: 'md' as const } : { title: file ? file.fileName : 'Choose the workbook', subtitle: file ? `${sizeWords(file.size)}${file.adapter ? ` · read as ${file.adapter.label}` : ''}` : 'The master client workbook (.xlsx). It stays where it is; the app only reads it.', actions: <ChooseButton file={file} busy={busy} onClick={() => void choose()} /> })}
      >
        {compact && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fg">{file ? file.fileName : 'Choose the workbook'}</p>
              <p className="text-[13px] leading-5 text-fg-muted">{file ? `${sizeWords(file.size)}${file.adapter ? ` · read as ${file.adapter.label}` : ''}` : 'The master client workbook (.xlsx). It stays where it is; the app only reads it.'}</p>
            </div>
            <ChooseButton file={file} busy={busy} onClick={() => void choose()} />
          </div>
        )}
        {file && !file.adapter && (
          <Banner
            tone="warning"
            icon={FileSpreadsheet}
            label="Workbook not recognised"
            title="This file isn’t laid out like the master workbook, so it can’t be imported"
            body={`It needs the Clients, Contacts, Deadline_Calendar and Self_Assessment sheets keyed by CLIENT_ID. ${file.sheets.length ? `This file has: ${file.sheets.slice(0, 8).join(', ')}${file.sheets.length > 8 ? '…' : ''}.` : 'No sheets could be read from it.'} Choose the workbook itself, not a copy saved in another format.`}
            className={compact ? 'mt-3' : undefined}
          />
        )}
        {busy === 'preview' && <Loading label="Reading and checking the workbook… a large one takes a minute." className={compact ? 'mt-3' : undefined} />}
        {error && <Banner tone="danger" icon={FileSpreadsheet} label="Import problem" title={error} className={compact ? 'mt-3' : undefined} actions={file?.adapter && busy === null ? <GlassButton size="sm" onClick={() => void check(file)}>Try again</GlassButton> : undefined} />}
      </Shell>

      {preview && (
        <Shell {...(compact ? { padding: 'md' as const } : { title: 'Check the report', subtitle: 'What the import would do. Nothing has changed yet.', actions: <GlassButton size="sm" icon={FileText} loading={busy === 'save'} disabled={busy !== null && busy !== 'save'} onClick={() => void save()} data-testid="import-save-report">Save the report…</GlassButton> })}>
          {compact && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium text-fg">Check the report</p>
              <GlassButton size="sm" variant="ghost" icon={FileText} loading={busy === 'save'} onClick={() => void save()}>
                Save the report…
              </GlassButton>
            </div>
          )}
          <ReportView report={preview.report} compact={compact} />
          <div className="hairline mt-5 flex flex-wrap items-center gap-3 border-t pt-5">
            {can.commit ? (
              <>
                <ReadOnlyNote what="import the workbook" className="basis-full" />
                <WriteButton variant="primary" icon={Upload} loading={busy === 'import'} disabled={busy !== null && busy !== 'import'} onClick={() => void commit()} data-testid="import-commit">
                  Import
                </WriteButton>
                <p className="text-[13px] leading-5 text-fg-muted">It all goes in, or none of it does: exactly what this report shows. It can be undone afterwards.</p>
              </>
            ) : (
              <p className="text-[13px] leading-5 text-fg-muted">A partner presses Import. Save the report and pass it on.</p>
            )}
          </div>
        </Shell>
      )}

      {done && (
        <GlassPanel tone="success" padding="md" role="status" data-testid="import-done">
          <p className="flex items-center gap-2 text-sm font-semibold text-fg">
            <CheckCircle2 size={17} aria-hidden className="text-success" />
            Imported
          </p>
          <p className="mt-1 text-[13px] leading-5 text-fg-muted">
            {n(done.totals.insert)} new records, {n(done.totals.update)} changed, {n(done.totals.link)} linked and {n(done.totals.unchanged)} already the same.
            {done.totals.conflicts > 0 && ` ${plural(done.totals.conflicts, 'value')} here ${done.totals.conflicts === 1 ? 'was' : 'were'} kept as ${done.totals.conflicts === 1 ? 'it was' : 'they were'}.`}
            {done.deadlines.added > 0 && ` ${plural(done.deadlines.added, 'deadline')} worked out from the registers for ${plural(done.deadlines.clients, 'client')}.`}
          </p>
        </GlassPanel>
      )}

      {file?.adapter && (done || (imported && preview && busy !== 'import')) && (
        <Shell {...(compact ? { padding: 'md' as const } : { title: 'The workbook’s passwords', subtitle: 'Loaded into the vault, after each client’s permission is on record; they go nowhere else and are never shown.' })}>
          {compact && (
            <p className="mb-3 flex items-center gap-2 text-sm font-medium text-fg">
              <ShieldCheck size={16} aria-hidden className="text-accent-text" />
              The workbook’s passwords
            </p>
          )}
          <ReadOnlyNote what="load the passwords or record permission" className="mb-3" />
          {unlinked > 0 && (
            <p className="mb-3 text-[13px] leading-5 text-fg-muted" data-testid="passwords-unlinked">
              {plural(unlinked, 'client')} in this workbook {unlinked === 1 ? 'isn’t' : 'aren’t'} linked here yet (new, or matched for the first time), so any logins of theirs may show as “No client matched” until the workbook is imported. After Import, preview the passwords again to load them.
            </p>
          )}
          {/* A new file or a commit starts the panel afresh, so it never shows another file's rows, or client matches from before the import. */}
          <PasswordsPanel key={done ? `${file.token}:${done.batchId}` : file.token} token={file.token} compact={compact} />
        </Shell>
      )}
    </div>
  )
}

function ChooseButton({ file, busy, onClick }: { file: ImportFileToken | null; busy: Busy; onClick: () => void }): JSX.Element {
  return (
    <GlassButton variant={file ? 'secondary' : 'primary'} icon={FileSpreadsheet} loading={busy === 'choose'} disabled={busy !== null && busy !== 'choose'} onClick={onClick} data-testid="import-choose">
      {file ? 'Choose another file…' : 'Choose the workbook…'}
    </GlassButton>
  )
}
