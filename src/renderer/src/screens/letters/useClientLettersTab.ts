/**
 * What the client file's Letters tab waits for before it shows anything: the
 * client, for the name its letters are written to. Owned by the intake domain.
 *
 *   const t = useClientLettersTab(clientId)
 */
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

export type ClientLettersTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | { state: 'ready'; name: string }

export function useClientLettersTab(clientId: number): ClientLettersTabState {
  // The client file has read the client already, so this is the same read.
  const client = useApiQuery('clients.get', { id: clientId })
  if (client.data) return { state: 'ready', name: client.data.name }
  return client.isError ? { state: 'error', error: client.error, retry: () => void client.refetch(), retrying: client.isFetching } : { state: 'loading' }
}
