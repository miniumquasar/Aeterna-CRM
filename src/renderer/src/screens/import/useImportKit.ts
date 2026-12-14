/**
 * The import kit's state and actions: the status query, every query read
 * again after an import or an undo, which of the report's fold-out sections
 * are open, and Undo with its ask first (03_UI_Spec §7.1, OD-2 strict). The
 * kit's drawn pieces are in ImportKitView.tsx; kit.tsx re-exports both and
 * draws ReportView and BatchList from them, so the Import screen, Settings
 * → Import, the setup step and the import flow import from it unchanged.
 * Owned by the import domain.
 *
 * The channels:
 *  - `import.status`, read where the kit's importers need it;
 *  - `import.undo` (Undo), after the same ask, then every query read again,
 *    as an import or an undo changes every register, with its own toasts.
 *
 *   const folds = useReportFolds(compact)
 *   <ImportReportView report={report} {...folds} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ImportBatch } from '@shared/contracts/import'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { batchWords, type ReportFold } from './ImportKitView'

export function useImportStatus(): ReturnType<typeof useApiQuery<'import.status'>> {
  return useApiQuery('import.status', undefined)
}

/** After an import or an undo, every register changed: every query is read again. */
export function useRefreshEverything(): () => Promise<void> {
  const client = useQueryClient()
  return () => client.invalidateQueries()
}

// ── The report's folds ──────────────────────────────────────────────────────

export interface ReportFolds {
  /** The fold-out sections open now. */
  open: ReadonlySet<ReportFold>
  /** Opens a closed section, or closes an open one. */
  onToggle: (fold: ReportFold) => void
}

/** Which of the report's sections are open: What would change opens first, unless compact (the setup step). */
export function useReportFolds(compact: boolean): ReportFolds {
  const [open, setOpen] = useState<ReadonlySet<ReportFold>>(() => new Set<ReportFold>(compact ? [] : ['tables']))
  const onToggle = (fold: ReportFold): void =>
    setOpen((was) => {
      const next = new Set(was)
      if (next.has(fold)) next.delete(fold)
      else next.add(fold)
      return next
    })
  return { open, onToggle }
}

// ── Undo ────────────────────────────────────────────────────────────────────

export interface BatchUndo {
  /** An undo is under way. */
  undoing: boolean
  /** Asks first, then undoes that import. */
  onUndo: (batch: ImportBatch) => void
}

/** Undo of an import (partners): the danger ask, then `import.undo`, then everything read again. */
export function useBatchUndo(): BatchUndo {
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
  return { undoing: undo.isPending, onUndo: (b) => void ask(b) }
}
