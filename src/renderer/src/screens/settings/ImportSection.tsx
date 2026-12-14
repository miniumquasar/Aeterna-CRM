/**
 * Settings → Import (partners): where the master workbook import stands,
 * the imports made with Undo on the most recent, the way to the Import
 * screen to bring the workbook in, and, once an import has been made, the
 * way to Import corrections, where what it held back (email addresses,
 * historic periods, the workbook's logins) is dealt with (07 §4.3). Owned
 * by the import domain.
 */
import { ArchiveRestore, ArrowRight, Database, FileSpreadsheet, History } from 'lucide-react'
import { GlassButton, Loading, LoadProblem } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { BatchList, batchWords, n, totalsWords, useImportStatus } from '@renderer/screens/import/kit'

export default function ImportSection(): JSX.Element {
  const status = useImportStatus()
  if (status.isPending) return <Loading label="Reading the import’s status…" />
  if (status.isError) return <LoadProblem size="sm" title="The import’s status couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
  const s = status.data
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="import-section-standing">
        <h3 id="import-section-standing" className="font-display text-[15px] font-semibold text-fg">
          The master workbook
        </h3>
        <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">
          {s.latest
            ? `${s.latest.fileName}: ${batchWords(s.latest)}. ${totalsWords(s.latest.totals)}. ${n(s.clients.imported)} of the ${plural(s.clients.total, 'client')} on file came from it.`
            : s.clients.total
              ? `Nothing has been imported yet; the ${plural(s.clients.total, 'client')} on file were added by hand. Importing the workbook matches them by company number, UTR or name and fills in their blanks.`
              : 'Nothing has been imported yet. The Import screen reads the workbook, shows a report of what would come in, and a partner presses Import.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <GlassButton variant="primary" icon={FileSpreadsheet} iconPosition="start" onClick={() => navigate('import')} data-testid="import-section-open">
            {s.latest ? 'Import again' : 'Open Import'}
          </GlassButton>
          {s.batches.length > 0 && (
            <GlassButton icon={ArchiveRestore} onClick={() => navigate('importCorrections')} data-testid="import-section-corrections">
              Open Import corrections
            </GlassButton>
          )}
          <GlassButton icon={Database} onClick={() => navigate('data')}>
            Data explorer
          </GlassButton>
        </div>
      </section>
      <section aria-labelledby="import-section-history" className="hairline border-t pt-6">
        <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="import-section-history" className="font-display text-[15px] font-semibold text-fg">
              Imports made
            </h3>
            <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">The most recent import still in place can be undone, while nothing it brought in has been changed since.</p>
          </div>
          {s.batches.length > 3 && (
            <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={() => navigate('import')}>
              All {n(s.batches.length)}
            </GlassButton>
          )}
        </div>
        <BatchList batches={s.batches} emptyIcon={History} compact />
      </section>
    </div>
  )
}
