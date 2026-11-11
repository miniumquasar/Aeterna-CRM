/**
 * Settings → HMRC → Sync's shadow mode, drawn (07 §29.4, §29.11, §30.1,
 * §30.7): **HMRC may update deadlines** (`off`, `pilot` with the **Pilot
 * clients**, `all`), each position enabled only once shadow mode is signed off
 * for it; the shadow ledger, client by client, with how far each is towards
 * the sign-off (days, looks, differences explained) and the sign-offs that
 * count; **What HMRC would change**, client by client, with *explained* per
 * difference; and **Held changes**, with Accept and Reject for a partner and
 * read-only for a manager, and under each client the rejections still in
 * force ("Rejected on {date} by {name}", OD-71), which have no buttons. Visual only (CLAUDE.md, State Separation):
 * everything it shows and does comes from useHmrcShadow().
 */
import { CircleCheck, CircleDashed, PauseCircle, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { HmrcRejectedChangeInfo, HmrcShadowDiffEntry, HmrcShadowLedgerInfo, HmrcSyncDiffEntry } from '@shared/contracts/hmrc'
import { formatInstant } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { Checkbox, EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, Segmented } from '@renderer/components/ui'
import { formatCount, formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { HMRC_ENVIRONMENT_LABELS } from './useHmrcSettings'
import { explainKey, HMRC_FEED_LABELS, type HmrcHeldClient, type HmrcShadowClient, type HmrcShadowReady, type HmrcShadowState } from './useHmrcShadow'

const CHANGE_WORDS: Record<HmrcSyncDiffEntry['change'], string> = {
  added: 'Would add',
  closed: 'Would close as received',
  moved: 'Would move the due date',
  reversioned: 'Would update',
  superseded: 'Would supersede',
  removed: 'Would remove',
  held: 'Would hold for a partner'
}

/** "VAT return for the period ending 31 Mar 2026; due 7 May 2026 → 9 May 2026". */
export function diffWords(d: HmrcSyncDiffEntry): string {
  const kind = DEADLINE_KIND_INFO[d.kind as DeadlineKind]?.label ?? d.kind
  const due = d.dueBefore !== d.dueAfter && (d.dueBefore || d.dueAfter) ? `due ${d.dueBefore ? formatDate(d.dueBefore) : 'none'} → ${d.dueAfter ? formatDate(d.dueAfter) : 'none'}` : d.dueAfter ? `due ${formatDate(d.dueAfter)}` : null
  const status = d.statusBefore !== d.statusAfter && (d.statusBefore || d.statusAfter) ? `${d.statusBefore ?? 'none'} → ${d.statusAfter ?? 'none'}` : null
  return [`${kind} for the period ending ${formatDate(d.periodEnd)}`, due, status].filter(Boolean).join('; ')
}

export function ShadowView(props: HmrcShadowState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading HMRC’s shadow mode…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="HMRC’s shadow mode couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <section aria-labelledby="hmrc-shadow-heading" className="flex flex-col gap-4" data-testid="hmrc-shadow">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="hmrc-shadow-heading" className="font-display text-[15px] font-semibold text-fg">
            Shadow mode and held changes
          </h3>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            HMRC’s {HMRC_ENVIRONMENT_LABELS[props.status.environment].toLowerCase()}, as at {formatDateTime(props.status.asAt)}.
            {!props.canDecide && ' A partner makes these decisions; you can see them.'}
          </p>
        </div>
        <GlassButton size="sm" variant="ghost" icon={RefreshCw} onClick={props.refresh} loading={props.refreshing} data-print="hide">
          Refresh
        </GlassButton>
      </div>
      <Feed s={props} />
      <Ledger s={props} />
      <Differences s={props} />
      <Held s={props} />
    </section>
  )
}

function Feed({ s }: { s: HmrcShadowReady }): JSX.Element {
  const feed = s.status.feed
  const blocked = s.feedOptions.filter((o) => o.why !== null && o.mode !== feed.mode)
  return (
    <GlassCard padding="sm" title="HMRC may update deadlines" subtitle="Off keeps HMRC in shadow mode: every look is compared and nothing changes. Pilot and Every client open only after shadow mode is signed off." data-testid="hmrc-feed">
      <div className="flex flex-col gap-3">
        <Segmented
          label="HMRC may update deadlines"
          value={feed.mode}
          onChange={s.setFeed}
          options={s.feedOptions.map((o) => ({ value: o.mode, label: o.label, disabled: !o.enabled || s.settingFeed }))}
        />
        {blocked.length > 0 && (
          <ul className="flex flex-col gap-1 text-[12px] text-fg-muted" data-testid="hmrc-feed-why">
            {blocked.map((o) => (
              <li key={o.mode}>
                {HMRC_FEED_LABELS[o.mode]}: {o.why}
              </li>
            ))}
          </ul>
        )}
        {feed.resetAt && <p className="text-[12px] text-fg-muted">Returned to off on {formatDateTime(feed.resetAt)}, when the environment, the agent services account, the parser or HMRC’s rules changed.</p>}
        <div data-testid="hmrc-pilot">
          <p className="text-[13px] font-medium text-fg">Pilot clients</p>
          {feed.pilot.length === 0 ? (
            <p className="text-[13px] text-fg-muted">No client is on the pilot yet.</p>
          ) : (
            <ul className="mt-1 flex flex-wrap gap-2" aria-label="Pilot clients">
              {feed.pilot.map((c) => (
                <li key={c.id} className="glass-sunken inline-flex items-center gap-1.5 rounded-lg py-1 pl-2.5 pr-1 text-[13px] text-fg" data-testid={`hmrc-pilot-${c.id}`}>
                  <span>{c.name}</span>
                  <span className="font-mono text-[12px] text-fg-muted">{c.code}</span>
                  {s.canDecide && (
                    <GlassButton size="sm" variant="ghost" icon={X} iconOnly aria-label={`Take ${c.name} off the pilot`} onClick={() => s.removeFromPilot(c.id)} loading={s.removingId === c.id} data-print="hide" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </GlassCard>
  )
}

function LedgerRow({ row, s }: { row: HmrcShadowLedgerInfo; s: HmrcShadowReady }): JSX.Element {
  const onPilot = s.status.feed.pilot.some((c) => c.id === row.client.id)
  const choosable = s.canDecide && row.ready && !onPilot
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]" data-testid={`hmrc-ledger-${row.client.id}`}>
      {choosable ? (
        <Checkbox checked={s.chosen.includes(row.client.id)} onChange={() => s.toggleChosen(row.client.id)} aria-label={`Choose ${row.client.name}`} />
      ) : row.ready ? (
        <CircleCheck size={14} aria-hidden className="text-success" />
      ) : (
        <CircleDashed size={14} aria-hidden className="text-fg-muted" />
      )}
      <span className="text-fg">{row.client.name}</span>
      <span className="font-mono text-[12px] text-fg-muted">{row.client.code}</span>
      <span className="text-fg-muted">
        {plural(row.looks, 'look')} over {plural(row.days, 'day')}; {plural(row.differences, 'difference')}, {formatCount(row.unexplained)} not explained
      </span>
      {onPilot ? (
        <GlassBadge tone="accent" size="sm">
          On the pilot
        </GlassBadge>
      ) : row.ready ? (
        <GlassBadge tone="success" size="sm">
          Ready to sign off
        </GlassBadge>
      ) : (
        <GlassBadge tone="neutral" size="sm">
          Not ready
        </GlassBadge>
      )}
      {row.why && <span className="w-full pl-6 text-[12px] text-fg-muted">{row.why}</span>}
    </li>
  )
}

function Ledger({ s }: { s: HmrcShadowReady }): JSX.Element {
  const { ledger, needs, signOffs } = s.status
  return (
    <GlassCard
      padding="sm"
      title="Shadow ledger"
      subtitle={`Before a sign-off: at least ${plural(needs.days, 'day')} and ${plural(needs.looks, 'look')} in shadow mode, with every difference explained.`}
      actions={
        s.canDecide ? (
          <div className="flex flex-wrap gap-2" data-print="hide">
            <GlassButton size="sm" variant="secondary" icon={ShieldCheck} onClick={s.signOffChosen} disabled={s.chosen.length === 0} loading={s.signingOff === 'pilot'} data-testid="hmrc-sign-off-pilot">
              Sign off and add to the pilot
            </GlassButton>
            <GlassButton size="sm" variant="secondary" onClick={s.signOffAll} disabled={ledger.length === 0} loading={s.signingOff === 'all'} data-testid="hmrc-sign-off-all">
              Sign off every client
            </GlassButton>
          </div>
        ) : undefined
      }
      data-testid="hmrc-ledger"
    >
      <div className="flex flex-col gap-3">
        {ledger.length === 0 ? (
          <p className="text-[13px] text-fg-muted">No shadow look has run yet. The ledger fills as HMRC is asked about each client.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line/60" aria-label="Shadow ledger">
            {ledger.map((row) => (
              <LedgerRow key={row.client.id} row={row} s={s} />
            ))}
          </ul>
        )}
        {signOffs.length > 0 && (
          <div data-testid="hmrc-sign-offs">
            <p className="text-[13px] font-medium text-fg">Sign-offs that count</p>
            <ul className="mt-1 flex flex-col gap-1 text-[13px] text-fg-muted">
              {signOffs.map((o) => (
                <li key={`${o.at}-${o.scope}`}>
                  {o.scope === 'all' ? 'Every client' : `The pilot: ${o.clients.map((c) => c.name).join(', ')}`}, by {o.by.name} on {formatDateTime(o.at)}, over {plural(o.runIds.length, 'look')}.
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </GlassCard>
  )
}

function DiffLine({ d, resultId, index, s }: { d: HmrcShadowDiffEntry; resultId: number; index: number; s: HmrcShadowReady }): JSX.Element {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[13px]" data-testid={`hmrc-difference-${resultId}-${index}`}>
      <span className="font-medium text-fg">{CHANGE_WORDS[d.change]}</span>
      <span className="text-fg-muted">{diffWords(d)}</span>
      {d.explained ? (
        <GlassBadge tone="success" size="sm" icon={CircleCheck}>
          Explained by {d.explained.by.name}, {formatDateTime(d.explained.at)}
          {d.explained.note ? `: ${d.explained.note}` : ''}
        </GlassBadge>
      ) : s.canExplain ? (
        <GlassButton size="sm" variant="ghost" onClick={() => s.explain(resultId, index)} loading={s.explaining === explainKey(resultId, index)} data-print="hide">
          Mark explained
        </GlassButton>
      ) : (
        <GlassBadge tone="warning" size="sm">
          Not explained
        </GlassBadge>
      )}
    </li>
  )
}

function ClientDifferences({ c, s }: { c: HmrcShadowClient; s: HmrcShadowReady }): JSX.Element {
  return (
    <li className="flex flex-col gap-2 py-3" data-testid={`hmrc-shadow-client-${c.client.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-fg">{c.client.name}</span>
        <span className="font-mono text-[12px] text-fg-muted">{c.client.code}</span>
        <GlassBadge tone={c.unexplained > 0 ? 'warning' : 'success'} size="sm">
          {c.unexplained > 0 ? `${formatCount(c.unexplained)} of ${plural(c.differences, 'difference')} not explained` : c.differences > 0 ? 'Every difference explained' : 'No difference'}
        </GlassBadge>
      </div>
      {c.results.map((r) => (
        <div key={r.resultId} className="flex flex-col gap-1 pl-4">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-fg-muted">
            <span>Look of {formatDateTime(r.startedAt)}</span>
            {s.canExplain && r.diff.some((d) => d.explained === null) && (
              <GlassButton size="sm" variant="ghost" onClick={() => s.explain(r.resultId, null)} loading={s.explaining === explainKey(r.resultId, null)} data-print="hide">
                Mark all explained
              </GlassButton>
            )}
          </div>
          {r.diff.length === 0 ? (
            <p className="text-[13px] text-fg-muted">HMRC would change nothing.</p>
          ) : (
            <ul className="flex flex-col" aria-label={`What HMRC would change for ${c.client.name}`}>
              {r.diff.map((d, i) => (
                <DiffLine key={i} d={d} resultId={r.resultId} index={i} s={s} />
              ))}
            </ul>
          )}
        </div>
      ))}
    </li>
  )
}

function Differences({ s }: { s: HmrcShadowReady }): JSX.Element {
  return (
    <GlassCard
      padding="sm"
      title="What HMRC would change"
      subtitle="Every addition, closure, supersession, removal, change of key and due-date move counts. Compare each with the agent services account before it is explained."
      actions={<Checkbox checked={s.unexplainedOnly} onChange={s.setUnexplainedOnly} label="Only those not explained" />}
      data-testid="hmrc-differences"
    >
      {s.clients.length === 0 ? (
        <EmptyState size="sm" title={s.unexplainedOnly ? 'Every difference is explained' : 'No shadow look yet'} body={s.unexplainedOnly ? undefined : 'While HMRC may not update deadlines, each look records here what it would have changed.'} />
      ) : (
        <ul className="flex flex-col divide-y divide-line/60" aria-label="What HMRC would change, client by client">
          {s.clients.map((c) => (
            <ClientDifferences key={c.client.id} c={c} s={s} />
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

/** What a rejection covers, in words: "2 answers from HMRC and 1 deadline change". */
function rejectedCovers(r: HmrcRejectedChangeInfo): string {
  const parts = [r.answers > 0 ? `${plural(r.answers, 'answer')} from HMRC` : null, r.steps.length > 0 ? plural(r.steps.length, 'deadline change') : null].filter(Boolean)
  return parts.length > 0 ? parts.join(' and ') : 'The change'
}

/** A rejection still in force (OD-71): when, by whom, the note and what it covers. Nothing to decide, so no buttons. */
function RejectedLine({ r }: { r: HmrcRejectedChangeInfo }): JSX.Element {
  return (
    <li className="flex flex-col gap-1 text-[13px] text-fg-muted" data-testid="hmrc-rejected">
      <span className="flex flex-wrap items-center gap-2">
        <GlassBadge tone="neutral" icon={X}>
          Rejected
        </GlassBadge>
        <span className="text-fg">
          Rejected on {formatInstant(r.at, { time: false })} by {r.by}
        </span>
      </span>
      {r.note && <span>Note: {r.note}</span>}
      <span>{rejectedCovers(r)}. Not asked again until HMRC’s answer or the record changes.</span>
      {r.steps.length > 0 && (
        <ul className="flex flex-col gap-1 pl-4">
          {r.steps.map((st) => (
            <li key={st.deadlineId}>{st.detail ?? `A change to deadline ${st.deadlineId}`}</li>
          ))}
        </ul>
      )}
    </li>
  )
}

function HeldClient({ c, s }: { c: HmrcHeldClient; s: HmrcShadowReady }): JSX.Element {
  const h = c.held
  return (
    <li className="flex flex-col gap-2 py-3" data-testid={`hmrc-held-${c.client.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{c.client.name}</span>
          <span className="font-mono text-[12px] text-fg-muted">{c.client.code}</span>
          {h && <span className="text-[12px] text-fg-muted">{plural(h.answers, 'answer')} from HMRC waiting</span>}
        </div>
        {h && s.held.canDecide && (
          <div className="flex gap-2" data-print="hide">
            <GlassButton size="sm" variant="secondary" onClick={() => s.accept(c.client)} loading={s.decidingId === c.client.id} disabled={s.decidingId !== null && s.decidingId !== c.client.id}>
              Accept
            </GlassButton>
            <GlassButton size="sm" variant="ghost" onClick={() => s.reject(c.client)} disabled={s.decidingId !== null}>
              Reject
            </GlassButton>
          </div>
        )}
      </div>
      {h && (h.diff.length > 0 || h.steps.length > 0) && (
        <ul className="flex flex-col gap-1 pl-4 text-[13px] text-fg-muted" aria-label={`Changes held for ${c.client.name}`}>
          {h.diff.map((d, i) => (
            <li key={`d${i}`}>
              <span className="text-fg">{CHANGE_WORDS[d.change]}</span> {diffWords(d)}
            </li>
          ))}
          {h.steps.map((st) => (
            <li key={`s${st.deadlineId}`}>{st.detail ?? `A change to deadline ${st.deadlineId}`}</li>
          ))}
        </ul>
      )}
      {c.rejected.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={`Changes rejected for ${c.client.name}`}>
          {c.rejected.map((r, i) => (
            <RejectedLine key={`${r.at}:${i}`} r={r} />
          ))}
        </ul>
      )}
    </li>
  )
}

function Held({ s }: { s: HmrcShadowReady }): JSX.Element {
  const held = s.heldClients
  return (
    <GlassCard
      padding="sm"
      title="Held changes"
      subtitle={s.held.canDecide ? 'Changes the breaker held because a look would close or move too much at once. Accept or reject each client’s.' : 'Changes the breaker held because a look would close or move too much at once. A partner accepts or rejects them.'}
      data-testid="hmrc-held"
    >
      {held.length === 0 ? (
        <EmptyState size="sm" icon={PauseCircle} title="Nothing is held" />
      ) : (
        <ul className="flex flex-col divide-y divide-line/60" aria-label="Held changes">
          {held.map((h) => (
            <HeldClient key={h.client.id} c={h} s={s} />
          ))}
        </ul>
      )}
    </GlassCard>
  )
}
