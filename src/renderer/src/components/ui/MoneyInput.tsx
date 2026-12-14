import type { InputHTMLAttributes } from 'react'
import { useMoneyInput } from '../../lib/design/moneyInput'
import { TextInput } from './TextInput'

/**
 * An amount in pounds, held as whole pence. Typing '1,250' or '£1250.5' is
 * read with the shared money rules; the box tidies to '1,250.00' when you
 * leave it. A typing mistake is reported through `onValidityChange` (put it
 * in the Field's error) and `onChange` isn't called until it's fixed. The
 * typed text, whether it is being edited and its error live in useMoneyInput
 * (lib/design/moneyInput.ts).
 *
 * @prop value            Pence, or null for no amount.
 * @prop onChange         Called with pence (or null when emptied) whenever the text is a valid amount.
 * @prop allowNegative    Accept amounts below zero (credits).
 * @prop label            How the amount is named in its error ('The fee'); defaults to 'The amount'.
 * @prop onValidityChange Called with an error sentence, or null when the text is valid.
 * @prop invalid          Marks it invalid.
 */
export interface MoneyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'size'> {
  value: number | null
  onChange: (pence: number | null) => void
  allowNegative?: boolean
  label?: string
  onValidityChange?: (error: string | null) => void
  invalid?: boolean
}

export function MoneyInput({ value, onChange, allowNegative = false, label, onValidityChange, invalid, onBlur, onFocus, className, ...rest }: MoneyInputProps): JSX.Element {
  const { shown, error, read, focus, blur } = useMoneyInput({ value, onChange, allowNegative, label, onValidityChange })

  return (
    <TextInput
      inputMode="decimal"
      autoComplete="off"
      {...rest}
      className={className ? `tabular ${className}` : 'tabular'}
      value={shown}
      invalid={invalid ?? (error !== null || undefined)}
      leading={<span aria-hidden>£</span>}
      onFocus={(e) => {
        focus()
        onFocus?.(e)
      }}
      onChange={(e) => read(e.target.value)}
      onBlur={(e) => {
        blur()
        onBlur?.(e)
      }}
    />
  )
}
