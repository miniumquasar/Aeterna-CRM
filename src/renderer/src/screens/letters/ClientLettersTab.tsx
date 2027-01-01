/**
 * The client file's Letters tab (block 11H, 08 §10; 02_AppFlow §11.17): the
 * client's proposals, engagement letters and clearance letters. It is there
 * while the app writes letters. Owned by the intake domain.
 */
import { Loading, LoadProblem } from '@renderer/components/ui'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { Letters } from './Letters'
import { useClientLettersTab } from './useClientLettersTab'

export default function ClientLettersTab({ clientId }: ClientFileTabProps): JSX.Element {
  const t = useClientLettersTab(clientId)
  if (t.state === 'error') return <LoadProblem title="The client couldn’t be loaded" error={t.error} onRetry={t.retry} retrying={t.retrying} />
  if (t.state === 'loading') return <Loading label="Loading the client’s letters…" />
  return <Letters key={clientId} party={{ kind: 'client', id: clientId, name: t.name }} mayWrite />
}
