/**
 * Settings → HMRC, drawn (07 §30.1): the environment badge and the connected
 * agent services account, one card per connection, connecting with the
 * agent services account notice of §25.4 above the button, the credentials
 * with the box for the HMRC block that came with the licence key, and the
 * loading, empty and error states. Visual only (CLAUDE.md, State
 * Separation): everything it shows and does comes from useHmrcSettings().
 */
import { ExternalLink, FileKey, KeyRound, Landmark, Link2, Link2Off, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { HMRC_CONNECT_NOTICE, type HmrcConnectionInfo, type HmrcConnectionState, type HmrcCredentialsInfo, type HmrcEnvironmentName } from '@shared/contracts/hmrc'
import { formatInstant } from '@shared/domain/dates'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Banner } from '@renderer/components/system/Banner'
import { EmptyState, Field, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, Segmented, TextArea, TextInput, type Tone } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import { HMRC_ENVIRONMENT_LABELS, type HmrcSettingsReady, type HmrcSettingsState } from './useHmrcSettings'

const ENVIRONMENT_TONE: Record<HmrcEnvironmentName, Tone> = { sandbox: 'warning', production: 'success' }

const STATE_LABEL: Record<HmrcConnectionState, string> = { connected: 'Connected', needs_reconnect: 'Needs reconnecting', disconnected: 'Not connected' }
const STATE_TONE: Record<HmrcConnectionState, Tone> = { connected: 'success', needs_reconnect: 'warning', disconnected: 'neutral' }

export function HmrcSettingsView(props: HmrcSettingsState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the HMRC connection…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The HMRC settings couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <div className="flex flex-col gap-6" data-testid="hmrc-settings">
      <Header s={props} />
      <Connections s={props} />
      <Credentials s={props} />
    </div>
  )
}

export function EnvironmentBadge({ environment }: { environment: HmrcEnvironmentName }): JSX.Element {
  return (
    <GlassBadge tone={ENVIRONMENT_TONE[environment]} dot data-testid="hmrc-environment">
      {HMRC_ENVIRONMENT_LABELS[environment]}
    </GlassBadge>
  )
}

function Header({ s }: { s: HmrcSettingsReady }): JSX.Element {
  return (
    <section aria-labelledby="hmrc-heading" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="hmrc-heading" className="font-display text-[15px] font-semibold text-fg">
          HMRC
        </h3>
        <EnvironmentBadge environment={s.environment} />
      </div>
      <p className="text-[13px] text-fg" data-testid="hmrc-account">
        {s.account ? (
          <>
            Agent services account <span className="ref-figures">{s.account.arn}</span>
            {s.account.status === 'needs_reconnect' ? ', which needs reconnecting.' : '.'}
          </>
        ) : (
          'No agent services account is connected.'
        )}
      </p>
      {s.lastLookAt && (
        <p className="text-[13px] text-fg-muted" data-testid="hmrc-as-at">
          HMRC as at {formatDateTime(s.lastLookAt)}.
        </p>
      )}
      {s.settings.canChange && (
        <div className="flex flex-col gap-1.5" data-print="hide">
          <Segmented
            label="HMRC environment"
            size="sm"
            value={s.environment}
            onChange={s.switchEnvironment}
            options={[
              { value: 'sandbox', label: 'Sandbox', hint: 'HMRC’s test service' },
              { value: 'production', label: 'Production', hint: 'HMRC’s live service' }
            ]}
            className="self-start"
          />
          <span className="text-[13px] text-fg-muted">{s.switchingEnvironment ? 'Switching…' : 'A partner switches the environment, with the password entered again. Sandbox data is kept apart and never shown as real.'}</span>
        </div>
      )}
    </section>
  )
}

function Connections({ s }: { s: HmrcSettingsReady }): JSX.Element {
  return (
    <section aria-labelledby="hmrc-connections-heading" className="hairline flex flex-col gap-4 border-t pt-6">
      <div>
        <h3 id="hmrc-connections-heading" className="font-display text-[15px] font-semibold text-fg">
          The connection
        </h3>
        <p className="mt-0.5 text-[13px] text-fg-muted">The practice’s agent services account, authorised for AETERNA CRM at HMRC. A practice with several accounts sees one card for each.</p>
      </div>
      {s.connections.length === 0 ? (
        <EmptyState
          size="sm"
          icon={Landmark}
          title="Not connected to HMRC"
          body="Connecting lets AETERNA CRM read your clients’ VAT and Income Tax obligations, liabilities and penalties, and send VAT returns. It needs the practice’s agent services account, and a partner to connect it."
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {s.connections.map((c) => (
            <li key={c.id}>
              <ConnectionCard c={c} s={s} />
            </li>
          ))}
        </ul>
      )}
      <ConnectForm s={s} />
    </section>
  )
}

function ConnectionCard({ c, s }: { c: HmrcConnectionInfo; s: HmrcSettingsReady }): JSX.Element {
  const reconnecting = s.connectingArn === c.arn
  return (
    <GlassCard data-testid={`hmrc-connection-${c.id}`}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="ref-figures font-medium text-fg">{c.arn}</span>
          <GlassBadge tone={STATE_TONE[c.status]} dot>
            {STATE_LABEL[c.status]}
          </GlassBadge>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
          <Item label="Agent reference number" value={c.arn} />
          <Item label="Authority" value={`Authority ends on ${formatDate(c.authorityEndsOn, 'long')}`} />
          <Item label="Scopes granted" value={c.scopes.length ? c.scopes.join(', ') : 'None'} />
          <Item label="Connected" value={`${c.connectedBy ? `By ${c.connectedBy.name}, ` : ''}${formatDateTime(c.grantedAt)}`} />
        </dl>
        {s.status.canConnect && (
          <div className="flex flex-col gap-3" data-print="hide">
            {c.status === 'needs_reconnect' && <Notice />}
            <div className="flex flex-wrap items-center gap-2">
              {c.status === 'needs_reconnect' && (
                <WriteButton variant="primary" size="sm" icon={RefreshCw} onClick={() => s.connect(c.arn)} loading={reconnecting} disabled={s.connectingArn !== null || !s.status.configured}>
                  Reconnect
                </WriteButton>
              )}
              {/* Open while read-only: forgetting the tokens here is always allowed (OD-37). */}
              <GlassButton size="sm" variant="ghost" icon={Link2Off} onClick={() => s.disconnect(c)} loading={s.disconnectingId === c.id} data-testid={`hmrc-disconnect-${c.id}`}>
                Disconnect
              </GlassButton>
            </div>
            <p className="text-[13px] text-fg-muted">
              Disconnect forgets the tokens on this PC. To withdraw the authority at HMRC as well, use HMRC’s{' '}
              <a href={s.manageAuthorityUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
                Manage authority <ExternalLink size={12} aria-hidden />
              </a>{' '}
              page.
            </p>
          </div>
        )}
      </div>
    </GlassCard>
  )
}

function Item({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="text-fg">{value}</dd>
    </div>
  )
}

function Notice(): JSX.Element {
  return (
    <p className="flex items-start gap-2 text-[13px] leading-5 text-fg" data-testid="hmrc-connect-notice">
      <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0 text-fg-muted" />
      <span>{HMRC_CONNECT_NOTICE}</span>
    </p>
  )
}

function ConnectForm({ s }: { s: HmrcSettingsReady }): JSX.Element {
  if (!s.status.canConnect) return <p className="text-[13px] text-fg-muted">A partner connects AETERNA CRM to HMRC.</p>
  const blocked = s.environment === 'production' && s.status.productionNeedsLicence
  const waiting = s.connectingArn !== null
  return (
    <div className="flex flex-col gap-3" data-print="hide">
      <ReadOnlyNote what="connect to HMRC" />
      {blocked && <Banner tone="info" icon={KeyRound} label="HMRC production" title="Production needs a licence" body="The trial uses HMRC’s sandbox only. Enter a licence key to connect to HMRC’s live service." />}
      {!s.status.configured && !blocked && <Banner tone="warning" icon={TriangleAlert} label="HMRC credentials" title="No client ID and secret yet" body={`Add the ${HMRC_ENVIRONMENT_LABELS[s.environment].toLowerCase()} credentials below before connecting.`} />}
      {waiting && <Banner tone="accent" icon={Link2} label="HMRC sign-in" title="Waiting for HMRC’s sign-in" body="Finish signing in to HMRC in your browser. This page updates when it is done." />}
      <Notice />
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Agent reference number" hint="A letter, ARN and seven digits, such as XARN1234567." className="w-64">
          <TextInput value={s.arn} onChange={(e) => s.setArn(e.target.value)} autoComplete="off" spellCheck={false} data-testid="hmrc-arn" />
        </Field>
        <WriteButton variant="primary" size="sm" icon={Landmark} onClick={() => s.connect(s.arn)} loading={waiting && !s.connections.some((c) => c.arn === s.connectingArn)} disabled={blocked || !s.status.configured || waiting || !s.arn.trim()} data-testid="hmrc-connect">
          Connect to HMRC
        </WriteButton>
      </div>
    </div>
  )
}

/** 07 §30.1: "Supplied with your licence; last changed {date}", read-only; no date before the licence first supplies one. */
function Supplied({ changedAt }: { changedAt: string | null }): JSX.Element {
  return (
    <span data-testid="hmrc-credentials-supplied">
      {`${changedAt ? `Supplied with your licence; last changed ${formatInstant(changedAt, { time: false })}.` : 'Supplied with your licence.'} They can’t be changed here.`}
    </span>
  )
}

function Credentials({ s }: { s: HmrcSettingsReady }): JSX.Element {
  const creds: HmrcCredentialsInfo = s.settings[s.environment]
  const draft = s.credentialsDraft
  const replaceable = s.settings.development && s.settings.canChange
  return (
    <section aria-labelledby="hmrc-credentials-heading" className="hairline flex flex-col gap-4 border-t pt-6">
      <div>
        <h3 id="hmrc-credentials-heading" className="font-display text-[15px] font-semibold text-fg">
          The application’s credentials
        </h3>
        <p className="mt-0.5 text-[13px] text-fg-muted">
          {s.settings.development ? 'A development build: the sandbox application’s client ID and secret can be replaced here.' : <Supplied changedAt={creds.changedAt ?? null} />}
        </p>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2" data-testid="hmrc-credentials">
        <Item label="Client ID" value={creds.clientId ?? 'Not saved'} />
        <Item label="Client secret" value={creds.clientSecret.set ? (creds.clientSecret.hint ? `Saved, ends ${creds.clientSecret.hint}` : 'Saved') : 'Not saved'} />
      </dl>
      {replaceable &&
        (s.credentialsOpen ? (
          <div className="flex max-w-xl flex-col gap-3" data-print="hide">
            <Field label="Client ID" hint="Left empty, the saved one is kept.">
              <TextInput value={draft.clientId} onChange={(e) => s.setCredentialsDraft({ ...draft, clientId: e.target.value })} autoComplete="off" spellCheck={false} data-testid="hmrc-client-id" />
            </Field>
            <PasswordField label="Client secret" value={draft.clientSecret} onChange={(v) => s.setCredentialsDraft({ ...draft, clientSecret: v })} autoComplete="new-password" hint="Left empty, the saved one is kept." testId="hmrc-client-secret" />
            <div className="flex flex-wrap items-center gap-2">
              <WriteButton variant="primary" size="sm" icon={KeyRound} onClick={s.saveCredentials} loading={s.savingCredentials} disabled={!draft.clientId.trim() && !draft.clientSecret.trim()}>
                Save the credentials
              </WriteButton>
              <GlassButton size="sm" variant="ghost" onClick={() => s.setCredentialsOpen(false)}>
                Cancel
              </GlassButton>
            </div>
          </div>
        ) : (
          <WriteButton size="sm" icon={KeyRound} onClick={() => s.setCredentialsOpen(true)} className="self-start" data-testid="hmrc-replace-credentials">
            Replace…
          </WriteButton>
        ))}
      {s.settings.canChange && <LicenceBlock s={s} />}
    </section>
  )
}

/** The box a partner pastes the HMRC block into, the one that came with the licence key (OD-32 (a)). */
function LicenceBlock({ s }: { s: HmrcSettingsReady }): JSX.Element {
  if (!s.blockOpen)
    return (
      <WriteButton size="sm" icon={FileKey} onClick={() => s.setBlockOpen(true)} className="self-start" data-testid="hmrc-enter-block">
        Enter the HMRC block…
      </WriteButton>
    )
  return (
    <div className="flex max-w-xl flex-col gap-3" data-print="hide">
      <Field label="The HMRC block" hint="Paste the HMRC block that came with your licence key, all of it." error={s.blockError}>
        <TextArea value={s.block} onChange={(e) => s.setBlock(e.target.value)} rows={5} autoComplete="off" spellCheck={false} className="ref-figures" data-testid="hmrc-block" />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <WriteButton variant="primary" size="sm" icon={KeyRound} onClick={s.saveBlock} loading={s.savingBlock} disabled={!s.block.trim()} data-testid="hmrc-save-block">
          Save
        </WriteButton>
        <GlassButton size="sm" variant="ghost" onClick={() => s.setBlockOpen(false)}>
          Cancel
        </GlassButton>
      </div>
    </div>
  )
}
