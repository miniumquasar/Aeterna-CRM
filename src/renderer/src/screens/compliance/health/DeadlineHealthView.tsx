/**
 * Compliance → Deadlines → Health check, drawn (C6.18b; 07 §24 item 15,
 * §29.8): a panel listing each check under its section, with its count, its
 * breakdown and a link to the filtered Deadlines list; coverage's counts; and
 * when the background deadline check last finished. `Loading` while it runs,
 * `LoadProblem` with Try again if it fails. Read-only: nothing on it changes
 * data. Visual only (CLAUDE.md, State Separation): everything it shows and
 * does comes from useDeadlineHealth().
 */
import { RefreshCw } from 'lucide-react'
import { GlassBadge, GlassButton, GlassModal, Loading, LoadProblem } from '@renderer/components/ui'
import type { DeadlineHealthState, HealthCheckLine, HealthLink } from './useDeadlineHealth'

export function DeadlineHealthView({ open, close, panel, follow }: Pick<DeadlineHealthState, 'open' | 'close' | 'panel' | 'follow'>): JSX.Element {
  return (
    <GlassModal
      open={open}
      onClose={close}
      size="lg"
      title="Health check"
      description="Counts only, read from the deadlines as they are. Nothing here changes them."
      footer={
        <>
          {panel.state === 'ready' && (
            <GlassButton variant="ghost" icon={RefreshCw} onClick={panel.refresh} loading={panel.refreshing}>
              Check again
            </GlassButton>
          )}
          <GlassButton variant="primary" onClick={close}>
            Close
          </GlassButton>
        </>
      }
    >
      {panel.state === 'loading' && <Loading label="Running the health check…" />}
      {panel.state === 'error' && <LoadProblem size="sm" title="The health check couldn’t be run" error={panel.error} onRetry={panel.retry} retrying={panel.retrying} />}
      {panel.state === 'ready' && (
        <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto pr-1" data-testid="deadline-health">
          <p className="text-[13px] text-fg-muted">{panel.asOf}</p>
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg">
            <GlassBadge tone={panel.background.late ? 'warning' : 'success'} dot size="sm">
              {panel.background.late ? 'Late' : 'On time'}
            </GlassBadge>
            {panel.background.text}
          </p>
          {panel.sections.map((section) => (
            <section key={section.id} aria-labelledby={`health-${section.id}`}>
              <h3 id={`health-${section.id}`} className="mb-2 font-display text-[15px] font-semibold text-fg">
                {section.label}
              </h3>
              <ul className="flex flex-col">
                {section.checks.map((check) => (
                  <CheckItem key={check.id} check={check} follow={follow} />
                ))}
              </ul>
            </section>
          ))}
          <section aria-labelledby="health-coverage">
            <h3 id="health-coverage" className="mb-2 font-display text-[15px] font-semibold text-fg">
              Coverage
            </h3>
            <p className="text-[13px] text-fg">{panel.coverage.clients}.</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-fg">
              <GlassBadge tone={panel.coverage.unexplained === 0 ? 'success' : 'warning'} dot size="sm">
                {panel.coverage.unexplained === 0 ? 'None' : 'Look at'}
              </GlassBadge>
              {panel.coverage.unexplainedText}
            </p>
            {panel.coverage.reasons.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 pl-4 text-[13px] text-fg-muted">
                {panel.coverage.reasons.map((r) => (
                  <li key={r.text} className="list-disc">
                    {r.text}: <span className="tabular">{r.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </GlassModal>
  )
}

function LinkButton({ link, follow }: { link: HealthLink; follow: (link: HealthLink) => void }): JSX.Element {
  return (
    <GlassButton size="sm" variant="ghost" onClick={() => follow(link)}>
      {link.label}
    </GlassButton>
  )
}

function CheckItem({ check, follow }: { check: HealthCheckLine; follow: (link: HealthLink) => void }): JSX.Element {
  return (
    <li className="hairline border-b py-2.5 last:border-b-0" data-check={check.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-fg">{check.title}</p>
          <p className="tabular text-[13px] font-medium text-fg">{check.count}</p>
        </div>
        <div className="flex items-center gap-2">
          <GlassBadge tone={check.tone} dot size="sm">
            {check.status}
          </GlassBadge>
          {check.link && <LinkButton link={check.link} follow={follow} />}
        </div>
      </div>
      {check.parts.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 pl-4 text-[13px] text-fg-muted">
          {check.parts.map((part, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className="list-item list-disc">
                {part.label}: <span className="tabular">{part.count}</span>
              </span>
              {part.link && <LinkButton link={part.link} follow={follow} />}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
