/**
 * Writing a proposal or a letter, drawn: its title, its services and fees,
 * the previous accountant for a clearance letter, and its text with the
 * fields that are filled in when it is made; or how it would read now, with
 * what is still missing. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useWriteLetter(). Owned by
 * the intake domain.
 */
import { Eye, PencilLine, Trash2 } from 'lucide-react'
import { SERVICE_FREQUENCIES, SERVICE_FREQUENCY_LABELS } from '@shared/domain/clients'
import { LETTER_KIND_LABELS, LETTER_LIMITS } from '@shared/domain/letters'
import { DateInput, Field, GlassButton, LoadProblem, Loading, MoneyInput, Segmented, Select, TextInput, Toggle } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import { LetterPage } from './LetterPageView'
import { LetterTextView } from './LetterTextView'
import type { TypedLine, WriteLetterState } from './useWriteLetter'

const FREQUENCY_OPTIONS = SERVICE_FREQUENCIES.map((f) => ({ value: f, label: SERVICE_FREQUENCY_LABELS[f] }))

export function WriteLetterDialogView(s: WriteLetterState): JSX.Element {
  const kind = LETTER_KIND_LABELS[s.kind]
  return (
    <FormDialog
      open
      onClose={s.onClose}
      title={`${kind} for ${s.name}`}
      description={s.kind === 'clearance' ? 'It goes to their previous accountant. It is a draft until you make the PDF.' : 'It is a draft until you make the PDF.'}
      size="xl"
      what="write proposals and letters"
      saveLabel="Save the draft"
      saving={s.saving}
      onSave={s.save}
      problem={s.problem}
    >
      {s.readProblem ? (
        <LoadProblem size="sm" title="It couldn’t be loaded" error={s.readProblem.error} onRetry={s.readProblem.retry} retrying={s.readProblem.retrying} />
      ) : !s.form ? (
        <Loading size="sm" label="Loading…" />
      ) : (
        <>
          <Segmented
            label="Write it, or see how it reads"
            value={s.view}
            onChange={s.setView}
            options={[
              { value: 'write', label: 'Write', icon: PencilLine },
              { value: 'read', label: 'How it reads', icon: Eye }
            ]}
          />
          {s.view === 'write' ? <Writing s={s} form={s.form} /> : <Reading s={s} form={s.form} />}
        </>
      )}
    </FormDialog>
  )
}

type Form = NonNullable<WriteLetterState['form']>

function Reading({ s, form }: { s: WriteLetterState; form: Form }): JSX.Element {
  if (s.previewProblem) return <LoadProblem size="sm" title="It can’t be shown as it is" error={s.previewProblem.error} onRetry={s.previewProblem.retry} retrying={s.previewProblem.retrying} />
  if (!s.preview) return <Loading size="sm" label="Filling it in…" />
  return (
    <>
      {s.preview.missing.length > 0 && (
        <p className="text-[13px] leading-5 text-warning" role="status" data-testid="letter-missing">
          Still missing: {s.preview.missing.join(', ')}. The PDF can’t be made until each is filled in, on their record or here.
        </p>
      )}
      <LetterPage title={s.preview.title} body={s.preview.body} lines={form.lines} plusVat={form.plusVat} signedBy={s.name} />
    </>
  )
}

function Writing({ s, form }: { s: WriteLetterState; form: Form }): JSX.Element {
  return (
    <>
      <Field label="Title" error={s.errors.title}>
        <TextInput value={form.title} maxLength={LETTER_LIMITS.title} onChange={(e) => s.change('title', e.target.value)} data-autofocus data-testid="letter-title" />
      </Field>
      {form.to && (
        <>
          <Pair>
            <Field label="Previous accountant" error={s.errors.toName}>
              <TextInput value={form.to.name} maxLength={LETTER_LIMITS.name} autoComplete="off" onChange={(e) => s.changeTo('name', e.target.value)} data-testid="letter-to-name" />
            </Field>
            <Field label="Their email address" optional error={s.errors.toEmail}>
              <TextInput type="email" value={form.to.email ?? ''} maxLength={LETTER_LIMITS.email} autoComplete="off" onChange={(e) => s.changeTo('email', e.target.value)} />
            </Field>
          </Pair>
          <Field label="Their address" optional error={s.errors.toAddress}>
            <TextInput value={form.to.address ?? ''} maxLength={LETTER_LIMITS.address} autoComplete="off" onChange={(e) => s.changeTo('address', e.target.value)} />
          </Field>
        </>
      )}
      {s.withFees && (
        <Field label="Services and fees" error={s.errors.lines} hint={form.lines.length === 0 ? 'Choose each service. Its wording and fee are yours to change here.' : undefined}>
          {form.lines.length > 0 && (
            <ul className="hairline flex flex-col divide-y" aria-label="Services" data-testid="letter-lines">
              {form.lines.map((line) => (
                <Line key={line.row} line={line} s={s} />
              ))}
            </ul>
          )}
          <Select aria-label="Add a service" value="" placeholder="Add a service…" options={s.addable} onChange={s.addLine} data-testid="letter-add-service" />
        </Field>
      )}
      {s.withFees && <Toggle checked={form.plusVat} onChange={(on) => s.change('plusVat', on)} label="VAT is added to these fees" description="The table then says “Fee, plus VAT”." />}
      <LetterTextView {...s.text} error={s.errors.body} />
      {s.kind === 'proposal' && (
        <Field label="Open until" optional error={s.errors.validUntil}>
          <DateInput value={form.validUntil} onChange={(on) => s.change('validUntil', on)} />
        </Field>
      )}
    </>
  )
}

/** One service: its wording, its fee and how often it is charged. */
function Line({ line, s }: { line: TypedLine; s: WriteLetterState }): JSX.Element {
  const problem = s.feeProblems.get(line.row)
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="letter-line">
      <div className="flex flex-wrap items-start gap-2">
        <TextInput aria-label="Service" value={line.label} maxLength={LETTER_LIMITS.lineLabel} onChange={(e) => s.changeLine(line.row, { label: e.target.value })} className="min-w-48 flex-1" />
        <MoneyInput
          value={line.feePence}
          onChange={(feePence) => s.changeLine(line.row, { feePence })}
          onValidityChange={(p) => s.setFeeProblem(line.row, p)}
          label="The fee"
          aria-label={`Fee for ${line.label}`}
          placeholder="To be agreed"
          className="w-36"
        />
        <Select aria-label={`How often ${line.label} is charged`} value={line.frequency} options={FREQUENCY_OPTIONS} onChange={(frequency) => s.changeLine(line.row, { frequency })} className="w-32" />
        <GlassButton size="md" variant="ghost" iconOnly icon={Trash2} aria-label={`Take ${line.label} out`} onClick={() => s.removeLine(line.row)} />
      </div>
      <TextInput aria-label={`What ${line.label} includes`} value={line.about} maxLength={LETTER_LIMITS.lineAbout} placeholder="What it includes" onChange={(e) => s.changeLine(line.row, { about: e.target.value })} />
      {problem && <p className="text-xs text-danger">{problem}</p>}
    </li>
  )
}
