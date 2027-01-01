/**
 * The box a letter's text is written in, drawn, with the fields that can be
 * put in it. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): what
 * it shows and does comes from useLetterText(). Owned by the intake domain.
 */
import { LETTER_LIMITS } from '@shared/domain/letters'
import { Field, Select, TextArea } from '@renderer/components/ui'
import type { LetterText } from './useLetterText'

export function LetterTextView({ text, setText, fields, insert, textRef, error }: LetterText & { error: string | undefined }): JSX.Element {
  return (
    <Field label="Text" error={error} hint="A line that starts with # is a heading. Fields in braces are filled in when the PDF is made.">
      <TextArea ref={textRef} value={text} rows={14} maxLength={LETTER_LIMITS.body} onChange={(e) => setText(e.target.value)} data-testid="letter-body" />
      <Select size="sm" aria-label="Insert a field" value="" placeholder="Insert a field…" options={fields} onChange={insert} className="w-72" />
    </Field>
  )
}
