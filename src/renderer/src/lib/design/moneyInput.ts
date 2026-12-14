/**
 * The money box's typing state (docs/03_UI_Spec.md §7.1: a design-system
 * primitive's ephemeral state and effects live in its hook under
 * lib/design/, and the primitive calls it as its own container).
 * `components/ui/MoneyInput.tsx` draws the box from what useMoneyInput
 * returns.
 *
 * While typing (or while the text has a mistake) the box shows what was
 * typed; otherwise the tidy amount. Each change is read with the shared
 * money rules: the error (or null) goes to `onValidityChange` every time,
 * and `onChange` hears only a valid amount, in whole pence.
 */
import { useState } from 'react'
import { formatPenceNoSymbol, parsePounds, penceToPounds } from '@shared/domain/money'

export interface MoneyInputOptions {
  /** Pence, or null for no amount. */
  value: number | null
  /** Called with pence (or null when emptied) whenever the text is a valid amount. */
  onChange: (pence: number | null) => void
  /** Accept amounts below zero (credits). */
  allowNegative: boolean
  /** How the amount is named in its error ('The fee'). */
  label?: string
  /** Called with an error sentence, or null when the text is valid. */
  onValidityChange?: (error: string | null) => void
}

export interface MoneyInputParts {
  /** What the box shows. */
  shown: string
  /** The typed text's mistake, or null. */
  error: string | null
  /** Reads the text as it is typed. */
  read: (next: string) => void
  /** Starts editing, from the amount in pounds unless the text has a mistake. */
  focus: () => void
  /** Stops editing, so the box shows the tidy amount again (unless the text has a mistake). */
  blur: () => void
}

export function useMoneyInput({ value, onChange, allowNegative, label, onValidityChange }: MoneyInputOptions): MoneyInputParts {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // While typing (or while the text has a mistake) the box shows what was typed; otherwise the tidy amount.
  const shown = editing || error !== null ? text : value === null ? '' : formatPenceNoSymbol(value)

  const read = (next: string): void => {
    setText(next)
    const parsed = parsePounds(next, { allowNegative, label })
    const message = parsed.ok ? null : parsed.error
    setError(message)
    onValidityChange?.(message)
    if (parsed.ok) onChange(parsed.pence)
  }

  const focus = (): void => {
    if (error === null) setText(value === null ? '' : penceToPounds(value))
    setEditing(true)
  }

  const blur = (): void => {
    setEditing(false)
  }

  return { shown, error, read, focus, blur }
}
