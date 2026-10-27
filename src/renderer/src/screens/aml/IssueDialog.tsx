/**
 * One data issue: what it is, the record it concerns with the way to put it
 * right, its history, a note, and its status (open, in progress, resolved,
 * waived with a reason). Owned by the aml domain.
 */
import { useState } from 'react'
import { CircleCheck, ExternalLink, RotateCcw, Timer } from 'lucide-react'
import type { DataIssue } from '@shared/contracts/aml'
import { Field, GlassButton, GlassModal, Reference, TextArea, toast } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatDateTime } from '@renderer/lib/format'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { WaiveDialog, useIssueActions } from './IssuesTable'
import { Fact, ISSUE_QUERIES, IssueStatusBadge, SeverityBadge } from './kit'

export function IssueDialog({ issue: i, onClose }: { issue: DataIssue; onClose: () => void }): JSX.Element {
  const actions = useIssueActions()
  const [note, setNote] = useState(i.note ?? '')
  const [waiving, setWaiving] = useState(false)
  const saveNote = useApiMutation('issues.setNote', { invalidates: ISSUE_QUERIES })
  const noteChanged = (note.trim() || null) !== (i.note ?? null)
  const open = i.status === 'open' || i.status === 'in_progress'
  const goTo = (): void => {
    if (!i.target) return
    onClose()
    navigate(i.target.route as RouteId, i.target.params)
  }
  const set = (status: 'open' | 'in_progress' | 'resolved'): void => actions.setStatus([i.id], status, null, onClose)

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
            <GlassButton variant="secondary" icon={ExternalLink} onClick={goTo} className="mr-auto">
              {i.target.label}
            </GlassButton>
          )}
          {open && i.status !== 'in_progress' && (
            <WriteButton variant="ghost" icon={Timer} loading={actions.pending} onClick={() => set('in_progress')}>
              Mark in progress
            </WriteButton>
          )}
          {open && (
            <WriteButton variant="ghost" onClick={() => setWaiving(true)} disabled={actions.pending}>
              Waive…
            </WriteButton>
          )}
          {open ? (
            <WriteButton variant="primary" icon={CircleCheck} loading={actions.pending} onClick={() => set('resolved')} data-testid="issue-resolve">
              Mark resolved
            </WriteButton>
          ) : (
            <WriteButton variant="primary" icon={RotateCcw} loading={actions.pending} onClick={() => set('open')} data-testid="issue-reopen">
              Reopen
            </WriteButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <ReadOnlyNote what="change issues" />
        {i.detail && <p className="text-sm leading-6 text-fg">{i.detail}</p>}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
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
            <Fact label={i.status === 'resolved' ? 'Resolved' : i.status === 'waived' ? 'Waived' : i.status === 'in_progress' ? 'Picked up' : 'Reopened'} className="sm:col-span-2">
              {formatDateTime(i.statusAt)} by {i.statusBy.name}
              {i.waivedReason && <span className="block text-[13px] text-fg-muted">Reason: {i.waivedReason}</span>}
            </Fact>
          )}
        </dl>
        <Field label="Note" optional hint="For whoever picks this up next: what was found, who was asked.">
          <div className="flex flex-col gap-2">
            <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} />
            {noteChanged && (
              <div className="flex justify-end gap-2">
                <GlassButton size="sm" variant="ghost" onClick={() => setNote(i.note ?? '')} disabled={saveNote.isPending}>
                  Undo
                </GlassButton>
                <WriteButton
                  size="sm"
                  variant="secondary"
                  loading={saveNote.isPending}
                  onClick={() =>
                    saveNote.mutate(
                      { id: i.id, note: note.trim() || null },
                      { onSuccess: () => toast.success('Note saved'), onError: (e) => toast.error('The note couldn’t be saved', { description: errorMessage(e) }) }
                    )
                  }
                  data-testid="issue-save-note"
                >
                  Save note
                </WriteButton>
              </div>
            )}
          </div>
        </Field>
      </div>
      {waiving && <WaiveDialog count={1} pending={actions.pending} onClose={() => setWaiving(false)} onWaive={(reason) => actions.setStatus([i.id], 'waived', reason, onClose)} />}
    </GlassModal>
  )
}
