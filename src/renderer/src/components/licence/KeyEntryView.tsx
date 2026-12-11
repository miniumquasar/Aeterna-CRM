/**
 * Entering a licence key, drawn: the box to paste it into, with its sentence
 * under it, Check key and Paste key (not on a Mac, where the hint says to
 * press ⌘V instead), the footnote for a copy run from source,
 * and the key once checked (who it names, the days it covers, whether it is
 * for this PC only, a firm name that differs or a development key) with
 * Enter key and Cancel. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useKeyEntry(). Owned by the
 * licence domain.
 */
import type { ReactNode, RefObject } from 'react'
import { CalendarRange, CircleCheck, ClipboardPaste, Code2, KeyRound, MonitorSmartphone, TriangleAlert, Wrench } from 'lucide-react'
import type { LicenceKeyPreview } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import { Field, GlassButton, GlassPanel, Reference, TextArea } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import type { KeyEntryState } from './useKeyEntry'
import { covers } from './words'

/** The box's hint where Paste key is offered (everywhere but a Mac), and on a Mac, where ⌘V pastes into the box. */
const KEY_HINT = 'Paste the whole key from Bitopi’s email. Capitals, spaces, dashes and line breaks don’t matter.'
const KEY_HINT_MAC = 'Copy the whole key from Bitopi’s email. Press ⌘V to paste the key. Capitals, spaces, dashes and line breaks don’t matter.'

export function KeyEntryView({
  boxRef,
  enterRef,
  previewId,
  firstFocus,
  development,
  className,
  text,
  change,
  pasted,
  left,
  keyDown,
  error,
  rightLength,
  check,
  checking,
  pasteOffered,
  paste,
  pasting,
  preview,
  enter,
  entering,
  cancel
}: KeyEntryState): JSX.Element {
  return (
    <div className={cx('flex flex-col gap-4', className)}>
      <Field label="Licence key" hint={pasteOffered ? KEY_HINT : KEY_HINT_MAC} error={error}>
        <TextArea
          ref={boxRef}
          value={text}
          rows={4}
          data-autofocus={firstFocus || undefined}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          data-testid="licence-key-input"
          className="ref-figures resize-none break-all font-medium uppercase tracking-[0.04em]"
          onChange={(e) => change(e.target.value)}
          onPaste={pasted}
          onBlur={left}
          onKeyDown={keyDown}
        />
      </Field>
      {!preview && (
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton variant="primary" icon={KeyRound} onClick={check} loading={checking} data-testid="licence-check">
            Check key
          </GlassButton>
          {pasteOffered && (
            <GlassButton icon={ClipboardPaste} onClick={paste} loading={pasting}>
              Paste key
            </GlassButton>
          )}
          {rightLength && <span className="text-xs text-fg-subtle">The right length for a key. Check it to see who it names.</span>}
        </div>
      )}
      {development && !preview && (
        <p className="flex items-start gap-2 text-xs leading-5 text-fg-subtle">
          <Code2 size={13} aria-hidden className="mt-[3px] shrink-0" />
          This copy runs from source, so it also accepts development keys (npm run licence -- issue --dev). An installed copy never does.
        </p>
      )}
      <div aria-live="polite" id={previewId}>
        {preview && <KeyPreview preview={preview} entering={entering} enterRef={enterRef} onEnter={enter} onCancel={cancel} />}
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
