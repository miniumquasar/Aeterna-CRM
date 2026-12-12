/**
 * The import itself, drawn: choose the workbook, the report to check, with
 * Leave out… under it (LeaveOutPanel), Import (a partner), what it did (with the sentence that nothing is lost and the
 * way to Import corrections, also under each line the report holds for
 * later), the workbook's passwords, and on a Mac a note while the battery is
 * low (P9.72m). Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useImportFlow(). Owned by the import domain.
 */
import { ArchiveRestore, BatteryLow, CheckCircle2, FileSpreadsheet, FileText, ShieldCheck, Upload } from 'lucide-react'
import type { ImportFileToken } from '@shared/contracts/import'
import { Banner } from '@renderer/components/system/Banner'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, GlassPanel, Loading } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { LeaveOutPanel } from './LeaveOutPanel'
import { PasswordsPanel } from './PasswordsPanel'
import { ReportView, n, sizeWords } from './kit'
import type { ImportFlowBusy, ImportFlowState } from './useImportFlow'

export interface ImportFlowViewProps extends ImportFlowState {
  /** What the person may do (from import.status). */
  can: { preview: boolean; commit: boolean }
  /** The wizard's version: tighter. */
  compact?: boolean
}

export function ImportFlowView({ can, compact = false, file, preview, done, assurance, busy, error, unlinked, showPasswords, passwordsKey, choose, retry, commit, save, openCorrections, leaveOut, batteryLow }: ImportFlowViewProps): JSX.Element {
  if (!can.preview) {
    return <QuietEmpty icon={FileSpreadsheet} title="A partner imports the master workbook" body="Only a partner can read the workbook, check its report and import it. Ask one if the practice’s records need bringing in." />
  }

  const Shell = compact ? GlassPanel : GlassCard
  return (
    <div className={compact ? 'flex flex-col gap-4' : 'flex flex-col gap-[var(--gap-section)]'}>
      <Shell
        {...(compact ? { padding: 'md' as const } : { title: file ? file.fileName : 'Choose the workbook', subtitle: file ? `${sizeWords(file.size)}${file.adapter ? ` · read as ${file.adapter.label}` : ''}` : 'The master client workbook (.xlsx). It stays where it is; the app only reads it.', actions: <ChooseButton file={file} busy={busy} onClick={choose} /> })}
      >
        {compact && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fg">{file ? file.fileName : 'Choose the workbook'}</p>
              <p className="text-[13px] leading-5 text-fg-muted">{file ? `${sizeWords(file.size)}${file.adapter ? ` · read as ${file.adapter.label}` : ''}` : 'The master client workbook (.xlsx). It stays where it is; the app only reads it.'}</p>
            </div>
            <ChooseButton file={file} busy={busy} onClick={choose} />
          </div>
        )}
        {batteryLow && !done && (
          <p role="note" className={`flex items-center gap-2 text-[13px] leading-5 text-fg-muted${compact ? ' mt-3' : ''}`}>
            <BatteryLow size={16} strokeWidth={1.8} className="shrink-0 text-warning" aria-hidden />
            Your Mac’s battery is low. Connect the charger before a long import.
          </p>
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
        {error && <Banner tone="danger" icon={FileSpreadsheet} label="Import problem" title={error} className={compact ? 'mt-3' : undefined} actions={file?.adapter && busy === null ? <GlassButton size="sm" onClick={retry}>Try again</GlassButton> : undefined} />}
      </Shell>

      {preview && (
        <Shell {...(compact ? { padding: 'md' as const } : { title: 'Check the report', subtitle: 'What the import would do. Nothing has changed yet.', actions: <GlassButton size="sm" icon={FileText} loading={busy === 'save'} disabled={busy !== null && busy !== 'save'} onClick={save} data-testid="import-save-report">Save the report…</GlassButton> })}>
          {compact && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium text-fg">Check the report</p>
              <GlassButton size="sm" variant="ghost" icon={FileText} loading={busy === 'save'} onClick={save}>
                Save the report…
              </GlassButton>
            </div>
          )}
          {/* The wizard draws in place of the app, so its report has no way to Import corrections either. */}
          <ReportView
            report={preview.report}
            compact={compact}
            heldAction={
              compact
                ? undefined
                : (x) => (
                    <GlassButton size="sm" variant="ghost" icon={ArchiveRestore} onClick={openCorrections} aria-label={`Open Import corrections for ${x.what}`} data-testid="import-report-held-corrections">
                      Open Import corrections
                    </GlassButton>
                  )
            }
          />
          {leaveOut && <LeaveOutPanel {...leaveOut} busy={busy} />}
          <div className="hairline mt-5 flex flex-wrap items-center gap-3 border-t pt-5">
            {can.commit ? (
              <>
                <ReadOnlyNote what="import the workbook" className="basis-full" />
                <WriteButton variant="primary" icon={Upload} loading={busy === 'import'} disabled={busy !== null && busy !== 'import'} onClick={commit} data-testid="import-commit">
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
          {assurance && (
            <p className="mt-2 max-w-3xl text-[13px] leading-5 text-fg-muted" data-testid="import-done-assurance">
              {assurance}
            </p>
          )}
          {/* The wizard draws in place of the app, so it has no way there; Settings → Import has one once it is done. */}
          {!compact && (
            <div className="mt-3">
              <GlassButton size="sm" icon={ArchiveRestore} onClick={openCorrections} data-testid="import-done-corrections">
                Open Import corrections
              </GlassButton>
            </div>
          )}
        </GlassPanel>
      )}

      {file && showPasswords && (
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
          <PasswordsPanel key={passwordsKey} token={file.token} compact={compact} />
        </Shell>
      )}
    </div>
  )
}

function ChooseButton({ file, busy, onClick }: { file: ImportFileToken | null; busy: ImportFlowBusy; onClick: () => void }): JSX.Element {
  return (
    <GlassButton variant={file ? 'secondary' : 'primary'} icon={FileSpreadsheet} loading={busy === 'choose'} disabled={busy !== null && busy !== 'choose'} onClick={onClick} data-testid="import-choose">
      {file ? 'Choose another file…' : 'Choose the workbook…'}
    </GlassButton>
  )
}
