/**
 * The Licence screen, drawn: where the licence stands (the big validity
 * date, the days left, whose it is), the notices that apply now, entering a
 * key, what happens when a licence ends, how to buy or renew, this PC's
 * machine code with Copy, and the keys entered on this PC; the problem with
 * Try again, and the loading states. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useLicenceScreen(), and the container fills the slot for the key box.
 * Owned by the licence domain.
 */
import type { ReactNode } from 'react'
import { Copy, KeyRound, Mail, MonitorSmartphone, Phone } from 'lucide-react'
import type { LicenceStatus } from '@shared/contracts/licence'
import { SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'
import { KeyHistory } from '@renderer/components/licence/KeyHistory'
import { LicenceNotices, LicenceSummary } from '@renderer/components/licence/LicenceSummary'
import { PRICE, READ_ONLY_POINTS } from '@renderer/components/licence/words'
import { GlassButton, GlassCard, Loading, LoadProblem, PageHeader, Reference, Skeleton, VisuallyHidden } from '@renderer/components/ui'
import type { LicenceScreenState } from './useLicenceScreen'

const TITLE = 'Licence'

export interface LicenceScreenViewProps extends LicenceScreenState {
  /** The key box (KeyEntry) while `keyBox` is set, filled by the container. */
  keyEntry: ReactNode
}

export function LicenceScreenView({ keyEntry, ...s }: LicenceScreenViewProps): JSX.Element {
  return (
    <>
      <PageHeader title={TITLE} subtitle={s.subtitle} icon={KeyRound} />
      {s.problem ? (
        <LoadProblem title="The licence couldn’t be read" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      ) : !s.licence ? (
        <Loading label="Reading the licence…" />
      ) : (
        <Licence s={s} status={s.licence} keyEntry={keyEntry} />
      )}
    </>
  )
}

function Licence({ s, status, keyEntry }: { s: LicenceScreenState; status: LicenceStatus; keyEntry: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col gap-5">
      <LicenceNotices status={status} machineCode={s.machineCode} />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <LicenceSummary status={status} firmName={s.firmName} />
          <GlassCard
            title="Enter a licence key"
            subtitle={status.state === 'licensed' ? 'A renewal, or the same key on another PC. Renewing early loses nothing.' : 'The key Bitopi emailed the firm. The same key goes on every PC.'}
          >
            {!status.configured ? (
              <p className="text-[13px] leading-5 text-fg-muted">This copy of AETERNA CRM can’t check keys yet; the notice above says what to do.</p>
            ) : s.keyBox ? (
              keyEntry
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
              <GlassButton icon={Mail} fullWidth className="justify-start" onClick={s.emailSupport}>
                Email {SUPPORT_EMAIL}
              </GlassButton>
              <p className="flex items-center gap-2 px-1 text-[13px] text-fg-muted">
                <Phone size={14} aria-hidden className="text-fg-subtle" />
                Or call <span className="tabular-nums text-fg">{SUPPORT_PHONE}</span>
              </p>
            </div>
          </GlassCard>
          <GlassCard title="This PC" subtitle="Bitopi needs its code only for a key made for one PC, or a clock reset.">
            {s.machineCode ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2.5">
                  <MonitorSmartphone size={16} aria-hidden className="text-fg-subtle" />
                  <Reference label="Machine code" className="text-[15px] font-semibold text-fg">
                    {s.machineCode}
                  </Reference>
                </span>
                <GlassButton size="sm" icon={Copy} onClick={s.copyMachineCode}>
                  Copy
                </GlassButton>
              </div>
            ) : s.keysProblem ? (
              <p className="text-[13px] text-fg-muted">The machine code couldn’t be read. Choose Try again under Keys on this PC.</p>
            ) : (
              <Skeleton width="12rem" height={20} />
            )}
          </GlassCard>
        </aside>
      </div>
      <GlassCard title="Keys on this PC" subtitle="Every key entered here, and whether it counts today.">
        {s.keysProblem ? (
          <LoadProblem size="sm" title="The keys couldn’t be read" error={s.keysProblem.error} onRetry={s.keysProblem.retry} retrying={s.keysProblem.retrying} />
        ) : s.keys ? (
          <KeyHistory keys={s.keys.list} canEnterKeys={s.keys.canEnterKeys} />
        ) : (
          <>
            <Skeleton lines={3} width="100%" height={28} />
            <VisuallyHidden>Loading the keys…</VisuallyHidden>
          </>
        )}
      </GlassCard>
    </div>
  )
}
