/**
 * Settings → Companies House, drawn: how the watch stands, the firm's own API
 * key (sealed; tested before it is saved), the regular check of every live
 * client company, Check now, and the optional stream with its own key and the
 * streams to follow. Partners and managers change these; everyone sees where
 * things stand; partners and managers also get the way to the Companies House
 * watch screen (the Red flags and Not found tiles and See the red flags, 07
 * §16.2, entry points). Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useCompaniesHouseSection().
 * Owned by the integrations domain.
 */
import { Check, KeyRound, Landmark, Radar, RefreshCw, Radio } from 'lucide-react'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Banner } from '@renderer/components/system/Banner'
import { Checkbox, GlassBadge, GlassButton, Toggle } from '@renderer/components/ui'
import { formatDateTime, plural } from '@renderer/lib/format'
import type { CompaniesHouseSectionReady } from './useCompaniesHouseSection'

export function CompaniesHouseSectionView(props: CompaniesHouseSectionReady): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <StatusPanel {...props} />
      <KeyPanel {...props} />
      <StreamPanel {...props} />
      <p className="text-[13px] text-fg-subtle">
        A key is free: sign in at developer.company-information.service.gov.uk, create an application for the live environment, and create a REST API key for it. Company searches go to Companies House; nothing else leaves this PC.
      </p>
    </div>
  )
}

function StatusPanel({ status: s, settings, openWatch, openNotFound, checkNow, checking }: CompaniesHouseSectionReady): JSX.Element {
  const tone = s.tone === 'ok' ? 'success' : s.tone === 'attention' ? 'warning' : 'neutral'
  return (
    <section aria-labelledby="ch-status-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="ch-status-heading" className="font-display text-[15px] font-semibold text-fg">
          The company check
        </h3>
        <GlassBadge tone={tone} dot>
          {s.tone === 'off' ? 'Off' : s.running ? 'Running' : s.tone === 'attention' ? 'Needs a look' : 'Up to date'}
        </GlassBadge>
      </div>
      <p className="text-[13px] leading-5 text-fg" data-testid="ch-status-text">
        {s.text}
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-4">
        <Stat label="Client companies" value={s.companies.toLocaleString('en-GB')} />
        <Stat label="Red flags" value={s.redFlags.toLocaleString('en-GB')} tone={s.redFlags ? 'danger' : undefined} onOpen={openWatch} testId="ch-tile-red-flags" />
        <Stat label="Not found" value={s.notFound.toLocaleString('en-GB')} tone={s.notFound ? 'warning' : undefined} onOpen={openNotFound} testId="ch-tile-not-found" />
        <Stat label="Last check" value={s.lastRun ? formatDateTime(s.lastRun.finishedAt) : 'Not yet'} />
      </dl>
      {s.running && (
        <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-accent-soft" role="progressbar" aria-label="The check" aria-valuemin={0} aria-valuemax={s.running.total} aria-valuenow={s.running.done}>
          <div className="h-full rounded-full bg-accent-text" style={{ width: `${Math.max(2, (s.running.done / Math.max(1, s.running.total)) * 100)}%` }} />
        </div>
      )}
      {openWatch && (
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          <GlassButton size="sm" variant="ghost" icon={Radar} onClick={openWatch} data-testid="ch-see-red-flags">
            See the red flags
          </GlassButton>
        </div>
      )}
      {settings.canChange && (
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          <WriteButton size="sm" icon={RefreshCw} onClick={checkNow} loading={checking} disabled={!s.apiKey || !!s.running} data-testid="ch-check-now">
            Check every client company now
          </WriteButton>
          {!s.apiKey && <span className="text-[13px] text-fg-muted">Add the API key below first.</span>}
        </div>
      )}
    </section>
  )
}

/** One tile; with onOpen its figure is a button that opens the Companies House watch screen. */
function Stat({ label, value, tone, onOpen, testId }: { label: string; value: string; tone?: 'danger' | 'warning'; onOpen?: () => void; testId?: string }): JSX.Element {
  const colour = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-fg'
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className={`tabular font-medium ${colour}`}>
        {onOpen ? (
          <button type="button" className="rounded-sm underline-offset-2 hover:underline focus-visible:underline" onClick={onOpen} aria-label={`${label}: ${value}. Open the Companies House watch`} data-testid={testId}>
            {value}
          </button>
        ) : (
          value
        )}
      </dd>
    </div>
  )
}

function KeyPanel({ settings, apiKey, setApiKey, keyTyped, tested, testKey, testing, saveKey, removeKey, setDailyCheck, savingKey }: CompaniesHouseSectionReady): JSX.Element {
  return (
    <section aria-labelledby="ch-key-heading" className="hairline flex flex-col gap-4 border-t pt-6">
      <div>
        <h3 id="ch-key-heading" className="font-display text-[15px] font-semibold text-fg">
          The API key
        </h3>
        <p className="mt-0.5 text-[13px] text-fg-muted">The practice’s own REST API key from Companies House. It is kept sealed on this PC and shown to nobody.</p>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg">
        <KeyRound size={14} aria-hidden className="text-fg-muted" />
        {settings.apiKey.set ? (
          <span>
            A key is saved <span className="ref-figures text-fg-muted">({settings.apiKey.hint})</span>.
          </span>
        ) : (
          'No key is saved yet.'
        )}
      </p>
      {settings.canChange ? (
        <>
          <ReadOnlyNote what="change the Companies House key" />
          <div className="max-w-xl">
            <PasswordField label={settings.apiKey.set ? 'Replace the key' : 'API key'} value={apiKey} onChange={setApiKey} autoComplete="new-password" hint="Test it first: one search is made to see that Companies House accepts it." testId="ch-api-key" />
          </div>
          {tested && (
            <p className={`text-[13px] ${tested.ok ? 'text-success' : 'text-danger'}`} role="status">
              {tested.message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <GlassButton size="sm" icon={Landmark} onClick={testKey} loading={testing} disabled={!keyTyped && !settings.apiKey.set}>
              {keyTyped ? 'Test this key' : 'Test the saved key'}
            </GlassButton>
            <WriteButton variant="primary" size="sm" icon={Check} onClick={saveKey} loading={savingKey} disabled={!keyTyped} data-testid="ch-save-key">
              Save the key
            </WriteButton>
            {settings.apiKey.set && (
              <WriteButton size="sm" variant="ghost" onClick={removeKey} loading={savingKey}>
                Remove the saved key
              </WriteButton>
            )}
          </div>
          <Toggle checked={settings.dailyCheck} onChange={setDailyCheck} label="Check every live client company at each start and every four hours" description="Two minutes after the app opens, each company last checked over an hour ago; then, while the app is open, each company again once its last check is over four hours old. Changes are recorded, red flags raise notifications, and the company status on each client record follows the register." disabled={savingKey} />
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">A partner or manager enters the key and turns the company check on or off. {settings.dailyCheck ? 'The company check is on.' : 'The company check is off.'}</p>
      )}
    </section>
  )
}

function StreamPanel({ settings, status, streamKey, setStreamKey, streamKeyTyped, saveStreamKey, removeStreamKey, setStreaming, streams, toggleStream, savingStream }: CompaniesHouseSectionReady): JSX.Element {
  return (
    <section aria-labelledby="ch-stream-heading" className="hairline flex flex-col gap-4 border-t pt-6">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="ch-stream-heading" className="font-display text-[15px] font-semibold text-fg">
          The stream (optional)
        </h3>
        <GlassBadge tone={!settings.streaming.enabled ? 'neutral' : status.stream.problem ? 'danger' : status.stream.connected ? 'success' : 'warning'} dot>
          {!settings.streaming.enabled ? 'Off' : status.stream.problem ? 'Needs a look' : status.stream.connected ? `${status.stream.connected} of ${status.stream.streams.length} connected` : 'Connecting'}
        </GlassBadge>
      </div>
      <p className="text-[13px] leading-5 text-fg-muted">
        Every change on the register as it happens — filings, officers, people with significant control, charges, insolvency — with only those about your clients kept. It needs a streaming key, which Companies House issues separately from the REST API key: the two aren’t interchangeable. Where it got to is saved, so changes published while the app was closed come in when it reopens.
      </p>
      {status.stream.problem && settings.streaming.enabled && <Banner tone="warning" icon={Radio} label="Streaming problem" title="The stream isn’t running" body={status.stream.problem} />}
      {settings.canChange ? (
        <>
          <Toggle checked={settings.streaming.enabled} onChange={setStreaming} label="Follow the stream" description={settings.streaming.key.set ? `A streaming key is saved (${settings.streaming.key.hint}).` : 'Save a streaming key below.'} disabled={savingStream} />
          <div className="max-w-xl">
            <PasswordField label={settings.streaming.key.set ? 'Replace the streaming key' : 'Streaming key'} value={streamKey} onChange={setStreamKey} autoComplete="new-password" testId="ch-stream-key" />
          </div>
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <WriteButton variant="primary" size="sm" icon={Check} onClick={saveStreamKey} loading={savingStream} disabled={!streamKeyTyped}>
              Save the streaming key
            </WriteButton>
            {settings.streaming.key.set && (
              <WriteButton size="sm" variant="ghost" onClick={removeStreamKey} loading={savingStream}>
                Remove the streaming key
              </WriteButton>
            )}
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium text-fg">Streams to follow</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {streams.map((row) => (
                <Checkbox key={row.endpoint} checked={row.checked} onChange={(v) => toggleStream(row.endpoint, v)} label={row.label} description={row.description} disabled={savingStream} />
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">A partner or manager turns the stream on and chooses which streams to follow. {settings.streaming.enabled ? `Following ${plural(settings.streaming.streams.length, 'stream')}.` : 'The stream is off.'}</p>
      )}
    </section>
  )
}
