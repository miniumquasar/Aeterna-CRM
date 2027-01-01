/**
 * Chasers due, drawn: each client who is to be asked again, with what they
 * owe and when they were last asked for it, and the ways to ask. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useChasersTab(). Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { BellRing, CheckCheck, ClipboardCheck, Mail, MessageCircle } from 'lucide-react'
import type { OnboardingChaser } from '@shared/contracts/onboarding'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassButton, GlassCard, LoadProblem, Loading } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import type { ChasersTabState } from './useChasersTab'

export interface ChasersTabViewProps extends ChasersTabState {
  /** The reminder that is being written, drawn. */
  dialog?: ReactNode
}

const askedWords = (s: OnboardingChaser['steps'][number]): string =>
  s.lastAskedOn === null ? `Not asked for yet; open since ${formatDate(s.openSince)}` : `Asked ${s.timesAsked === 1 ? 'once' : `${s.timesAsked} times`}, last on ${formatDate(s.lastAskedOn)}`

export function ChasersTabView({ chasers, problem, openClient, write, asked, busy, dialog }: ChasersTabViewProps): JSX.Element {
  if (problem) return <LoadProblem title="Whom to ask again couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (!chasers) return <Loading label="Loading whom to ask again…" />
  return (
    <>
      {chasers.length === 0 ? (
        <EmptyState icon={BellRing} title="Nobody to ask again today" body="A client being onboarded comes up here when something they owe has been open for a while, and again if it still is. You write to them; nothing is sent by itself." />
      ) : (
        <ul className="flex flex-col gap-[var(--gap-section)]" aria-label="Clients to ask again" data-testid="chasers">
          {chasers.map((c) => (
            <li key={c.client.id}>
              <GlassCard
                title={c.client.name}
                subtitle={c.client.assignedTo ? `Looked after by ${c.client.assignedTo.name}` : 'Nobody looks after them yet'}
                padding="sm"
                actions={
                  <GlassButton size="sm" variant="ghost" icon={ClipboardCheck} onClick={() => openClient(c)}>
                    Their checklist
                  </GlassButton>
                }
              >
                <ul className="hairline flex flex-col divide-y" aria-label={`What ${c.client.name} owes`}>
                  {c.steps.map((s) => (
                    <li key={s.id} className="py-2">
                      <span className="block text-sm text-fg">{s.label}</span>
                      <span className="block text-xs text-fg-muted">{askedWords(s)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`Ways to ask ${c.client.name}`} data-print="hide">
                  <WriteButton size="sm" variant="primary" icon={Mail} disabled={busy} onClick={() => write(c, 'email')} data-testid="chaser-email">
                    Email them
                  </WriteButton>
                  <WriteButton size="sm" icon={MessageCircle} disabled={busy} onClick={() => write(c, 'whatsapp')}>
                    WhatsApp
                  </WriteButton>
                  <WriteButton size="sm" variant="ghost" icon={CheckCheck} disabled={busy} onClick={() => asked(c)} title="You rang or saw them: they come up again after the usual days" data-testid="chaser-asked">
                    I have asked them
                  </WriteButton>
                </div>
              </GlassCard>
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </>
  )
}
