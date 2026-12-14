/**
 * The person's own second factor at sign-in, drawn (C13.5c; OD-33 (b)):
 * whether it is on, setting it up with an authenticator app (the key shown
 * once, then a first code turns it on), and turning it off. Visual only
 * (CLAUDE.md, State Separation): everything it shows and does comes from
 * useTotpSetup(). Owned by the auth domain; drawn in Settings → Your
 * sign-in.
 *
 * A QR code for the key isn't drawn yet: the person types the key, or
 * copies the setup link, into their app.
 */
import { CircleAlert, Copy, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react'
import { TOTP_DIGITS, TOTP_ISSUER, TOTP_PERIOD_SECONDS } from '@shared/domain/auth'
import { Field, GlassBadge, GlassButton, Loading, LoadProblem, TextInput } from '@renderer/components/ui'
import { focusMarked } from '@renderer/lib/focus'
import { formatDateTime } from '@renderer/lib/format'
import type { TotpReady, TotpSetupState } from './useTotpSetup'

export function TotpSetupView(props: TotpSetupState): JSX.Element {
  return (
    <section aria-labelledby="account-second-factor" className="hairline border-t pt-6 first:border-t-0 first:pt-0" data-testid="totp-setup">
      <h3 id="account-second-factor" className="flex flex-wrap items-center gap-2 font-display text-[15px] font-semibold text-fg">
        Second factor at sign-in
        {props.state === 'ready' && (
          <GlassBadge tone={props.status.on ? 'success' : props.status.settingUp ? 'warning' : 'neutral'} size="sm">
            {props.status.on ? 'On' : props.status.settingUp ? 'Being set up' : 'Off'}
          </GlassBadge>
        )}
      </h3>
      <p className="mb-4 mt-0.5 text-[13px] text-fg-muted">
        Optional. Once it is on, signing in asks for your password and the {TOTP_DIGITS}-digit code from an authenticator app on your phone.
      </p>
      <Body {...props} />
    </section>
  )
}

function Body(props: TotpSetupState): JSX.Element {
  switch (props.state) {
    case 'loading':
      return <Loading label="Reading your second factor…" />
    case 'error':
      return <LoadProblem size="sm" title="Your second factor couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
    case 'ready':
      return <Ready {...props} />
  }
}

function Problem({ text }: { text: string | null }): JSX.Element | null {
  if (!text) return null
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-danger">
      <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
      {text}
    </p>
  )
}

function Ready(props: TotpReady): JSX.Element {
  const { status, newSecret } = props
  if (status.on) {
    return (
      <div className="flex max-w-2xl flex-col gap-3">
        <p className="flex items-center gap-2 text-[13px] text-fg">
          <ShieldCheck size={16} aria-hidden className="shrink-0 text-success" />
          {status.turnedOnAt ? `On since ${formatDateTime(status.turnedOnAt)}.` : 'On.'} If you lose your phone, a partner can turn it off for you in Settings → People.
        </p>
        <Problem text={props.error} />
        <div>
          <GlassButton icon={ShieldOff} variant="danger" loading={props.turningOff} onClick={props.turnOff} data-testid="totp-turn-off">
            Turn off
          </GlassButton>
        </div>
      </div>
    )
  }

  if (!newSecret) {
    return (
      <div className="flex max-w-2xl flex-col gap-3">
        {status.settingUp && (
          <p className="text-[13px] text-fg-muted">A setup was started but not finished. Its key was shown only once, so start again for a new one, or stop setting it up.</p>
        )}
        <Problem text={props.error} />
        <div className="flex flex-wrap gap-2">
          <GlassButton variant="primary" icon={Smartphone} loading={props.beginning} onClick={props.begin} data-testid="totp-begin">
            {status.settingUp ? 'Start again' : 'Set up a second factor'}
          </GlassButton>
          {status.settingUp && (
            <GlassButton variant="ghost" loading={props.turningOff} onClick={props.turnOff}>
              Stop setting up
            </GlassButton>
          )}
        </div>
      </div>
    )
  }

  // The form replaces the Set up button the person pressed, so it takes the focus to its code box.
  return (
    <form
      ref={focusMarked}
      noValidate
      className="flex max-w-2xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        props.confirm()
      }}
    >
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-fg-muted">
        <li>Open an authenticator app on your phone and add an account by typing a key.</li>
        <li>Type this key, which is shown only now. The app will show the account as {TOTP_ISSUER}.</li>
        <li>Enter the code the app shows, to turn the second factor on.</li>
      </ol>
      <div className="glass-sunken flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3">
        <code className="min-w-0 flex-1 break-all font-mono text-[15px] tracking-wider text-fg" data-testid="totp-secret">
          {newSecret.secret}
        </code>
        <GlassButton size="sm" variant="ghost" icon={Copy} onClick={props.copyLink}>
          Copy setup link
        </GlassButton>
      </div>
      <Field label="Code from the app" hint={`${TOTP_DIGITS} digits. A new one shows every ${TOTP_PERIOD_SECONDS} seconds.`} error={props.codeError} className="max-w-xs">
        <TextInput
          value={props.code}
          onChange={(e) => props.setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          data-autofocus
          maxLength={TOTP_DIGITS + 2}
          data-testid="totp-setup-code"
        />
      </Field>
      <Problem text={props.error} />
      <div className="flex flex-wrap gap-2">
        <GlassButton type="submit" variant="primary" icon={ShieldCheck} loading={props.confirming} data-testid="totp-confirm">
          Turn on
        </GlassButton>
        <GlassButton variant="ghost" loading={props.turningOff} onClick={props.turnOff}>
          Cancel
        </GlassButton>
      </div>
    </form>
  )
}
