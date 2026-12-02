/**
 * Licence: where the licence stands (the big validity date, the days left,
 * whose it is), the notices that apply now, entering a key, the keys
 * entered on this PC, what happens when a licence ends, how to buy or
 * renew, and this PC's machine code. Everyone sees it; partners and
 * managers enter keys. Reached from Settings → Licence, the licence banner,
 * a reminder and Go to…. Owned by the licence domain.
 */
import { Copy, KeyRound, Mail, MonitorSmartphone, Phone } from 'lucide-react'
import type { LicenceStatus } from '@shared/contracts/licence'
import { licenceLabel } from '@shared/domain/licence-keys'
import { formatCivilDate } from '@shared/domain/dates'
import { SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import { KeyHistory } from '@renderer/components/licence/KeyHistory'
import { LicenceNotices, LicenceSummary } from '@renderer/components/licence/LicenceSummary'
import { useCanEnterKeys, useLicenceStatus } from '@renderer/components/licence/useLicence'
import { PRICE, READ_ONLY_POINTS } from '@renderer/components/licence/words'
import { GlassButton, GlassCard, Loading, LoadProblem, PageHeader, Reference, Skeleton, VisuallyHidden, toast } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import type { ScreenProps } from '@renderer/navigation/routes'
import { useAuthStatus } from '@renderer/stores/session'

const TITLE = 'Licence'

export default function LicenceScreen(_props: ScreenProps): JSX.Element {
  const status = useLicenceStatus()
  const firmName = useAuthStatus().data?.firmName ?? null
  if (status.isPending) {
    return (
      <>
        <PageHeader title={TITLE} subtitle="The licence, its validity and key entry" icon={KeyRound} />
        <Loading label="Reading the licence…" />
      </>
    )
  }
  if (status.isError) {
    return (
      <>
        <PageHeader title={TITLE} subtitle="The licence, its validity and key entry" icon={KeyRound} />
        <LoadProblem title="The licence couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      </>
    )
  }
  return <Licence status={status.data} firmName={firmName} />
}

function subtitleFor(s: LicenceStatus): string {
  if (s.state === 'trial') return s.licensedTo && s.pendingFrom ? `On the free trial; licensed to ${s.licensedTo} from ${formatCivilDate(s.pendingFrom)}` : 'On the free trial'
  if (s.state === 'trial_expired') return 'The free trial has ended'
  if (s.state === 'grace') return s.licensedTo ? `The licence for ${s.licensedTo} has ended: grace until ${formatCivilDate(s.graceEndsOn)}` : 'The licence has ended'
  if (s.state === 'expired') return s.licensedTo ? `The licence for ${s.licensedTo} has ended` : 'The licence has ended'
  return licenceLabel(s)
}

function Licence({ status, firmName }: { status: LicenceStatus; firmName: string | null }): JSX.Element {
  const canEnter = useCanEnterKeys()
  const keys = useApiQuery('licence.keys', undefined)
  const machineCode = keys.data?.machineCode ?? null
  return (
    <>
      <PageHeader title={TITLE} subtitle={subtitleFor(status)} icon={KeyRound} />
      <div className="flex flex-col gap-5">
        <LicenceNotices status={status} machineCode={machineCode} />
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="flex min-w-0 flex-col gap-5">
            <LicenceSummary status={status} firmName={firmName} />
            <GlassCard
              title="Enter a licence key"
              subtitle={status.state === 'licensed' ? 'A renewal, or the same key on another PC. Renewing early loses nothing.' : 'The key Bitopi emailed the firm. The same key goes on every PC.'}
            >
              {!status.configured ? (
                <p className="text-[13px] leading-5 text-fg-muted">This copy of AETERNA CRM can’t check keys yet; the notice above says what to do.</p>
              ) : canEnter ? (
                <KeyEntry development={status.development} />
              ) : (
                <p className="text-[13px] leading-5 text-fg-muted">A partner or manager enters licence keys. Ask one to enter the firm’s key here, or in Settings → Licence.</p>
              )}
            </GlassCard>
          </div>
          <aside className="flex min-w-0 flex-col gap-5" aria-label="About the licence">
            <GlassCard title="When a licence ends">
              <ul className="flex flex-col gap-2.5">
                {READ_ONLY_POINTS.map((point) => (
                  <li key={point} className="flex gap-2.5 text-[13px] leading-5 text-fg-muted">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-fg-subtle" aria-hidden />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </GlassCard>
            <GlassCard title="Buying or renewing">
              <p className="text-[13px] leading-5 text-fg-muted">
                One licence covers the whole firm, on every PC, for <span className="font-semibold text-fg">{PRICE}</span>. Bitopi emails the key; a renewal’s year starts the day after the
                current one ends.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <GlassButton
                  icon={Mail}
                  fullWidth
                  className="justify-start"
                  onClick={() => window.open(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`AETERNA CRM licence${status.licensedTo ? ` for ${status.licensedTo}` : firmName ? ` for ${firmName}` : ''}`)}`)}
                >
                  Email {SUPPORT_EMAIL}
                </GlassButton>
                <p className="flex items-center gap-2 px-1 text-[13px] text-fg-muted">
                  <Phone size={14} aria-hidden className="text-fg-subtle" />
                  Or call <span className="tabular-nums text-fg">{SUPPORT_PHONE}</span>
                </p>
              </div>
            </GlassCard>
            <GlassCard title="This PC" subtitle="Bitopi needs its code only for a key made for one PC, or a clock reset.">
              {machineCode ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5">
                    <MonitorSmartphone size={16} aria-hidden className="text-fg-subtle" />
                    <Reference label="Machine code" className="text-[15px] font-semibold text-fg">
                      {machineCode}
                    </Reference>
                  </span>
                  <GlassButton size="sm" icon={Copy} onClick={() => void copyMachineCode(machineCode)}>
                    Copy
                  </GlassButton>
                </div>
              ) : keys.isError ? (
                <p className="text-[13px] text-fg-muted">The machine code couldn’t be read. Choose Try again under Keys on this PC.</p>
              ) : (
                <Skeleton width="12rem" height={20} />
              )}
            </GlassCard>
          </aside>
        </div>
        <GlassCard title="Keys on this PC" subtitle="Every key entered here, and whether it counts today.">
          {keys.isPending ? (
            <>
              <Skeleton lines={3} width="100%" height={28} />
              <VisuallyHidden>Loading the keys…</VisuallyHidden>
            </>
          ) : keys.isError ? (
            <LoadProblem size="sm" title="The keys couldn’t be read" error={keys.error} onRetry={() => void keys.refetch()} retrying={keys.isFetching} />
          ) : (
            <KeyHistory keys={keys.data.keys} canEnterKeys={keys.data.canEnterKeys} />
          )}
        </GlassCard>
      </div>
    </>
  )
}

async function copyMachineCode(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code)
    toast.success('Machine code copied')
  } catch {
    toast.error('The machine code couldn’t be copied', { description: 'Select it and copy it with Ctrl+C instead.' })
  }
}
