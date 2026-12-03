/**
 * Communications → Templates: state and actions for TemplatesTabView.tsx,
 * which draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * comms domain.
 *
 * useTemplatesTab() holds the list:
 *  - `templates.list`: the practice's templates, with a problem and Try again
 *    while they can't be loaded;
 *  - whether the person signed in can change them (a manager or a partner),
 *    and which template is open (or a new one).
 *
 * useTemplateDialog(template, canChange, onClose) holds one template, opened
 * or new:
 *  - its name (which makes the key of a new template until the key is typed),
 *    key, channel, subject and message as typed, with the dialog's own checks
 *    (a name, a message, and a key that fits for a new one) and main's refusal
 *    put by the field it names, or above the form;
 *  - a merge field put into the message where the cursor is;
 *  - `templates.save` (Save, or Add template), `templates.delete` (Delete,
 *    for the practice's own, after asking) and `templates.reset` (Reset to
 *    original, for a changed built-in one, after asking), each with its toast
 *    and closing the dialog, all invalidating through COMMS_QUERIES;
 *  - `templates.merge`: the preview as a chosen client would read it, made
 *    from the subject and message as typed (a moment after typing stops),
 *    only while the preview is shown.
 *
 * The dialog is drawn only while it is open, so what was typed starts afresh
 * each time.
 *
 *   const s = useTemplatesTab()
 *   <TemplatesTabView templates={…} canChange={s.canChange} onNew={s.openNew} onOpen={s.openTemplate}>…</TemplatesTabView>
 *   const d = useTemplateDialog(template, canChange, onClose)
 *   <TemplateDialogView {...d} />
 */
import { useRef, useState, type RefObject } from 'react'
import type { EmailTemplate, MergeResult, TemplateChannel } from '@shared/contracts/comms'
import { templateKeyFrom, templateKeyProblem, unfilled } from '@shared/domain/comms'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, insertAt } from './kit'

/** The fields main may name in a refusal; any other refusal goes above the form. */
const TEMPLATE_FIELDS: readonly string[] = ['name', 'key', 'subject', 'body', 'channel']

/** A client the preview is filled from. */
export interface PreviewClient {
  id: number
  name: string
  code: string
}

export interface TemplatesTabState {
  /** A manager or a partner: they add, change, delete and reset templates. */
  canChange: boolean
  /** The practice's templates, or null until they come. */
  templates: EmailTemplate[] | null
  /** The templates couldn't be loaded. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The template open in the dialog (null for a new one), or null while none is. */
  open: { template: EmailTemplate | null } | null
  /** Open the dialog for a new template. */
  openNew: () => void
  /** Open a template from the list. */
  openTemplate: (template: EmailTemplate) => void
  /** Close the dialog. */
  close: () => void
}

export function useTemplatesTab(): TemplatesTabState {
  const actor = useActor()
  const canChange = roleAtLeast(actor?.role, 'manager')
  const q = useApiQuery('templates.list', undefined)
  const [open, setOpen] = useState<{ template: EmailTemplate | null } | null>(null)
  return {
    canChange,
    templates: q.data ?? null,
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    open,
    openNew: () => setOpen({ template: null }),
    openTemplate: (template) => setOpen({ template }),
    close: () => setOpen(null)
  }
}

export interface TemplateDialogState {
  /** The template opened, or null for a new one. */
  template: EmailTemplate | null
  /** Only a manager or a partner may change it: the fields are shown, not typed in. */
  readOnly: boolean
  onClose: () => void
  name: string
  /** Typing the name makes a new template's key, until the key itself is typed. */
  changeName: (name: string) => void
  key: string
  changeKey: (key: string) => void
  channel: TemplateChannel
  /** Ignored while the template is read-only. */
  chooseChannel: (channel: TemplateChannel) => void
  subject: string
  setSubject: (subject: string) => void
  body: string
  setBody: (body: string) => void
  /** The message's box, so a merge field goes in where the cursor is. */
  bodyRef: RefObject<HTMLTextAreaElement>
  /** Put a merge field into the message at the cursor. */
  insert: (text: string) => void
  /** The fields and blanks the subject and message hold, in order. */
  blanks: string[]
  /** A check or refusal by field (`name`, `key`, `subject`, `body`, `channel`). */
  errors: Record<string, string>
  /** A refusal that belongs to no field, shown above the form. */
  problem: string | null
  /** The preview is shown. */
  previewing: boolean
  togglePreview: () => void
  /** The client the preview is filled from, or null for none. */
  previewFor: PreviewClient | null
  setPreviewFor: (client: PreviewClient | null) => void
  /** The preview, once made. */
  preview: MergeResult | null
  /** The preview couldn't be made. */
  previewProblem: { error: ApiCallError; retry: () => void } | null
  /** Save, or Add template for a new one: checked first, closing once saved. */
  submit: () => void
  saving: boolean
  /** Delete, after asking: only for the practice's own templates (null otherwise). */
  remove: (() => void) | null
  removing: boolean
  /** Reset to the original wording, after asking: only for a changed built-in template (null otherwise). */
  reset: (() => void) | null
  resetting: boolean
}

export function useTemplateDialog(template: EmailTemplate | null, canChange: boolean, onClose: () => void): TemplateDialogState {
  const confirm = useConfirm()
  const [name, setName] = useState(template?.name ?? '')
  const [key, setKey] = useState(template?.key ?? '')
  const [keyTouched, setKeyTouched] = useState(false)
  const [channel, setChannel] = useState<TemplateChannel>(template?.channel ?? 'both')
  const [subject, setSubject] = useState(template?.subject ?? '')
  const [body, setBody] = useState(template?.body ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [previewFor, setPreviewFor] = useState<PreviewClient | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const save = useApiMutation('templates.save', { invalidates: COMMS_QUERIES })
  const del = useApiMutation('templates.delete', { invalidates: COMMS_QUERIES })
  const restore = useApiMutation('templates.reset', { invalidates: COMMS_QUERIES })
  const debounced = useDebounced({ subject, body }, 300)
  const preview = useApiQuery('templates.merge', { clientId: previewFor?.id ?? null, subject: debounced.subject, body: debounced.body }, { enabled: previewing })

  const readOnly = !canChange
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && TEMPLATE_FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const changeName = (value: string): void => {
    setName(value)
    if (!template && !keyTouched) setKey(templateKeyFrom(value))
    clear('name')
  }
  const changeKey = (value: string): void => {
    setKey(value)
    setKeyTouched(true)
    clear('key')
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
  const remove = async (t: EmailTemplate): Promise<void> => {
    if (!(await confirm({ title: `Delete the template “${t.name}”?`, body: 'Messages already sent with it are kept in the conversations. This can’t be undone.', confirmLabel: 'Delete template', tone: 'danger' }))) return
    del.mutate({ id: t.id }, { onSuccess: () => (toast.success('Template deleted', { description: t.name }), onClose()), onError: fail })
  }
  const reset = async (t: EmailTemplate): Promise<void> => {
    if (!(await confirm({ title: `Reset “${t.name}” to its original wording?`, body: 'Your changes to its name, subject and message go.', confirmLabel: 'Reset template' }))) return
    restore.mutate({ key: t.key }, { onSuccess: () => (toast.success('Template reset', { description: t.name }), onClose()), onError: fail })
  }

  return {
    template,
    readOnly,
    onClose,
    name,
    changeName,
    key,
    changeKey,
    channel,
    chooseChannel: (c) => {
      if (!readOnly) setChannel(c)
    },
    subject,
    setSubject,
    body,
    setBody,
    bodyRef,
    insert,
    blanks: unfilled(`${subject}\n${body}`),
    errors,
    problem,
    previewing,
    togglePreview: () => setPreviewing((v) => !v),
    previewFor,
    setPreviewFor,
    preview: preview.data ?? null,
    previewProblem: preview.isError ? { error: preview.error, retry: () => void preview.refetch() } : null,
    submit,
    saving: save.isPending,
    remove: template && !template.builtIn ? () => void remove(template) : null,
    removing: del.isPending,
    reset: template?.builtIn && template.changed ? () => void reset(template) : null,
    resetting: restore.isPending
  }
}
