/**
 * Small pieces the Import screen, Settings → Import and the setup step
 * share: the status query, the words for an import's standing, the dry
 * run's report laid out in the order someone checking it needs it, and the
 * list of earlier imports with Undo. Owned by the import domain.
 *
 * The drawn pieces are in ImportKitView.tsx and re-exported here, so
 * importers do not change; ReportView and BatchList keep their names and
 * props and draw their views.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { LucideIcon } from 'lucide-react'
import type { ImportBatch, ImportReport } from '@shared/contracts/import'
import { toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { BatchListView, ImportReportView, batchWords, type ReportFold } from './ImportKitView'

export { BatchStatusBadge, SeverityBadge, batchWords, n, sizeWords, totalsWords } from './ImportKitView'

export function useImportStatus(): ReturnType<typeof useApiQuery<'import.status'>> {
  return useApiQuery('import.status', undefined)
}

/** After an import or an undo, every register changed: every query is read again. */
export function useRefreshEverything(): () => Promise<void> {
  const client = useQueryClient()
  return () => client.invalidateQueries()
}

/** The dry run's report, in the order someone checking it needs it; What would change opens first unless compact. */
export function ReportView({ report, compact = false }: { report: ImportReport; compact?: boolean }): JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<ReportFold>>(() => new Set<ReportFold>(compact ? [] : ['tables']))
  const onToggle = (fold: ReportFold): void =>
    setOpen((was) => {
      const next = new Set(was)
      if (next.has(fold)) next.delete(fold)
      else next.add(fold)
      return next
    })
  return <ImportReportView report={report} open={open} onToggle={onToggle} />
}

/** The imports made, newest first, with Undo on the most recent one still in place (partners). */
export function BatchList({ batches, emptyIcon, compact = false }: { batches: ImportBatch[]; emptyIcon: LucideIcon; compact?: boolean }): JSX.Element {
  const confirm = useConfirm()
  const refresh = useRefreshEverything()
  const undo = useApiMutation('import.undo', {
    onSuccess: async (r) => {
      await refresh()
      toast.success('The import was undone', { description: `${plural(r.reverted, 'change')} put back as ${r.reverted === 1 ? 'it was' : 'they were'}.` })
    },
    onError: (err) => toast.error('The import wasn’t undone', { description: err.message, durationMs: 12_000 })
  })
  const ask = async (b: ImportBatch): Promise<void> => {
    const yes = await confirm({
      title: `Undo the import of ${b.fileName}?`,
      body: `${batchWords(b)}. Every record it added is removed and every value it changed is put back. It is refused if work was added or changed since.`,
      confirmLabel: 'Undo the import',
      tone: 'danger'
    })
    if (yes) undo.mutate({ batchId: b.id })
  }
  return <BatchListView batches={batches} emptyIcon={emptyIcon} compact={compact} undoing={undo.isPending} onUndo={(b) => void ask(b)} />
}
