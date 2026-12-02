/**
 * Communications → Templates: the practice's templates with their merge
 * fields. Everyone sees them; partners and managers add, change and delete
 * their own, and reset a built-in one to its original wording. A template
 * is previewed as it would read for a chosen client. Owned by the comms domain.
 */
import { useRef, useState } from 'react'
import { Eye, FileText, Plus, RotateCcw } from 'lucide-react'
import type { EmailTemplate, TemplateChannel } from '@shared/contracts/comms'
import { COMMS_LIMITS, TEMPLATE_CHANNELS, TEMPLATE_CHANNEL_LABELS, templateKeyFrom, templateKeyProblem, unfilled } from '@shared/domain/comms'
import { roleAtLeast } from '@shared/domain/roles'
import { EmptyState, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, GlassTable, Loading, LoadProblem, Segmented, TextArea, TextInput, toast, useConfirm, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { formatDate } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { PersonChip, refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, CommsFormDialog, MergeFieldPicker, Pair, Sub, insertAt } from './kit'

export default function TemplatesTab(): JSX.Element {
  const actor = useActor()
  const canChange = roleAtLeast(actor?.role, 'manager')
  const q = useApiQuery('templates.list', undefined)
  const [open, setOpen] = useState<{ template: EmailTemplate | null } | null>(null)
  if (q.isError) return <LoadProblem title="The templates couldn’t be loaded" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
  if (!q.data) return <Loading label="Loading the templates…" />
  const rows = q.data
  const columns: Array<Column<EmailTemplate>> = [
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
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">Templates start an email or WhatsApp message. Fields like {'{client_name}'} are filled from the client’s record when you write; anything in brackets is left for you.</p>
        {canChange && (
          <WriteButton variant="primary" icon={Plus} onClick={() => setOpen({ template: null })} data-testid="template-new">
            New template
          </WriteButton>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={FileText} title="No templates yet" body={canChange ? 'Add one, or reset the built-in templates from Settings.' : 'A manager or partner adds the practice’s templates.'} />
      ) : (
        <GlassTable caption="Templates" columns={columns} rows={rows} rowKey={(t) => t.id} onRowClick={(t) => setOpen({ template: t })} rowLabel={(t) => `Open the template “${t.name}”`} initialSort={{ columnId: 'name', direction: 'asc' }} />
      )}
      {open && <TemplateDialog template={open.template} canChange={canChange} onClose={() => setOpen(null)} />}
    </div>
  )
}

export function TemplateDialog({ template, canChange, onClose }: { template: EmailTemplate | null; canChange: boolean; onClose: () => void }): JSX.Element {
  const confirm = useConfirm()
  const [name, setName] = useState(template?.name ?? '')
  const [key, setKey] = useState(template?.key ?? '')
  const [keyTouched, setKeyTouched] = useState(false)
  const [channel, setChannel] = useState<TemplateChannel>(template?.channel ?? 'both')
  const [subject, setSubject] = useState(template?.subject ?? '')
  const [body, setBody] = useState(template?.body ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [previewFor, setPreviewFor] = useState<{ id: number; name: string; code: string } | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const save = useApiMutation('templates.save', { invalidates: COMMS_QUERIES })
  const remove = useApiMutation('templates.delete', { invalidates: COMMS_QUERIES })
  const reset = useApiMutation('templates.reset', { invalidates: COMMS_QUERIES })
  const debounced = useDebounced({ subject, body }, 300)
  const preview = useApiQuery('templates.merge', { clientId: previewFor?.id ?? null, subject: debounced.subject, body: debounced.body }, { enabled: previewing })

  const readOnly = !canChange
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && ['name', 'key', 'subject', 'body', 'channel'].includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const insert = (text: string): void => {
    const el = bodyRef.current
    const next = insertAt(body, el?.selectionStart ?? body.length, el?.selectionEnd ?? body.length, text)
    setBody(next.value)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next.cursor, next.cursor)
    })
  }
  const submit = (): void => {
    setProblem(null)
    if (!name.trim()) return setErrors({ name: 'Give the template a name.' })
    if (!body.trim()) return setErrors({ body: 'Write the message the template starts with.' })
    if (!template) {
      const problem = templateKeyProblem(key)
      if (problem) return setErrors({ key: problem })
    }
    save.mutate(template ? { id: template.id, values: { name: name.trim(), channel, subject: subject.trim(), body } } : { values: { key, name: name.trim(), channel, subject: subject.trim(), body } }, {
      onSuccess: (t) => {
        toast.success(template ? 'Template saved' : 'Template added', { description: t.name })
        onClose()
      },
      onError: fail
    })
  }
  const del = async (): Promise<void> => {
    if (!template) return
    if (!(await confirm({ title: `Delete the template “${template.name}”?`, body: 'Messages already sent with it are kept in the conversations. This can’t be undone.', confirmLabel: 'Delete template', tone: 'danger' }))) return
    remove.mutate({ id: template.id }, { onSuccess: () => (toast.success('Template deleted', { description: template.name }), onClose()), onError: fail })
  }
  const doReset = async (): Promise<void> => {
    if (!template) return
    if (!(await confirm({ title: `Reset “${template.name}” to its original wording?`, body: 'Your changes to its name, subject and message go.', confirmLabel: 'Reset template' }))) return
    reset.mutate({ key: template.key }, { onSuccess: () => (toast.success('Template reset', { description: template.name }), onClose()), onError: fail })
  }
  const blanks = unfilled(`${subject}\n${body}`)

  const fields = (
    <>
      <Pair>
        <Field label="Name" required error={errors.name ?? null}>
          <TextInput
            value={name}
            maxLength={COMMS_LIMITS.templateName}
            readOnly={readOnly}
            autoFocus={!readOnly}
            onChange={(e) => {
              setName(e.target.value)
              if (!template && !keyTouched) setKey(templateKeyFrom(e.target.value))
              clear('name')
            }}
            data-testid="template-name"
          />
        </Field>
        <Field label="Key" hint={template ? 'Fixed once made: it names the template in records.' : 'Letters, digits and underscores; made from the name.'} error={errors.key ?? null}>
          <TextInput
            value={key}
            readOnly={readOnly || !!template}
            className="ref-figures"
            onChange={(e) => {
              setKey(e.target.value)
              setKeyTouched(true)
              clear('key')
            }}
          />
        </Field>
      </Pair>
      <Field label="Used for">
        <Segmented size="sm" label="Used for" value={channel} onChange={readOnly ? () => undefined : setChannel} options={TEMPLATE_CHANNELS.map((c) => ({ value: c, label: TEMPLATE_CHANNEL_LABELS[c] }))} />
      </Field>
      <Field label="Subject" optional={channel === 'whatsapp'} hint={channel === 'whatsapp' ? 'WhatsApp messages have no subject.' : undefined} error={errors.subject ?? null}>
        <TextInput value={subject} maxLength={COMMS_LIMITS.subject} readOnly={readOnly} onChange={(e) => setSubject(e.target.value)} data-testid="template-subject" />
      </Field>
      <Field label="Message" required error={errors.body ?? null}>
        <TextArea ref={bodyRef} value={body} rows={12} maxLength={COMMS_LIMITS.templateBody} readOnly={readOnly} onChange={(e) => setBody(e.target.value)} data-testid="template-body" />
        {!readOnly && (
          <div className="flex flex-wrap items-center justify-between gap-2" data-print="hide">
            <MergeFieldPicker onInsert={insert} className="w-64" />
            <span className="text-xs text-fg-muted">{blanks.length ? `Fields and blanks: ${blanks.join(', ')}` : 'No fields yet'}</span>
          </div>
        )}
      </Field>
      <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-3" aria-label="Preview">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-fg">Preview</p>
          <GlassButton size="sm" variant="ghost" icon={Eye} onClick={() => setPreviewing((v) => !v)} aria-expanded={previewing}>
            {previewing ? 'Hide the preview' : 'Preview as a client would read it'}
          </GlassButton>
        </div>
        {previewing && (
          <>
            <ClientPicker label="Preview for" value={previewFor} onChange={setPreviewFor} />
            {preview.isError ? (
              <LoadProblem size="sm" title="The preview couldn’t be made" error={preview.error} onRetry={() => void preview.refetch()} />
            ) : preview.data ? (
              <div className="rounded-xl bg-surface px-4 py-3 text-sm leading-6 text-fg">
                {preview.data.subject && <p className="font-medium">{preview.data.subject}</p>}
                <p className="mt-1 whitespace-pre-line">{preview.data.body}</p>
                {preview.data.unfilled.length > 0 && (
                  <p className="mt-2 text-xs text-warning">
                    Still to fill in when writing: {preview.data.unfilled.join(', ')}
                    {!previewFor && ' (choose a client above to fill the client’s fields)'}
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
      saving={save.isPending}
      onSave={submit}
      onRemove={template && !template.builtIn ? () => void del() : undefined}
      removeLabel="Delete"
      removing={remove.isPending}
      problem={problem}
      what="change templates"
      testId="template-save"
      secondary={
        template?.builtIn && template.changed ? (
          <WriteButton variant="ghost" icon={RotateCcw} loading={reset.isPending} onClick={() => void doReset()}>
            Reset to original
          </WriteButton>
        ) : undefined
      }
    >
      {fields}
    </CommsFormDialog>
  )
}
