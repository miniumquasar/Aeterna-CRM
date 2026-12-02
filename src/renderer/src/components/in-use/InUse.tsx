/**
 * The page start-up step 2 opens while another PC holds the data folder's
 * lease (src/main/startup/in-use-window.ts; 07 §15.3 item 1, §15.5). App.tsx
 * shows it instead of the app when the page is opened at #/in-use. The
 * container (03_UI_Spec §7.1, OD-2): useInUse.ts reads the address and makes
 * the choices; InUseView.tsx draws them. Owned by the system domain.
 */
import { Loading, LoadProblem } from '../ui'
import { InUseFrame, InUseView } from './InUseView'
import { useInUse } from './useInUse'

export function InUse(): JSX.Element {
  const page = useInUse()
  if (!page.view) {
    return (
      <InUseFrame>
        {page.pending ? (
          <Loading label="Checking the data folder…" />
        ) : (
          <LoadProblem title="The in-use page couldn’t start" message="It wasn’t told which PC has the data folder. Close this window and start AETERNA CRM again." />
        )}
      </InUseFrame>
    )
  }
  return <InUseView view={page.view} pending={page.pending} canTakeOver={page.canTakeOver} onTryAgain={page.tryAgain} onTakeOver={page.takeOver} onQuit={page.quit} />
}
