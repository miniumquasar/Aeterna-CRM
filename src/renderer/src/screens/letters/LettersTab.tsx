/**
 * Every proposal and letter (block 11H, 08 §10; 02_AppFlow §11.5): a tab of
 * Communications while the app writes letters. Staff see their own clients'
 * and enquiries'. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLettersTab() holds the
 * query; LettersTabView draws what it returns.
 */
import { LettersTabView } from './LettersTabView'
import { useLettersTab } from './useLettersTab'

export default function LettersTab(): JSX.Element {
  return <LettersTabView {...useLettersTab()} />
}
