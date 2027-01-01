/**
 * The box a letter's text is written in: puts a merge field in where the
 * cursor is, for LetterTextView.tsx, which draws the box (03_UI_Spec §7.1).
 * Owned by the intake domain.
 */
import { useRef, type RefObject } from 'react'
import { letterFields, type LetterKind } from '@shared/domain/letters'
import type { SelectOption } from '@renderer/components/ui'
import { insertAt } from '@renderer/screens/comms/kit'

export interface LetterText {
  text: string
  setText: (text: string) => void
  /** What can be put in, by its name. */
  fields: readonly SelectOption<string>[]
  insert: (key: string) => void
  textRef: RefObject<HTMLTextAreaElement>
}

export function useLetterText(kind: LetterKind, text: string, setText: (text: string) => void): LetterText {
  const textRef = useRef<HTMLTextAreaElement>(null)
  return {
    text,
    setText,
    fields: letterFields(kind).map((f) => ({ value: f.key, label: f.label })),
    insert: (key) => {
      const box = textRef.current
      const next = insertAt(text, box?.selectionStart ?? text.length, box?.selectionEnd ?? text.length, `{${key}}`)
      setText(next.value)
      requestAnimationFrame(() => {
        box?.focus()
        box?.setSelectionRange(next.cursor, next.cursor)
      })
    },
    textRef
  }
}
