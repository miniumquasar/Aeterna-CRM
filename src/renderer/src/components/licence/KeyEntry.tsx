/**
 * Entering a licence key: a box to paste it into (Paste key reads it off the
 * clipboard, even out of a whole email), a check as it is typed of its
 * characters and length, then Check key, which shows who the key names and
 * the days it covers before anything changes, then Enter key. Every refusal
 * is a sentence under the box: the wrong format, not signed by Bitopi,
 * withdrawn, its days already over, made for another PC.
 *
 * Used by the Licence screen, Settings → Licence and the setup wizard. Only
 * partners and managers see it (the screens say who can enter keys).
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { CalendarRange, CircleCheck, ClipboardPaste, Code2, KeyRound, MonitorSmartphone, TriangleAlert, Wrench } from 'lucide-react'
import type { LicenceActivation, LicenceKeyPreview } from '@shared/contracts/licence'
import { keyShape, keyShapeProblem } from '@shared/domain/licence-keys'
import { formatCivilDate } from '@shared/domain/dates'
import { useApiMutation, type ApiCallError } from '../../lib/api'
import { useReducedMotion } from '../../theme'
import { cx } from '../../lib/cx'
import { Field, GlassButton, GlassPanel, Reference, TextArea, toast } from '../ui'
import { covers } from './words'

export interface KeyEntryProps {
  /** Called once a key is entered (the setup wizard moves on). */
  onEntered?: (result: LicenceActivation) => void
  autoFocus?: boolean
  /** A copy run from source (the status says so): a footnote says it accepts development keys too. */
  development?: boolean
  className?: string
}

const NO_KEY_ON_CLIPBOARD = 'There’s no licence key on the clipboard. Copy the whole key from Bitopi’s email, then choose Paste key again.'

export function KeyEntry({ onEntered, autoFocus = false, development = false, className }: KeyEntryProps): JSX.Element {
  const [text, setText] = useState('')
  const [showShape, setShowShape] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [preview, setPreview] = useState<LicenceKeyPreview | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const enterButton = useRef<HTMLButtonElement>(null)
  const previewId = useId()
  const reduceMotion = useReducedMotion()

  const shape = keyShape(text)
  const shapeProblem = showShape ? keyShapeProblem(shape) : null
  const error = problem ?? shapeProblem

  const refused = (err: ApiCallError): void => {
    setPreview(null)
    setProblem(err.message)
    box.current?.focus()
  }

  const check = useApiMutation('licence.check', {
    onSuccess: (data) => {
      setProblem(null)
      setPreview(data)
      // The next step is one key press away.
      requestAnimationFrame(() => enterButton.current?.focus())
    },
    onError: refused
  })

  const activate = useApiMutation('licence.activate', {
    invalidates: ['licence.status', 'licence.keys', 'system.info'],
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

  const paste = useApiMutation('licence.clipboardKey', {
    onSuccess: ({ key }) => {
      if (!key) {
        setProblem(NO_KEY_ON_CLIPBOARD)
        return
      }
      setText(key)
      setShowShape(true)
      setProblem(null)
      setPreview(null)
      check.mutate({ key })
    },
    onError: (err) => setProblem(err.message)
  })

  const runCheck = (): void => {
    setShowShape(true)
    if (shape.kind === 'empty') {
      setProblem('Paste the licence key from Bitopi’s email.')
      box.current?.focus()
      return
    }
    if (keyShapeProblem(shape)) {
      box.current?.focus()
      return
    }
    check.mutate({ key: text })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    // A key has no line breaks of its own: Enter checks it (Shift+Enter still adds a line).
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      runCheck()
    }
  }

  return (
    <div className={cx('flex flex-col gap-4', className)}>
      <Field label="Licence key" hint="Paste the whole key from Bitopi’s email. Capitals, spaces, dashes and line breaks don’t matter." error={error}>
        <TextArea
          ref={box}
          value={text}
          rows={4}
          autoFocus={autoFocus}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          data-testid="licence-key-input"
          className="ref-figures resize-none break-all font-medium uppercase tracking-[0.04em]"
          onChange={(e) => {
            setText(e.target.value)
            setProblem(null)
            setPreview(null)
          }}
          onPaste={() => setShowShape(true)}
          onBlur={() => text.trim() && setShowShape(true)}
          onKeyDown={onKeyDown}
        />
      </Field>
      {!preview && (
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton variant="primary" icon={KeyRound} onClick={runCheck} loading={check.isPending} data-testid="licence-check">
            Check key
          </GlassButton>
          <GlassButton icon={ClipboardPaste} onClick={() => paste.mutate(undefined)} loading={paste.isPending}>
            Paste key
          </GlassButton>
          {shape.kind === 'complete' && !error && <span className="text-xs text-fg-subtle">The right length for a key. Check it to see who it names.</span>}
        </div>
      )}
      {development && !preview && (
        <p className="flex items-start gap-2 text-xs leading-5 text-fg-subtle">
          <Code2 size={13} aria-hidden className="mt-[3px] shrink-0" />
          This copy runs from source, so it also accepts development keys (npm run licence -- issue --dev). An installed copy never does.
        </p>
      )}
      <div aria-live="polite" id={previewId}>
        {preview && (
          <KeyPreview
            preview={preview}
            entering={activate.isPending}
            enterRef={enterButton}
            onEnter={() => activate.mutate({ key: text })}
            onCancel={() => {
              setPreview(null)
              box.current?.focus()
            }}
          />
        )}
      </div>
    </div>
  )
}

function Line({ icon: Icon, children, tone = 'muted' }: { icon: typeof CircleCheck; children: ReactNode; tone?: 'muted' | 'warning' }): JSX.Element {
  return (
    <li className="flex items-start gap-2.5 text-[13px] leading-5">
      <Icon size={15} aria-hidden className={cx('mt-0.5 shrink-0', tone === 'warning' ? 'text-warning' : 'text-fg-subtle')} />
      <span className="min-w-0 text-fg">{children}</span>
    </li>
  )
}

function KeyPreview({
  preview: p,
  entering,
  enterRef,
  onEnter,
  onCancel
}: {
  preview: LicenceKeyPreview
  entering: boolean
  enterRef: RefObject<HTMLButtonElement>
  onEnter: () => void
  onCancel: () => void
}): JSX.Element {
  const clockReset = p.kind === 'clock_reset'
  return (
    <GlassPanel tone="success" padding="md" as="section" aria-label="The key, checked" data-testid="licence-preview">
      <p className="flex items-center gap-2 text-[13px] font-medium text-success">
        <CircleCheck size={16} aria-hidden />
        {clockReset ? 'A clock reset key from Bitopi, made for this PC' : 'A genuine Bitopi licence key'}
      </p>
      {!clockReset && (
        <p className="mt-2 text-[17px] font-semibold leading-6 text-fg">
          Licence <Reference>{p.serial}</Reference> for {p.firm}
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-2">
        {clockReset ? (
          <Line icon={Wrench}>Entering it makes AETERNA CRM count days from today’s date again. The licence itself is unchanged.</Line>
        ) : (
          <>
            <Line icon={CalendarRange}>
              Covers {covers(p.startsOn, p.validUntil)} ({p.term}).
              {p.validUntilAfter && p.validUntilAfter !== p.validUntil && <> With the keys already here, the licence runs until {formatCivilDate(p.validUntilAfter)}.</>}
            </Line>
            {p.startsLater && <Line icon={CalendarRange}>Its days start on {formatCivilDate(p.startsOn)}, after the current period, so no time is lost by entering it now.</Line>}
            <Line icon={MonitorSmartphone}>{p.machineBound ? 'Made for this PC only.' : 'The same key works on every PC in the firm.'}</Line>
          </>
        )}
        {p.firmNameDiffers && (
          <Line icon={TriangleAlert} tone="warning">
            Settings → Firm details names the firm “{p.firmOnRecord}”. The key’s name is the one shown as the licence holder; if it is wrong, Bitopi will send a replacement key free.
          </Line>
        )}
        {p.development && (
          <Line icon={TriangleAlert} tone="warning">
            A development key, for testing: only copies of AETERNA CRM run from source accept it.
          </Line>
        )}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <GlassButton ref={enterRef} variant="primary" icon={KeyRound} onClick={onEnter} loading={entering} data-testid="licence-enter">
          Enter key
        </GlassButton>
        <GlassButton variant="ghost" onClick={onCancel} disabled={entering}>
          Cancel
        </GlassButton>
      </div>
    </GlassPanel>
  )
}
