/**
 * Import corrections (07 §4): what the import held back, to attach, file or
 * discard. The header, the four tiles (Email addresses held, Historic
 * periods, Logins waiting, Data issues), the assurance sentence that nothing
 * is lost, and the tabs for email addresses, history, logins, data issues
 * and what was left out, on the tab its route names (`params.tab`). No
 * sidebar entry: reached from Import, Settings → Import, the import's done
 * panel and Go to…. Partners only (OD-19 (a)). Nothing opens a dialog or
 * asks for a password when it opens. Visual only: every call is in
 * useCorrections.ts. Owned by the import domain.
 */
import { ArchiveRestore, CircleCheck, History, KeyRound, ListX, Mail, TriangleAlert, type LucideIcon } from 'lucide-react'
import { EmptyState, Loading, LoadProblem, PageHeader, StatTile, Tabs, type TabItem } from '@renderer/components/ui'
import type { ScreenProps } from '@renderer/navigation/routes'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { useCorrections, type CorrectionsReady, type CorrectionsTab, type CorrectionsTiles } from './useCorrections'

const TAB_LABELS: readonly { id: CorrectionsTab; label: string; icon: LucideIcon }[] = [
  { id: 'emails', label: 'Email addresses', icon: Mail },
  { id: 'history', label: 'History', icon: History },
  { id: 'logins', label: 'Logins', icon: KeyRound },
  { id: 'issues', label: 'Data issues', icon: TriangleAlert },
  { id: 'leftOut', label: 'Left out', icon: ListX }
]

export default function CorrectionsScreen({ params }: Partial<ScreenProps>): JSX.Element {
  const c = useCorrections(params)
  const header = <PageHeader title="Import corrections" icon={ArchiveRestore} subtitle="What the import held back, to attach, file or discard" />
  if (c.state === 'loading')
    return (
      <>
        {header}
        <Loading label="Reading what the import held back…" />
      </>
    )
  if (c.state === 'error')
    return (
      <>
        {header}
        <LoadProblem title="What the import held back couldn’t be read" error={c.error} onRetry={c.retry} retrying={c.retrying} />
      </>
    )
  return (
    <>
      {header}
      <div className="flex flex-col gap-[var(--gap-section)]">
        <Tiles tiles={c.tiles} />
        <p className="max-w-3xl text-[13px] leading-5 text-fg-muted" data-testid="corrections-assurance">
          {c.assurance}
        </p>
        {c.nothingWaiting && (
          <EmptyState
            icon={CircleCheck}
            tone="success"
            title="Nothing is waiting"
            body="Every email address has been attached or discarded, every historic period dealt with, and the workbook’s logins are in the vault."
          />
        )}
        <Tabs tabs={tabsOf(c.tiles)} value={c.tab} onChange={c.setTab} label="Import corrections" idBase="corrections">
          <TabBody c={c} />
        </Tabs>
      </div>
    </>
  )
}

/** The tabs, each with how many wait there. */
function tabsOf(t: CorrectionsTiles): TabItem[] {
  const badges: Record<CorrectionsTab, number> = {
    emails: t.emails.held,
    history: t.historic?.periods ?? 0,
    logins: t.logins.total ?? t.logins.heldNoClient,
    issues: t.issues.open,
    leftOut: 0
  }
  return TAB_LABELS.map((tab) => ({ ...tab, badge: badges[tab.id] > 0 ? formatCount(badges[tab.id]) : undefined }))
}

function Tiles({ tiles: t }: { tiles: CorrectionsTiles }): JSX.Element {
  const w = t.logins.waiting
  return (
    <section aria-label="What the import held back" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatTile
        label="Email addresses held"
        value={formatCount(t.emails.held, '0')}
        icon={Mail}
        tone={t.emails.held ? 'warning' : 'neutral'}
        hint={t.emails.nextExpiry ? `Deleted on ${formatDate(t.emails.nextExpiry)}` : 'None held'}
      />
      <StatTile
        label="Historic periods"
        value={t.historic ? formatCount(t.historic.periods, '0') : '—'}
        countUp={!!t.historic}
        icon={History}
        hint={t.historic ? `On ${plural(t.historic.clients, 'client')}` : 'On each client’s file, as history'}
      />
      <StatTile
        label="Logins waiting"
        value={t.logins.total === null ? 'Not checked' : formatCount(t.logins.total, '0')}
        countUp={t.logins.total !== null}
        icon={KeyRound}
        tone={t.logins.total ? 'warning' : 'neutral'}
        hint={
          w
            ? `${formatCount(w.needsPermission, '0')} need permission · ${formatCount(w.noClient, '0')} no client · ${formatCount(w.switchOff, '0')} switch off`
            : t.logins.heldNoClient
              ? `${plural(t.logins.heldNoClient, 'login')} with no client held; choose the workbook on the Logins tab for the rest`
              : 'Choose the workbook on the Logins tab to check'
        }
      />
      <StatTile
        label="Data issues"
        value={formatCount(t.issues.open, '0')}
        icon={TriangleAlert}
        tone={t.issues.needFixing ? 'danger' : 'neutral'}
        hint={t.issues.needFixing ? `${formatCount(t.issues.needFixing)} need${t.issues.needFixing === 1 ? 's' : ''} fixing` : 'None need fixing'}
      />
    </section>
  )
}

/** The chosen tab: how much waits there, or its empty state (07 §4.2). */
function TabBody({ c }: { c: CorrectionsReady }): JSX.Element {
  const t = c.tiles
  switch (c.tab) {
    case 'history':
      return t.historic && t.historic.periods === 0 ? (
        <EmptyState size="sm" icon={History} tone="success" title="No historic periods" />
      ) : (
        <EmptyState
          size="sm"
          icon={History}
          title={t.historic ? `${plural(t.historic.periods, 'historic period')} on ${plural(t.historic.clients, 'client')}` : 'Historic periods'}
          body="These were listed in the workbook with no outcome. They are on each client’s file as history and not on the worklist."
        />
      )
    case 'logins':
      return t.logins.total === 0 && t.logins.heldNoClient === 0 ? (
        <EmptyState size="sm" icon={KeyRound} tone="success" title="No logins waiting" />
      ) : (
        <EmptyState
          size="sm"
          icon={KeyRound}
          title={t.logins.total === null ? 'The workbook’s logins' : `${plural(t.logins.total, 'login')} waiting`}
          body="Passwords and login IDs are loaded into the vault from the workbook, whenever you choose, after each client’s permission is on record."
        />
      )
    case 'issues':
      return t.issues.open === 0 ? (
        <EmptyState size="sm" icon={TriangleAlert} tone="success" title="No data issues are open" />
      ) : (
        <EmptyState
          size="sm"
          icon={TriangleAlert}
          title={`${plural(t.issues.open, 'data issue')} open`}
          body={t.issues.needFixing ? `${formatCount(t.issues.needFixing)} need${t.issues.needFixing === 1 ? 's' : ''} fixing.` : 'None need fixing.'}
        />
      )
    case 'leftOut':
      return <EmptyState size="sm" icon={ListX} title="Left out on purpose" body="Anything you left out of an import comes in when you run the import again without it: only what is missing is added." />
    default:
      return t.emails.held === 0 ? (
        <EmptyState size="sm" icon={Mail} tone="success" title="No email addresses are held" />
      ) : (
        <EmptyState
          size="sm"
          icon={Mail}
          title={`${plural(t.emails.held, 'email address', 'email addresses')} held`}
          body={t.emails.nextExpiry ? `To attach to a client or discard; the first are deleted on ${formatDate(t.emails.nextExpiry, 'long')}.` : 'To attach to a client or discard.'}
        />
      )
  }
}
