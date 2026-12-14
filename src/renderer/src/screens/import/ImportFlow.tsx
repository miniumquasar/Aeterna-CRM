/**
 * The import itself, as the Import screen and the setup wizard's step use
 * it: choose the workbook (a main-process dialog; the file stays where it
 * is), read it and check the report (nothing changes), then Import (a
 * partner) and load its passwords into the vault. The passwords come after
 * the commit or, once an import is in place, straight under the report, so
 * they can be loaded without importing again. The state and actions are
 * useImportFlow()'s, the drawing ImportFlowView's (03_UI_Spec §7.1). Owned
 * by the import domain.
 */
import type { ImportCommitResult } from '@shared/contracts/import'
import { ImportFlowView } from './ImportFlowView'
import { useImportFlow } from './useImportFlow'

export interface ImportFlowProps {
  /** What the person may do (from import.status). */
  can: { preview: boolean; commit: boolean }
  /**
   * An import is already in place (import.status `imported`): the workbook's
   * passwords then show under the report as soon as a recognised workbook is
   * read, before Import. The wizard leaves it out, so there they come only
   * after the commit.
   */
  imported?: boolean
  /** The wizard's version: tighter, and it tells the wizard when an import is in place. */
  compact?: boolean
  onImported?: (result: ImportCommitResult) => void
}

export function ImportFlow({ can, imported = false, compact = false, onImported }: ImportFlowProps): JSX.Element {
  const f = useImportFlow({ imported, onImported })
  return <ImportFlowView {...f} can={can} compact={compact} />
}
