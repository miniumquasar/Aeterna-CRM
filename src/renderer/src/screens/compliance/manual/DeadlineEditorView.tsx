/**
 * The deadline editor, drawn (07 §36.6; OD-46 part 4): Add a deadline on the
 * client file's Deadlines tab, and the form for a deadline added or changed
 * by hand: the kind, an *other* deadline's title, the tax year or the period,
 * the due date (a past one is allowed and said to be overdue), why, and, for
 * a manager or partner, who it is with. Changing a deadline the rules or the
 * workbook worked out shows only its due date and the reason. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useDeadlineEditor(). Owned by the compliance domain.
 */
import { Check, Plus, TriangleAlert } from 'lucide-react'
import { DEADLINE_KINDS, DEADLINE_KIND_INFO } from '@shared/domain/deadlines'
import { DateInput, Field, GlassButton, GlassModal, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import type { DeadlineEditorState } from './useDeadlineEditor'

const KIND_OPTIONS = DEADLINE_KINDS.map((k) => ({ value: k, label: DEADLINE_KIND_INFO[k].label }))

export function DeadlineEditorView(s: DeadlineEditorState): JSX.Element | null {
  if (!s.available && !s.open) return null
  return (
    <>
      {s.available && (
        <div className="flex justify-end" data-print="hide">
          <WriteButton size="sm" icon={Plus} onClick={s.startAdd} data-testid="deadline-add">
            Add a deadline
          </WriteButton>
        </div>
      )}
      {s.open && <EditorModal {...s} />}
    </>
  )
}

function EditorModal(s: DeadlineEditorState): JSX.Element {
  const d = s.editing
  const title = s.mode === 'add' ? 'Add a deadline' : s.dateOnly ? `Change the due date: ${d?.kindLabel ?? ''}` : `Change: ${d?.kindLabel ?? ''}`
  const description = d
    ? s.dateOnly
      ? `${d.period} · the date worked out is ${formatDate(d.dueDate)}. The new date is kept until the override is undone.`
      : d.period
    : 'A deadline the rules don’t work out, or one they would make later. If the rules give the same one, it is kept as theirs.'
  return (
    <GlassModal
      open
      onClose={s.dismiss}
      title={title}
      description={description}
      size="md"
      closeOnBackdrop={false}
      onSubmit={s.submit}
      footer={
        <>
          <GlassButton variant="ghost" onClick={s.dismiss} disabled={s.saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" icon={Check} loading={s.saving} aria-describedby={s.problem ? s.problemId : undefined} data-testid="deadline-editor-save">
            {s.mode === 'add' ? 'Add the deadline' : 'Save the change'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={s.mode === 'add' ? 'add deadlines' : 'change deadlines'} />
        {!s.dateOnly && (
          <>
            {s.mode === 'add' && (
              <Field label="Kind" required error={s.errors.kind ?? null}>
                <Select value={s.kind} onChange={s.setKind} options={KIND_OPTIONS} data-autofocus />
              </Field>
            )}
            {s.kind === 'other' && (
              <Field label="What it is" required hint="At most 120 characters." error={s.errors.title ?? null}>
                <TextInput value={s.title} onChange={(e) => s.setTitle(e.target.value)} maxLength={120} autoComplete="off" />
              </Field>
            )}
            {s.kind !== 'other' &&
              (s.taxYearKind ? (
                <Field label="Tax year" required hint="For example 2025-26." error={s.errors.taxYear ?? s.errors.periodEnd ?? null}>
                  <TextInput value={s.taxYear} onChange={(e) => s.setTaxYear(e.target.value)} className="ref-figures" maxLength={7} placeholder="2025-26" autoComplete="off" spellCheck={false} />
                </Field>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Period end" required error={s.errors.periodEnd ?? null}>
                    <DateInput value={s.periodEnd} onChange={s.setPeriodEnd} />
                  </Field>
                  <Field label="Period start" optional error={s.errors.periodStart ?? null}>
                    <DateInput value={s.periodStart} onChange={s.setPeriodStart} max={s.periodEnd ?? undefined} />
                  </Field>
                </div>
              ))}
          </>
        )}
        <Field label={s.dateOnly ? 'New due date' : 'Due date'} required error={s.errors.dueDate ?? null} warning={s.errors.dueDate ? null : s.dueWarning}>
          <DateInput value={s.dueDate} onChange={s.setDueDate} data-autofocus={s.dateOnly} />
        </Field>
        <Field
          label={s.dateOnly ? 'Why the date is different' : 'Why'}
          required={s.dateOnly}
          optional={!s.dateOnly && s.mode === 'edit'}
          hint={s.dateOnly ? 'For example: a Companies House extension, or an arrangement agreed with HMRC.' : s.mode === 'add' ? 'Kept with the deadline, so the rest of the practice knows where it came from.' : undefined}
          error={s.errors.why ?? null}
        >
          <TextArea value={s.why} onChange={(e) => s.setWhy(e.target.value)} rows={2} maxLength={500} />
        </Field>
        {s.assign && (
          <Field label="Who it is with" error={s.errors.assigneeId ?? null}>
            <Select value={s.assign.value} options={s.assign.options} disabled={s.assign.disabled} onChange={s.assign.onChange} />
          </Field>
        )}
      </div>
      {s.problem && (
        <p id={s.problemId} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
          {s.problem}
        </p>
      )}
    </GlassModal>
  )
}
