/**
 * Settings → Licence: where the licence stands, the notices that apply now,
 * and entering a key (partners and managers), with the way to the Licence
 * screen for the keys on this PC, the machine code and what happens when a
 * licence ends. Owned by the licence domain.
 */
import { ArrowRight } from 'lucide-react'
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import { LicenceNotices, LicenceSummary } from '@renderer/components/licence/LicenceSummary'
import { useCanEnterKeys, useLicenceStatus } from '@renderer/components/licence/useLicence'
import { GlassButton, Loading, LoadProblem } from '@renderer/components/ui'
import { navigate } from '@renderer/stores/router'
import { useAuthStatus } from '@renderer/stores/session'

export default function LicenceSection(): JSX.Element {
  const status = useLicenceStatus()
  const canEnter = useCanEnterKeys()
  const firmName = useAuthStatus().data?.firmName ?? null
  if (status.isPending) return <Loading label="Reading the licence…" />
  if (status.isError) return <LoadProblem size="sm" title="The licence couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
  const s = status.data
  return (
    <div className="flex flex-col gap-6">
      <LicenceSummary status={s} firmName={firmName} compact />
      <LicenceNotices status={s} />
      <section aria-labelledby="licence-section-key" className="hairline border-t pt-6">
        <h3 id="licence-section-key" className="font-display text-[15px] font-semibold text-fg">
          Enter a licence key
        </h3>
        <p className="mb-4 mt-0.5 text-[13px] text-fg-muted">
          {s.state === 'licensed' ? 'A renewal, or the same key on another PC. Renewing early loses nothing.' : 'The key Bitopi emailed the firm. The same key goes on every PC.'}
        </p>
        {!s.configured ? (
          <p className="text-[13px] leading-5 text-fg-muted">This copy of AETERNA CRM can’t check keys yet; the notice above says what to do.</p>
        ) : canEnter ? (
          <KeyEntry development={s.development} />
        ) : (
          <p className="text-[13px] leading-5 text-fg-muted">A partner or manager enters licence keys.</p>
        )}
      </section>
      <div className="hairline flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <p className="text-[13px] text-fg-muted">The keys on this PC, its machine code, and what happens when a licence ends.</p>
        <GlassButton icon={ArrowRight} iconPosition="end" onClick={() => navigate('licence')}>
          Open the Licence screen
        </GlassButton>
      </div>
    </div>
  )
}
