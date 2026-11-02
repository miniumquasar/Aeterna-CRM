/**
 * Import: bring clients and every register in from the practice's master
 * workbook. The file is read and a report shown first; the records change
 * only when a partner presses Import, and then exactly as the report showed.
 * The workbook's passwords go into the vault, not the records: once an
 * import is in place, those of the clients already linked to the workbook
 * can be loaded under the report before Import is pressed again (ImportFlow).
 * Earlier imports are listed, and the most recent can be undone. Owned by
 * the import domain.
 */
import { Database, FileSpreadsheet, History, Users } from 'lucide-react'
import { GlassButton, GlassCard, Loading, LoadProblem, PageHeader, StatTile } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { ImportFlow } from './ImportFlow'
import { BatchList, n, useImportStatus } from './kit'

export default function ImportScreen(): JSX.Element {
  const status = useImportStatus()
  return (
    <>
      <PageHeader
        title="Import"
        subtitle="Bring in the master workbook"
        icon={FileSpreadsheet}
        actions={
          <GlassButton icon={Database} onClick={() => navigate('data')}>
            Data explorer
          </GlassButton>
        }
      />
      {status.isError ? (
        <LoadProblem title="The import’s status couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      ) : !status.data ? (
        <Loading label="Reading the import’s status…" />
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatTile label="Clients on file" value={n(status.data.clients.total)} icon={Users} hint={status.data.clients.imported ? `${n(status.data.clients.imported)} from the workbook` : 'None from the workbook yet'} />
            <StatTile label="Latest import" value={status.data.latest ? formatDate(status.data.latest.committedAt.slice(0, 10)) : '—'} icon={FileSpreadsheet} hint={status.data.latest ? status.data.latest.fileName : 'Nothing imported yet'} tone={status.data.latest ? 'success' : 'neutral'} countUp={false} />
            <StatTile label="Imports made" value={n(status.data.batches.length)} icon={History} hint={status.data.batches.length === 0 ? 'Nothing to undo yet' : status.data.batches.some((b) => b.status === 'undone') ? `${n(status.data.batches.filter((b) => b.status === 'undone').length)} undone` : 'The most recent can be undone'} countUp={false} />
          </div>
          <p className="max-w-prose text-[13px] leading-5 text-fg-muted">
            The workbook is read and checked first: the report says what would be new, changed, linked or kept as it is here, which clients matched ones already on file and how, every data issue found, and what is left out and why. Nothing in the records changes until Import is pressed, and then it all goes in or none of it does. Importing the same workbook again changes nothing; edits made here are kept. Once an import is in place, the passwords of the clients it brought in can be loaded into the vault from under the report, without importing again.
          </p>
          <ImportFlow can={status.data.can} imported={status.data.imported} />
          <GlassCard title="Earlier imports" subtitle="Newest first. Only the most recent import still in place can be undone, and only while nothing it brought in has been changed since.">
            <BatchList batches={status.data.batches} emptyIcon={History} />
          </GlassCard>
        </div>
      )}
    </>
  )
}
