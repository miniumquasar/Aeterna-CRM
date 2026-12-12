/**
 * Typing the database key from the recovery sheet: 13 numbered boxes of 5
 * characters, laid out as the sheet prints them. Each box is checked as it
 * fills (its last character is a check character), so a slip is caught at
 * once and its group named; a full box moves on to the next. The whole key
 * can be pasted into any box. Case doesn't matter, spaces and dashes are
 * ignored, O is read as nought and I or L as one.
 *
 *   const [groups, setGroups] = useState(emptyRecoveryGroups)
 *   <RecoveryKeyInput groups={groups} onChange={setGroups} error={serverError} />
 *   … parseRecoveryKey(groups.join(''))
 *
 * Owned by the backup domain; the unlock page and restore use it.
 *
 * On a Mac each box carries data-secure-entry, so the preload turns Secure
 * Keyboard Entry on while one has the cursor (block 9I, P9.73p, M-032). The
 * attribute does nothing in the page; elsewhere it isn't there.
 */
import { useId, useRef, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'
import { RECOVERY_GROUPS, RECOVERY_GROUP_LENGTH, checkRecoveryGroup, normaliseRecoveryText, recoverySymbol } from '@shared/domain/recovery'
import { cx } from '../../lib/cx'
import { isMac } from '../../lib/platform'

export const emptyRecoveryGroups = (): string[] => Array.from({ length: RECOVERY_GROUPS }, () => '')

/** The groups as one string, for the main process. */
export const recoveryText = (groups: readonly string[]): string => groups.join(' ')

export interface RecoveryKeyInputProps {
  groups: readonly string[]
  onChange: (groups: string[]) => void
  /** A refusal from the main process: the group it names (1 to 13) is marked, and the message shown. */
  error?: { group: number | null; message: string } | null
  label?: string
  /** A line under the label ('This backup needs the sheet with fingerprint 4415-DECD.'). */
  hint?: string
  disabled?: boolean
  /** The first box is the one the surrounding dialog or page focuses first (marked data-autofocus; lib/focus.ts). */
  firstFocus?: boolean
  /** Enter in any box. */
  onSubmit?: () => void
}

/** What to say under the boxes about what has been typed so far. */
export function recoveryKeyStatus(groups: readonly string[]): { tone: 'muted' | 'danger' | 'success'; message: string } {
  let ok = 0
  for (let i = 0; i < groups.length; i++) {
    const state = checkRecoveryGroup(i + 1, groups[i])
    if (state === 'slip') return { tone: 'danger', message: `There’s a typing slip in group ${i + 1}. Check its five characters against the sheet.` }
    if (state === 'not_on_sheet') {
      const bad = Array.from(normaliseRecoveryText(groups[i])).find((ch) => recoverySymbol(ch) === null) ?? ''
      return { tone: 'danger', message: `“${bad}” isn’t used on the recovery sheet. Check group ${i + 1}.` }
    }
    if (state === 'ok') ok++
  }
  if (ok === RECOVERY_GROUPS) return { tone: 'success', message: 'All 13 groups check out.' }
  return { tone: 'muted', message: ok === 0 ? 'The key is 13 groups of 5 characters. The last character of each is a check character.' : `${ok} of 13 groups check out.` }
}

export function RecoveryKeyInput({ groups, onChange, error, label = 'Key from the recovery sheet', hint, disabled = false, firstFocus = false, onSubmit }: RecoveryKeyInputProps): JSX.Element {
  const id = useId()
  const secureEntry = isMac() ? '' : undefined
  const boxes = useRef<Array<HTMLInputElement | null>>([])
  const focus = (i: number): void => {
    const el = boxes.current[Math.max(0, Math.min(RECOVERY_GROUPS - 1, i))]
    el?.focus()
    el?.select()
  }

  /** Puts `text` into the boxes from `start` on; returns the last box filled. */
  const spread = (start: number, text: string, next: string[]): number => {
    let rest = text
    let at = start
    next[at] = rest.slice(0, RECOVERY_GROUP_LENGTH)
    rest = rest.slice(RECOVERY_GROUP_LENGTH)
    while (rest && at < RECOVERY_GROUPS - 1) {
      at++
      next[at] = rest.slice(0, RECOVERY_GROUP_LENGTH)
      rest = rest.slice(RECOVERY_GROUP_LENGTH)
    }
    return at
  }

  const typed = (i: number, raw: string): void => {
    const text = normaliseRecoveryText(raw)
    const next = [...groups]
    // Typing on past a box flows into the next ones only while they are empty, so nothing typed is overwritten.
    const laterEmpty = groups.slice(i + 1).every((g) => !g)
    let last = i
    if (text.length > RECOVERY_GROUP_LENGTH && laterEmpty) last = spread(i, text, next)
    else next[i] = text.slice(0, RECOVERY_GROUP_LENGTH)
    onChange(next)
    if (next[last].length === RECOVERY_GROUP_LENGTH && last < RECOVERY_GROUPS - 1 && text.length >= RECOVERY_GROUP_LENGTH) focus(last + 1)
    else if (last !== i) focus(last)
  }

  const pasted = (i: number, e: ClipboardEvent<HTMLInputElement>): void => {
    const text = normaliseRecoveryText(e.clipboardData.getData('text'))
    if (!text) return
    e.preventDefault()
    const next = [...groups]
    const last = spread(i, text, next)
    onChange(next)
    focus(next[last].length === RECOVERY_GROUP_LENGTH && last < RECOVERY_GROUPS - 1 ? last + 1 : last)
  }

  const key = (i: number, e: KeyboardEvent<HTMLInputElement>): void => {
    const el = e.currentTarget
    if (e.key === 'Enter') {
      e.preventDefault()
      onSubmit?.()
    } else if (e.key === 'Backspace' && el.value === '' && i > 0) {
      e.preventDefault()
      focus(i - 1)
    } else if (e.key === 'ArrowLeft' && el.selectionStart === 0 && el.selectionEnd === 0 && i > 0) {
      e.preventDefault()
      focus(i - 1)
    } else if (e.key === 'ArrowRight' && el.selectionStart === el.value.length && i < RECOVERY_GROUPS - 1) {
      e.preventDefault()
      focus(i + 1)
    }
  }

  const status = error ? { tone: 'danger' as const, message: error.message } : recoveryKeyStatus(groups)
  return (
    <fieldset className="min-w-0" aria-describedby={`${id}-status`} disabled={disabled}>
      <legend className="text-[13px] font-medium leading-5 text-fg">{label}</legend>
      {hint && <p className="mt-0.5 text-xs leading-5 text-fg-muted">{hint}</p>}
      <div className="mt-2.5 grid grid-cols-5 gap-2" data-recovery-key>
        {groups.map((g, i) => {
          const state = checkRecoveryGroup(i + 1, g)
          const named = error?.group === i + 1
          const bad = named || state === 'slip' || state === 'not_on_sheet'
          const good = state === 'ok' && !named
          return (
            <label key={i} className="flex min-w-0 flex-col gap-1">
              <span className={cx('text-[11px] font-semibold tabular-nums leading-4', bad ? 'text-danger' : 'text-fg-subtle')} aria-hidden>
                {i + 1}
              </span>
              <span className="field-control relative flex h-10 items-center gap-1 rounded-xl pl-2.5 pr-2" data-invalid={bad ? 'true' : undefined} data-disabled={disabled ? 'true' : undefined}>
                <input
                  ref={(el) => {
                    boxes.current[i] = el
                  }}
                  value={g}
                  onChange={(e) => typed(i, e.target.value)}
                  onPaste={(e) => pasted(i, e)}
                  onKeyDown={(e) => key(i, e)}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label={`Group ${i + 1} of ${RECOVERY_GROUPS}`}
                  aria-invalid={bad || undefined}
                  data-autofocus={(firstFocus && i === 0) || undefined}
                  data-secure-entry={secureEntry}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  translate="no"
                  data-testid={`recovery-group-${i + 1}`}
                  className="ref-figures h-full w-full min-w-0 bg-transparent font-mono text-[15px] font-semibold uppercase tracking-[0.12em] text-fg outline-none disabled:cursor-not-allowed"
                />
                {good && <Check size={14} strokeWidth={2.6} className="shrink-0 text-success" aria-hidden />}
              </span>
            </label>
          )
        })}
      </div>
      <p id={`${id}-status`} aria-live="polite" className={cx('mt-2.5 text-xs leading-5', status.tone === 'danger' ? 'text-danger' : status.tone === 'success' ? 'text-success' : 'text-fg-muted')}>
        {status.message}
      </p>
    </fieldset>
  )
}
