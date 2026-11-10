/**
 * The choice of filing client for a VAT number more than one live client
 * holds, drawn (07 §30.2 *VAT number on another client*, §27.4; OD-49):
 * "This VAT number is on {n} clients. Choose the one that files.", each
 * client sharing it with the one named to file marked, and **This client
 * files**, which names the client whose file this is. HMRC feeds none of
 * them until one is named. Choosing is a manager's or a partner's; anyone
 * else sees the button disabled and why. The VAT number itself is never
 * shown here. Visual only (CLAUDE.md, State Separation): it shows the
 * `shared` part of the `hmrcSync.identity` answer it is given and calls back
 * on choose; nothing is read or decided here.
 */
import { BadgeCheck, Users } from 'lucide-react'
import type { HmrcSharedVatNumber } from '@shared/contracts/hmrc'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassBadge, GlassCard } from '@renderer/components/ui'

export interface VatFilerViewProps {
  /** The client whose file this is. */
  clientId: number
  /** The live clients sharing the VAT number and the one named to file. */
  shared: HmrcSharedVatNumber
  /** While the choice is being saved. */
  choosing: boolean
  /** Names this client as the one that files for the VAT number. */
  onChoose: () => void
}

export function VatFilerView({ clientId, shared, choosing, onChoose }: VatFilerViewProps): JSX.Element {
  const filerId = shared.filer?.id ?? null
  const thisFiles = filerId === clientId
  const subtitle = shared.filer ? `${shared.filer.name} files for it` : 'No client is named to file for it yet'
  return (
    <GlassCard title="VAT number on another client" subtitle={subtitle} data-testid="client-hmrc-vat-filer">
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-fg" data-testid="client-hmrc-vat-filer-title">
          This VAT number is on {shared.clients.length} clients. Choose the one that files.
        </p>
        <ul className="flex flex-col divide-y divide-line/10" aria-label="Clients with this VAT number">
          {shared.clients.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 py-2 text-[13px]" data-testid={`client-hmrc-vat-filer-client-${c.id}`}>
              <Users size={14} strokeWidth={1.8} className="shrink-0 text-fg-muted" aria-hidden />
              <span className="text-fg">{c.name}</span>
              {c.id === clientId && (
                <GlassBadge size="sm" tone="neutral">
                  This client
                </GlassBadge>
              )}
              {c.id === filerId && (
                <GlassBadge size="sm" tone="success" dot data-testid="client-hmrc-vat-filer-files">
                  Files
                </GlassBadge>
              )}
            </li>
          ))}
        </ul>
        {!shared.filer && <p className="text-[13px] text-fg-muted">HMRC feeds the deadlines of none of these clients until one is chosen to file; the others are then shown as VAT group members.</p>}
        {thisFiles ? (
          <p className="flex items-center gap-2 text-[13px] text-success" data-testid="client-hmrc-vat-filer-this">
            <BadgeCheck size={16} strokeWidth={1.8} aria-hidden />
            This client files for the VAT number
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <div>
              <WriteButton size="sm" variant={shared.filer ? 'secondary' : 'primary'} icon={BadgeCheck} loading={choosing} disabled={!shared.canChoose} onClick={onChoose} data-print="hide">
                This client files
              </WriteButton>
            </div>
            {!shared.canChoose && shared.reason && (
              <p className="text-[13px] text-fg-muted" data-testid="client-hmrc-vat-filer-reason">
                {shared.reason}
              </p>
            )}
            <ReadOnlyNote what="choose the client that files" />
          </div>
        )}
      </div>
    </GlassCard>
  )
}
