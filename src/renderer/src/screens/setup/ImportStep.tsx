/**
 * The first-run wizard's Import step: bring the practice's master workbook
 * in now, with a dry run first, or leave it for Settings → Import. Owned by
 * the import domain.
 */
import { ArrowLeft, ArrowRight, CircleCheck, FileSpreadsheet, ListChecks, ShieldCheck } from 'lucide-react'
import { GlassButton, GlassPanel, Loading, LoadProblem } from '@renderer/components/ui'
import { ImportFlow } from '@renderer/screens/import/ImportFlow'
import { batchWords, totalsWords, useImportStatus } from '@renderer/screens/import/kit'
import type { SetupStepProps } from './steps'

const POINTS = [
  { icon: ListChecks, text: 'The workbook is read and checked first. The report says what would come in, what matched and what is left out; nothing changes until Import is pressed.' },
  { icon: FileSpreadsheet, text: 'Every register comes in: clients and their contacts, services, deadlines and filings, PAYE schemes, pensions, Self Assessment and the workbook’s own issue log.' },
  { icon: ShieldCheck, text: 'Passwords are loaded into the vault in the same step, once the practice’s switch is on and each client’s permission is recorded; they never go into the records.' }
]

export default function ImportStep({ next, back, isFirst }: SetupStepProps): JSX.Element {
  const status = useImportStatus()
  const s = status.data
  const imported = !!s?.imported
  return (
    <div>
      <p className="text-sm leading-6 text-fg-muted">Bring the practice’s records in from the master client workbook. It can be done now, or later from Settings → Import.</p>
      <ul className="mt-4 flex flex-col gap-2.5">
        {POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2.5 text-[13px] leading-5 text-fg">
            <Icon size={15} strokeWidth={1.9} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5">
        {status.isError ? (
          <LoadProblem size="sm" title="The import’s status couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
        ) : !s ? (
          <Loading inline label="Reading the import’s status…" />
        ) : (
          <div className="flex flex-col gap-4">
            {s.latest && (
              <GlassPanel tone="success" padding="md">
                <p className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <CircleCheck size={17} aria-hidden className="text-success" />
                  The workbook is in
                </p>
                <p className="mt-1 text-[13px] leading-5 text-fg-muted">
                  {s.latest.fileName}: {batchWords(s.latest)}. {totalsWords(s.latest.totals)}. Importing it again later changes nothing; edits made here are kept.
                </p>
              </GlassPanel>
            )}
            <ImportFlow can={s.can} compact />
          </div>
        )}
      </div>
      <div className="mt-6 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={back} disabled={isFirst}>
          Back
        </GlassButton>
        {imported ? (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={next}>
            Continue
          </GlassButton>
        ) : (
          <GlassButton variant="ghost" icon={ArrowRight} iconPosition="end" onClick={next}>
            Skip for now
          </GlassButton>
        )}
      </div>
    </div>
  )
}
