/**
 * Communications → Templates, drawn: the line on what templates do, New
 * template for a manager or partner, and the templates' table (name and
 * subject, what it is used for, its fields, built-in or the practice's own,
 * and when and by whom it was last changed), or the empty state; and one
 * template's dialog: its name, key, channel, subject and message with the
 * merge field picker and the fields and blanks it holds, and the preview as
 * a chosen client would read it. A manager or partner saves, deletes the
 * practice's own or resets a changed built-in one; anyone else sees it read
 * only. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useTemplatesTab() and
 * useTemplateDialog(). Owned by the comms domain.
 */
import type { ReactNode } from 'react'
import { Eye, FileText, Plus, RotateCcw } from 'lucide-react'
import type { EmailTemplate } from '@shared/contracts/comms'
import { COMMS_LIMITS, TEMPLATE_CHANNELS, TEMPLATE_CHANNEL_LABELS } from '@shared/domain/comms'
import { EmptyState, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, GlassTable, Loading, LoadProblem, Segmented, TextArea, TextInput, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { CommsFormDialog, MergeFieldPicker, Pair, Sub } from './kit'
import type { TemplateDialogState } from './useTemplatesTab'

const COLUMNS: Array<Column<EmailTemplate>> = [
  {
    id: 'name',
    header: 'Template',
    sortValue: (t) => t.name,
    cell: (t) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{t.name}</span>
        <Sub>{t.subject || 'No subject (WhatsApp)'}</Sub>
      </span>
    )
  },
  { id: 'channel', header: 'Used for', width: '11rem', hideBelow: 'md', sortValue: (t) => t.channel, cell: (t) => <span className="text-fg-muted">{TEMPLATE_CHANNEL_LABELS[t.channel]}</span> },
  { id: 'fields', header: 'Fields', width: '6rem', align: 'end', hideBelow: 'lg', sortValue: (t) => t.placeholders.length, cell: (t) => <span className="tabular text-fg-muted">{t.placeholders.length}</span> },
  {
    id: 'standing',
    header: 'Standing',
    width: '9rem',
    sortValue: (t) => (t.builtIn ? (t.changed ? 1 : 0) : 2),
    cell: (t) => (
      <GlassBadge tone={t.builtIn ? (t.changed ? 'warning' : 'neutral') : 'accent'} dot size="sm">
        {t.builtIn ? (t.changed ? 'Built-in, changed' : 'Built-in') : 'The practice’s own'}
      </GlassBadge>
    )
  },
  {
    id: 'updated',
    header: 'Last changed',
    width: '13rem',
    hideBelow: 'lg',
    sortValue: (t) => t.updatedAt,
    cell: (t) => (
      <span className="block min-w-0">
        <span className="tabular block text-fg">{formatDate(t.updatedAt.slice(0, 10))}</span>
        {t.updatedBy && <PersonChip person={t.updatedBy} />}
      </span>
    )
  }
]

export interface TemplatesTabViewProps {
  /** The practice's templates, as loaded. */
  templates: EmailTemplate[]
  /** A manager or a partner: New template is offered. */
  canChange: boolean
  onNew: () => void
  onOpen: (template: EmailTemplate) => void
  /** The open template's dialog, if one is open. */
  children?: ReactNode
}

export function TemplatesTabView({ templates, canChange, onNew, onOpen, children }: TemplatesTabViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">Templates start an email or WhatsApp message. Fields like {'{client_name}'} are filled from the client’s record when you write; anything in brackets is left for you.</p>
        {canChange && (
          <WriteButton variant="primary" icon={Plus} onClick={onNew} data-testid="template-new">
            New template
          </WriteButton>
        )}
      </div>
      {templates.length === 0 ? (
        <EmptyState icon={FileText} title="No templates yet" body={canChange ? 'Add one, or reset the built-in templates from Settings.' : 'A manager or partner adds the practice’s templates.'} />
      ) : (
        <GlassTable caption="Templates" columns={COLUMNS} rows={templates} rowKey={(t) => t.id} onRowClick={onOpen} rowLabel={(t) => `Open the template “${t.name}”`} initialSort={{ columnId: 'name', direction: 'asc' }} />
      )}
      {children}
    </div>
  )
}

export function TemplateDialogView({ bodyRef, ...s }: TemplateDialogState): JSX.Element {
  const { template, readOnly, onClose } = s
  const fields = <TemplateFieldsView {...s} bodyRef={bodyRef} />
  if (readOnly) {
    return (
      <GlassModal
        open
        onClose={onClose}
        title={template?.name ?? 'Template'}
        description="Only a manager or a partner can change the practice’s templates."
        size="lg"
        footer={
          <GlassButton variant="primary" onClick={onClose}>
            Close
          </GlassButton>
        }
      >
        <div className="flex flex-col gap-4 pt-1">{fields}</div>
      </GlassModal>
    )
  }
  return (
    <CommsFormDialog
      open
      onClose={onClose}
      title={template ? template.name : 'New template'}
      description={template?.builtIn ? 'A built-in template: it can be reset to its original wording, not deleted.' : undefined}
      size="lg"
      saveLabel={template ? 'Save' : 'Add template'}
      saving={s.saving}
      onSave={s.submit}
      onRemove={s.remove ?? undefined}
      removeLabel="Delete"
      removing={s.removing}
      problem={s.problem}
      what="change templates"
      testId="template-save"
      secondary={
        s.reset ? (
          <WriteButton variant="ghost" icon={RotateCcw} loading={s.resetting} onClick={s.reset}>
            Reset to original
          </WriteButton>
        ) : undefined
      }
    >
      {fields}
    </CommsFormDialog>
  )
}

/** The template's fields and its preview, the same in both dialogs. */
function TemplateFieldsView({ bodyRef, ...s }: TemplateDialogState): JSX.Element {
  const { template, readOnly, errors } = s
  return (
    <>
      <Pair>
        <Field label="Name" required error={errors.name ?? null}>
          <TextInput value={s.name} maxLength={COMMS_LIMITS.templateName} readOnly={readOnly} data-autofocus={!readOnly} onChange={(e) => s.changeName(e.target.value)} data-testid="template-name" />
        </Field>
        <Field label="Key" hint={template ? 'Fixed once made: it names the template in records.' : 'Letters, digits and underscores; made from the name.'} error={errors.key ?? null}>
          <TextInput value={s.key} readOnly={readOnly || !!template} className="ref-figures" onChange={(e) => s.changeKey(e.target.value)} />
        </Field>
      </Pair>
      <Field label="Used for">
        <Segmented size="sm" label="Used for" value={s.channel} onChange={s.chooseChannel} options={TEMPLATE_CHANNELS.map((c) => ({ value: c, label: TEMPLATE_CHANNEL_LABELS[c] }))} />
      </Field>
      <Field label="Subject" optional={s.channel === 'whatsapp'} hint={s.channel === 'whatsapp' ? 'WhatsApp messages have no subject.' : undefined} error={errors.subject ?? null}>
        <TextInput value={s.subject} maxLength={COMMS_LIMITS.subject} readOnly={readOnly} onChange={(e) => s.setSubject(e.target.value)} data-testid="template-subject" />
      </Field>
      <Field label="Message" required error={errors.body ?? null}>
        <TextArea ref={bodyRef} value={s.body} rows={12} maxLength={COMMS_LIMITS.templateBody} readOnly={readOnly} onChange={(e) => s.setBody(e.target.value)} data-testid="template-body" />
        {!readOnly && (
          <div className="flex flex-wrap items-center justify-between gap-2" data-print="hide">
            <MergeFieldPicker onInsert={s.insert} className="w-64" />
            <span className="text-xs text-fg-muted">{s.blanks.length ? `Fields and blanks: ${s.blanks.join(', ')}` : 'No fields yet'}</span>
          </div>
        )}
      </Field>
      <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-3" aria-label="Preview">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-fg">Preview</p>
          <GlassButton size="sm" variant="ghost" icon={Eye} onClick={s.togglePreview} aria-expanded={s.previewing}>
            {s.previewing ? 'Hide the preview' : 'Preview as a client would read it'}
          </GlassButton>
        </div>
        {s.previewing && (
          <>
            <ClientPicker label="Preview for" value={s.previewFor} onChange={s.setPreviewFor} />
            {s.previewProblem ? (
              <LoadProblem size="sm" title="The preview couldn’t be made" error={s.previewProblem.error} onRetry={s.previewProblem.retry} />
            ) : s.preview ? (
              <div className="rounded-xl bg-surface px-4 py-3 text-sm leading-6 text-fg">
                {s.preview.subject && <p className="font-medium">{s.preview.subject}</p>}
                <p className="mt-1 whitespace-pre-line">{s.preview.body}</p>
                {s.preview.unfilled.length > 0 && (
                  <p className="mt-2 text-xs text-warning">
                    Still to fill in when writing: {s.preview.unfilled.join(', ')}
                    {!s.previewFor && ' (choose a client above to fill the client’s fields)'}
                  </p>
                )}
              </div>
            ) : (
              <Loading size="sm" label="Making the preview…" />
            )}
          </>
        )}
      </GlassPanel>
    </>
  )
}
