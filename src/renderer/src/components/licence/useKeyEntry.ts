/**
 * Entering a licence key: state and actions for KeyEntryView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * licence domain.
 *
 * It holds the text in the box, whether the box's sentence about the key's
 * characters and length shows yet (once something is pasted, the box is left
 * holding text, or Check key is chosen), the refusal shown under the box and
 * the checked key. Its channels:
 *  - `licence.clipboardKey` (Paste key) reads a key off the clipboard, even
 *    out of a whole email, puts it in the box and checks it at once; with no
 *    key there it says so under the box. Not offered on a Mac (P9.76h,
 *    M-029): the main process reading the clipboard can raise macOS's paste
 *    alert (NSPasteboard.accessBehavior, from macOS 15.4; the version that
 *    enforces it is unknown), so the box's hint says to press ⌘V into it
 *    instead;
 *  - `licence.check` (Check key, or Enter in the box once the key's
 *    characters and length could be a whole key) shows who the key names and
 *    the days it covers before anything changes, and moves the focus to
 *    Enter key, the next step;
 *  - `licence.activate` (Enter key) invalidating through LICENCE_QUERIES,
 *    with the same toasts; it empties the box, tells the caller
 *    (`onEntered`: the setup wizard moves on) and brings the screen's header,
 *    with the new status, into view.
 * A refusal of either is a sentence under the box, and the focus goes back
 * to the box. The key's shape and its sentence come from
 * `@shared/domain/licence-keys`.
 *
 *   const entry = useKeyEntry(props)
 *   <KeyEntryView {...entry} />
 */
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { Channel } from '@shared/ipc/contract'
import type { LicenceActivation, LicenceKeyPreview } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import { keyShape, keyShapeProblem } from '@shared/domain/licence-keys'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, type ApiCallError } from '@renderer/lib/api'
import { isMac } from '@renderer/lib/platform'
import { useReducedMotion } from '@renderer/theme'

/** What entering a key changes: the licence's status, its keys, and the title bar's details. */
export const LICENCE_QUERIES: readonly Channel[] = ['licence.status', 'licence.keys', 'system.info']

export interface KeyEntryProps {
  /** Called once a key is entered (the setup wizard moves on). */
  onEntered?: (result: LicenceActivation) => void
  /** The key box is the one the surrounding step focuses first (marked data-autofocus; lib/focus.ts). */
  firstFocus?: boolean
  /** A copy run from source (the status says so): a footnote says it accepts development keys too. */
  development?: boolean
  className?: string
}

export interface KeyEntryState {
  /** The key box: focused again after a refusal, a box that can't hold a whole key, or Cancel. */
  boxRef: RefObject<HTMLTextAreaElement>
  /** Enter key: focused once the key is checked. */
  enterRef: RefObject<HTMLButtonElement>
  /** The id of the live region the checked key is shown in. */
  previewId: string
  firstFocus: boolean
  /** Whether to say that this copy also accepts development keys. */
  development: boolean
  className?: string
  /** What is in the box. */
  text: string
  /** Typing in the box: the refusal and the checked key go. */
  change: (text: string) => void
  /** Something was pasted into the box: its sentence shows from now on. */
  pasted: () => void
  /** The box was left: its sentence shows once it holds text. */
  left: () => void
  /** Enter in the box checks the key (Shift+Enter still adds a line). */
  keyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  /** The sentence under the box: the main process's refusal, or what is wrong with the key's characters or length; null when none. */
  error: string | null
  /** The box holds a key of the right length with nothing wrong: a line says to check it. */
  rightLength: boolean
  /** Check key. */
  check: () => void
  checking: boolean
  /** Whether Paste key is offered: not on a Mac, where the main process reading the clipboard can raise macOS's paste alert (NSPasteboard.accessBehavior, from macOS 15.4; the version that enforces it is unknown, catalogue M-029); there the hint says to press ⌘V. */
  pasteOffered: boolean
  /** Paste key. */
  paste: () => void
  pasting: boolean
  /** The key, checked: who it names and the days it covers; null until it is checked. */
  preview: LicenceKeyPreview | null
  /** Enter key. */
  enter: () => void
  entering: boolean
  /** Cancel: the checked key is put aside, back to the box. */
  cancel: () => void
}

const NO_KEY_ON_CLIPBOARD = 'There’s no licence key on the clipboard. Copy the whole key from Bitopi’s email, then choose Paste key again.'

export function useKeyEntry({ onEntered, firstFocus = false, development = false, className }: KeyEntryProps): KeyEntryState {
  const [text, setText] = useState('')
  const [showShape, setShowShape] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [preview, setPreview] = useState<LicenceKeyPreview | null>(null)
  const boxRef = useRef<HTMLTextAreaElement>(null)
  const enterRef = useRef<HTMLButtonElement>(null)
  const previewId = useId()
  const reduceMotion = useReducedMotion()

  const shape = keyShape(text)
  const shapeProblem = showShape ? keyShapeProblem(shape) : null
  const error = problem ?? shapeProblem

  const refused = (err: ApiCallError): void => {
    setPreview(null)
    setProblem(err.message)
    boxRef.current?.focus()
  }

  const checkKey = useApiMutation('licence.check', {
    onSuccess: (data) => {
      setProblem(null)
      setPreview(data)
      // The next step is one key press away.
      requestAnimationFrame(() => enterRef.current?.focus())
    },
    onError: refused
  })

  const activate = useApiMutation('licence.activate', {
    invalidates: LICENCE_QUERIES,
    onSuccess: (result) => {
      setText('')
      setPreview(null)
      setProblem(null)
      setShowShape(false)
      if (result.kind === 'clock_reset') toast.success('Clock check reset', { description: 'Days are counted from today’s date again.' })
      else toast.success(`Licence key entered: valid until ${formatCivilDate(result.newValidUntil)}`, { description: result.licensedTo ? `Licensed to ${result.licensedTo}.` : undefined })
      onEntered?.(result)
      // The new status is at the top of the screen; bring it into view (in the shell, not the wizard).
      document.getElementById('main')?.querySelector('h1')?.closest('header')?.scrollIntoView?.({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    },
    onError: refused
  })

  const clipboard = useApiMutation('licence.clipboardKey', {
    onSuccess: ({ key }) => {
      if (!key) {
        setProblem(NO_KEY_ON_CLIPBOARD)
        return
      }
      setText(key)
      setShowShape(true)
      setProblem(null)
      setPreview(null)
      checkKey.mutate({ key })
    },
    onError: (err) => setProblem(err.message)
  })

  const check = (): void => {
    setShowShape(true)
    if (shape.kind === 'empty') {
      setProblem('Paste the licence key from Bitopi’s email.')
      boxRef.current?.focus()
      return
    }
    if (keyShapeProblem(shape)) {
      boxRef.current?.focus()
      return
    }
    checkKey.mutate({ key: text })
  }

  return {
    boxRef,
    enterRef,
    previewId,
    firstFocus,
    development,
    className,
    text,
    change: (next) => {
      setText(next)
      setProblem(null)
      setPreview(null)
    },
    pasted: () => setShowShape(true),
    left: () => {
      if (text.trim()) setShowShape(true)
    },
    keyDown: (e) => {
      // A key has no line breaks of its own: Enter checks it (Shift+Enter still adds a line).
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        check()
      }
    },
    error,
    rightLength: shape.kind === 'complete' && !error,
    check,
    checking: checkKey.isPending,
    pasteOffered: !isMac(),
    paste: () => clipboard.mutate(undefined),
    pasting: clipboard.isPending,
    preview,
    enter: () => activate.mutate({ key: text }),
    entering: activate.isPending,
    cancel: () => {
      setPreview(null)
      boxRef.current?.focus()
    }
  }
}
