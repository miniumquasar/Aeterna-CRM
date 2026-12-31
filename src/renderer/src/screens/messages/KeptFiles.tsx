/**
 * The files kept encrypted with an enquiry (block 11C; 02_AppFlow §11.27):
 * those of an attached message that were not to lie open in its folder, or
 * that the folder didn't take. Drawn on the enquiry's own screen, for whoever
 * may work on it. Owned by the messages domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useKeptFiles() holds the
 * list and the action, and KeptFilesView draws what it returns.
 */
import { KeptFilesView } from './KeptFilesView'
import { useKeptFiles } from './useKeptFiles'

export function KeptFiles({ enquiryId }: { enquiryId: number }): JSX.Element | null {
  return <KeptFilesView {...useKeptFiles(enquiryId)} />
}
