/**
 * One data issue, drawn: what it is and its kind, the record it concerns
 * with the way to put it right, its history, a note, and its status (open, in progress,
 * resolved, waived with a reason); above them, when it was opened from a
 * list of more than one, its place in the list with **Previous** and
 * **Next**; for an open choose-a-value issue, its two values with **Use the
 * workbook’s value** or **Use the rule’s date** (07_Onboarding_Corrections
 * §9 row 5). Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): what
 * it shows and does comes from useIssueDialog.ts through IssueDialog.tsx.
 * Owned by the aml domain.
 */
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, CircleCheck, ExternalLink, Replace, RotateCcw, Timer } from 'lucide-react'
import type { DataIssue } from '@shared/contracts/aml'
import { issueStatusChangeLabel } from '@shared/domain/aml'
import { Field, GlassButton, GlassModal, GlassPanel, Reference, TextArea } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDateTime } from '@renderer/lib/format'
import { Fact, IssueStatusBadge, SeverityBadge } from './kit'
import type { IssueDialogState, IssueValueFix } from './useIssueDialog'

export interface IssueDialogViewProps {
  issue: DataIssue
  onClose: () => void
  dialog: IssueDialogState
  /** The Waive… dialog, while it is open. */
  waiveDialog?: ReactNode
}

export function IssueDialogView({ issue: i, onClose, dialog: d, waiveDialog }: IssueDialogViewProps): JSX.Element {
  const pending = d.actions.pending
  const busy = d.busy
  return (
    <GlassModal
      open
      onClose={onClose}
      title={i.title}
      description={
        <span className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={i.severity} />
          <IssueStatusBadge status={i.status} />
          <span>{i.sourceLabel}</span>
        </span>
      }
      size="lg"
      footer={
        <>
          {i.target && (
            <GlassButton variant="secondary" icon={ExternalLink} onClick={d.goToTarget} className="mr-auto">
              {i.target.label}
            </GlassButton>
          )}
          {d.isOpen && i.status !== 'in_progress' && (
            <WriteButton variant="ghost" icon={Timer} loading={pending} disabled={busy} onClick={d.markInProgress}>
              Mark in progress
            </WriteButton>
          )}
          {d.isOpen && (
            <WriteButton variant="ghost" onClick={d.openWaive} disabled={busy}>
              Waive…
            </WriteButton>
          )}
          {d.isOpen ? (
            <WriteButton variant="primary" icon={CircleCheck} loading={pending} disabled={busy} onClick={d.markResolved} data-testid="issue-resolve">
              Mark resolved
            </WriteButton>
          ) : (
            <WriteButton variant="primary" icon={RotateCcw} loading={pending} disabled={busy} onClick={d.reopen} data-testid="issue-reopen">
              Reopen
            </WriteButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        {d.positionLabel && (
          <nav aria-label="The issues in the list" className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-fg-muted" data-print="hide">
            <span className="tabular" aria-live="polite" data-testid="issue-position">
              {d.positionLabel}
            </span>
            <span className="flex items-center gap-2">
              <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={!d.hasPrevious || busy} onClick={d.goPrevious} data-testid="issue-previous">
                Previous
              </GlassButton>
              <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={!d.hasNext || busy} onClick={d.goNext} data-testid="issue-next">
                Next
              </GlassButton>
            </span>
          </nav>
        )}
        <ReadOnlyNote what="change issues" />
        {i.detail && <p className="text-sm leading-6 text-fg">{i.detail}</p>}
        {d.fix && <ValueFix fix={d.fix} disabled={busy} />}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
          <Fact label="Kind" className="sm:col-span-2">
            {i.kindLabel}
          </Fact>
          <Fact label="Client">
            {i.client ? (
              <span className="flex items-center gap-2">
                <span>{i.client.name}</span>
                <Reference className="text-fg-muted">{i.client.code}</Reference>
              </span>
            ) : (
              <span className="text-fg-muted">The practice itself</span>
            )}
          </Fact>
          <Fact label="The record it concerns">
            {i.entityLabel ? (
              <>
                {i.entityLabel}
                {i.entityId && i.entity !== 'firm' ? <span className="text-fg-muted"> {i.entityId}</span> : null}
                {i.fieldLabel && <span className="block text-[13px] text-fg-muted">Field: {i.fieldLabel}</span>}
              </>
            ) : (
              <span className="text-fg-subtle">—</span>
            )}
          </Fact>
          <Fact label="First seen">{formatDateTime(i.firstSeenAt)}</Fact>
          <Fact label="Last seen">{formatDateTime(i.lastSeenAt)}</Fact>
          {i.statusBy && i.statusAt && (
            <Fact label={issueStatusChangeLabel(i.status)} className="sm:col-span-2">
              {formatDateTime(i.statusAt)} by {i.statusBy.name}
              {i.waivedReason && <span className="block text-[13px] text-fg-muted">Reason: {i.waivedReason}</span>}
            </Fact>
          )}
        </dl>
        <Field label="Note" optional hint="For whoever picks this up next: what was found, who was asked.">
          <div className="flex flex-col gap-2">
            <TextArea value={d.note} onChange={(e) => d.setNote(e.target.value)} rows={3} maxLength={2000} />
            {d.noteChanged && (
              <div className="flex justify-end gap-2">
                <GlassButton size="sm" variant="ghost" onClick={d.undoNote} disabled={d.savingNote}>
                  Undo
                </GlassButton>
                <WriteButton size="sm" variant="secondary" loading={d.savingNote} onClick={d.saveNote} data-testid="issue-save-note">
                  Save note
                </WriteButton>
              </div>
            )}
          </div>
        </Field>
      </div>
      {d.waiving && waiveDialog}
    </GlassModal>
  )
}

/** A choose-a-value issue's two values side by side, and the button that uses the other one. */
function ValueFix({ fix, disabled }: { fix: IssueValueFix; disabled: boolean }): JSX.Element {
  const shown = (value: string): ReactNode => (fix.references ? <Reference>{value}</Reference> : value)
  return (
    <GlassPanel as="section" tone="sunken" padding="sm" aria-label="The two values" data-testid="issue-values">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
        <Fact label={fix.kept.label}>{shown(fix.kept.value)}</Fact>
        <Fact label={fix.other.label}>{shown(fix.other.value)}</Fact>
      </dl>
      <div className="mt-3 flex justify-end">
        <WriteButton size="sm" variant="secondary" icon={Replace} loading={fix.applying} disabled={disabled} onClick={fix.apply} data-testid="issue-use-value">
          {fix.label}
        </WriteButton>
      </div>
    </GlassPanel>
  )
}
