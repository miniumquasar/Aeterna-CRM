/**
 * Settings → Companies House: how the watch stands, the firm's own API key
 * (sealed; tested before it is saved), the regular check of every live client
 * company, Check now, and the optional stream with its own key and the
 * streams to follow. Partners and managers change these; everyone sees
 * where things stand. Partners and managers also reach the Companies House
 * watch screen from here: the Red flags and Not found tiles and See the red
 * flags (07 §16.2, entry points). Owned by the integrations domain.
 */
import { useRef, useState } from 'react'
import { Check, KeyRound, Landmark, Radar, RefreshCw, Radio } from 'lucide-react'
import { CH_STREAM_ENDPOINTS, CH_STREAM_LABELS, type ChStreamEndpoint, type ChSettings, type ChWatchStatus } from '@shared/contracts/integrations'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Banner } from '@renderer/components/system/Banner'
import { Checkbox, GlassBadge, GlassButton, Loading, LoadProblem, Toggle, toast } from '@renderer/components/ui'
import { roleAtLeast } from '@shared/domain/roles'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDateTime, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

export const CH_QUERIES = ['companiesHouse.settings', 'companiesHouse.status', 'companiesHouse.forClient', 'companiesHouse.changes'] as const

export default function CompaniesHouseSection(): JSX.Element {
  const settings = useApiQuery('companiesHouse.settings', undefined)
  const status = useApiQuery('companiesHouse.status', undefined, { refetchInterval: (q) => (q.state.data?.running ? 2_000 : false) })
  useApiEvent('companiesHouse.changed', () => void status.refetch())
  // When the check goes from running to finished, say so with the status line's counts (C2.7); never for a check that wasn't seen running.
  const wasRunning = useRef(false)
  useApiEvent('companiesHouse.checkProgressed', (progress) => {
    const finished = progress === null && (wasRunning.current || !!status.data?.running)
    wasRunning.current = progress !== null
    // A run that stopped (read-only, the lease lost, an error) warns with why, never cheers (07 §16.3 item 2).
    void status.refetch().then((r) => {
      if (!finished || !r.data) return
      const stopped = r.data.lastRun?.stoppedBecause
      if (stopped) toast.warning('The check stopped', { description: stopped })
      else toast.success('The check finished', { description: r.data.text })
    })
  })
  if (settings.isPending || status.isPending) return <Loading label="Reading the Companies House settings…" />
  if (settings.isError) return <LoadProblem size="sm" title="The Companies House settings couldn’t be read" error={settings.error} onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
  if (status.isError) return <LoadProblem size="sm" title="The Companies House watch couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
  return (
    <div className="flex flex-col gap-6">
      <StatusPanel s={status.data} canChange={settings.data.canChange} />
      <KeyPanel settings={settings.data} />
      <StreamPanel settings={settings.data} status={status.data} />
      <p className="text-[13px] text-fg-subtle">
        A key is free: sign in at developer.company-information.service.gov.uk, create an application for the live environment, and create a REST API key for it. Company searches go to Companies House; nothing else leaves this PC.
      </p>
    </div>
  )
}

function StatusPanel({ s, canChange }: { s: ChWatchStatus; canChange: boolean }): JSX.Element {
  const check = useApiMutation('companiesHouse.checkNow', {
    invalidates: ['companiesHouse.status'],
    onSuccess: (r) => (r.started ? toast.info(`Checking ${plural(r.total, 'client company', 'client companies')}`, { description: 'Changes appear on each client’s Companies House tab and as notifications.' }) : toast.warning('The check didn’t start', { description: r.reason ?? undefined })),
    onError: (e) => toast.error('The check couldn’t start', { description: e.message })
  })
  const tone = s.tone === 'ok' ? 'success' : s.tone === 'attention' ? 'warning' : 'neutral'
  // The watch screen is for managers and partners (routes.ts), so only they get the way there.
  const actor = useActor()
  // The Not found tile opens the watch on its Not found tab (C2.6); the Red flags tile and See the red flags open it on Red flags, its default.
  const canOpen = roleAtLeast(actor?.role, 'manager')
  const openWatch = canOpen ? (): void => navigate('companiesHouseWatch') : undefined
  const openNotFound = canOpen ? (): void => navigate('companiesHouseWatch', { tab: 'notFound' }) : undefined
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
      {canChange && (
        <div className="flex flex-wrap items-center gap-2" data-print="hide">
          <WriteButton size="sm" icon={RefreshCw} onClick={() => check.mutate(undefined)} loading={check.isPending} disabled={!s.apiKey || !!s.running} data-testid="ch-check-now">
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

function KeyPanel({ settings }: { settings: ChSettings }): JSX.Element {
  const [key, setKey] = useState('')
  const [tested, setTested] = useState<{ ok: boolean; message: string } | null>(null)
  const test = useApiMutation('companiesHouse.testKey', { onSuccess: setTested, onError: (e) => setTested({ ok: false, message: e.message }) })
  const save = useApiMutation('companiesHouse.saveSettings', {
    invalidates: [...CH_QUERIES],
    onSuccess: () => {
      setKey('')
      setTested(null)
      toast.success('Companies House settings saved')
    },
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })
  const typed = key.trim()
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
            <PasswordField label={settings.apiKey.set ? 'Replace the key' : 'API key'} value={key} onChange={setKey} autoComplete="new-password" hint="Test it first: one search is made to see that Companies House accepts it." testId="ch-api-key" />
          </div>
          {tested && (
            <p className={`text-[13px] ${tested.ok ? 'text-success' : 'text-danger'}`} role="status">
              {tested.message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <GlassButton size="sm" icon={Landmark} onClick={() => test.mutate(typed ? { apiKey: typed } : {})} loading={test.isPending} disabled={!typed && !settings.apiKey.set}>
              {typed ? 'Test this key' : 'Test the saved key'}
            </GlassButton>
            <WriteButton variant="primary" size="sm" icon={Check} onClick={() => save.mutate({ apiKey: typed })} loading={save.isPending} disabled={!typed} data-testid="ch-save-key">
              Save the key
            </WriteButton>
            {settings.apiKey.set && (
              <WriteButton size="sm" variant="ghost" onClick={() => save.mutate({ apiKey: null })} loading={save.isPending}>
                Remove the saved key
              </WriteButton>
            )}
          </div>
          <Toggle checked={settings.dailyCheck} onChange={(v) => save.mutate({ dailyCheck: v })} label="Check every live client company at each start and every four hours" description="Two minutes after the app opens, each company last checked over an hour ago; then, while the app is open, each company again once its last check is over four hours old. Changes are recorded, red flags raise notifications, and the company status on each client record follows the register." disabled={save.isPending} />
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">A partner or manager enters the key and turns the company check on or off. {settings.dailyCheck ? 'The company check is on.' : 'The company check is off.'}</p>
      )}
    </section>
  )
}

function StreamPanel({ settings, status }: { settings: ChSettings; status: ChWatchStatus }): JSX.Element {
  const [key, setKey] = useState('')
  const save = useApiMutation('companiesHouse.saveSettings', {
    invalidates: [...CH_QUERIES],
    onSuccess: () => {
      setKey('')
      toast.success('Streaming settings saved')
    },
    onError: (e) => toast.error('The settings couldn’t be saved', { description: e.message })
  })
  const toggleStream = (ep: ChStreamEndpoint, on: boolean): void => {
    const next = on ? [...new Set([...settings.streaming.streams, ep])] : settings.streaming.streams.filter((s) => s !== ep)
    save.mutate({ streams: next })
  }
  const typed = key.trim()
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
          <Toggle checked={settings.streaming.enabled} onChange={(v) => save.mutate({ streamingEnabled: v })} label="Follow the stream" description={settings.streaming.key.set ? `A streaming key is saved (${settings.streaming.key.hint}).` : 'Save a streaming key below.'} disabled={save.isPending} />
          <div className="max-w-xl">
            <PasswordField label={settings.streaming.key.set ? 'Replace the streaming key' : 'Streaming key'} value={key} onChange={setKey} autoComplete="new-password" testId="ch-stream-key" />
          </div>
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            <WriteButton variant="primary" size="sm" icon={Check} onClick={() => save.mutate({ streamKey: typed })} loading={save.isPending} disabled={!typed}>
              Save the streaming key
            </WriteButton>
            {settings.streaming.key.set && (
              <WriteButton size="sm" variant="ghost" onClick={() => save.mutate({ streamKey: null })} loading={save.isPending}>
                Remove the streaming key
              </WriteButton>
            )}
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium text-fg">Streams to follow</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CH_STREAM_ENDPOINTS.map((ep) => {
                const st = status.stream.streams.find((s) => s.endpoint === ep)
                return (
                  <Checkbox
                    key={ep}
                    checked={settings.streaming.streams.includes(ep)}
                    onChange={(v) => toggleStream(ep, v)}
                    label={CH_STREAM_LABELS[ep]}
                    description={settings.streaming.enabled && st && st.status !== 'idle' ? `${st.status === 'connected' ? 'Connected' : st.status === 'error' ? 'Error' : st.status.charAt(0).toUpperCase() + st.status.slice(1)}${st.events ? ` · ${plural(st.events, 'event')}` : ''}` : undefined}
                    disabled={save.isPending}
                  />
                )
              })}
            </div>
          </fieldset>
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">A partner or manager turns the stream on and chooses which streams to follow. {settings.streaming.enabled ? `Following ${plural(settings.streaming.streams.length, 'stream')}.` : 'The stream is off.'}</p>
      )}
    </section>
  )
}
