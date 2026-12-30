/**
 * The renderer's one way to the main process.
 *
 *   const clients = useApiQuery('clients.list', { status: 'current' })
 *   const save = useApiMutation('clients.update', { invalidates: ['clients.list', 'clients.get'] })
 *   save.mutate({ id, values })
 *
 * Query keys are [channel, req]. A mutation invalidates every query of each
 * channel it names. A refused call throws an ApiCallError carrying the
 * contract's code, message and field. Screens never touch window.aeterna;
 * where it is absent (the browser preview) the demo backend answers.
 *
 * Files dropped on a screen go through useAddDropped() alone, or, for an
 * enquiry's folder, useAddDroppedToEnquiry(): the bridge reads their paths,
 * and a page never has one (docs/04_TRD.md §5.8).
 */
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query'
import type { AddDroppedRequest, AddDroppedToEnquiryRequest, BridgeInfo } from '@shared/ipc/bridge'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import type { ApiEvents, EventName } from '@shared/ipc/events'
import { fail, type Result } from '@shared/ipc/result'
import { demoInfo, demoInvoke, demoOn } from '../demo/backend'
import { ApiCallError, errorMessage } from './errors'

/** A refused call and its sentence live in `errors.ts`; handed on here for their importers. */
export { ApiCallError, errorMessage }

/** True inside the desktop app; false in the browser preview. */
export function bridgeAvailable(): boolean {
  return typeof window !== 'undefined' && window.aeterna !== undefined
}

const UNREACHABLE = fail('unavailable', 'AETERNA CRM couldn’t reach its main process. Restart the app if this keeps happening.')

/** Calls a channel and returns its Result. Never throws. */
export async function invoke<C extends Channel>(channel: C, req: Req<C>): Promise<Result<Res<C>>> {
  const bridge = typeof window !== 'undefined' ? window.aeterna : undefined
  try {
    return bridge ? await bridge.invoke(channel, req) : await demoInvoke(channel, req)
  } catch {
    return UNREACHABLE
  }
}

/** Calls a channel and returns its data, or throws an ApiCallError. */
export async function call<C extends Channel>(channel: C, req: Req<C>): Promise<Res<C>> {
  const result = await invoke(channel, req)
  if (!result.ok) throw new ApiCallError(result.error, channel)
  return result.data
}

/** Files dropped on a screen, and where they are to be added. */
export interface DroppedFiles {
  req: AddDroppedRequest
  files: readonly File[]
}

/** The same, for an enquiry's folder. */
export interface DroppedOnEnquiry {
  req: AddDroppedToEnquiryRequest
  files: readonly File[]
}

/** What the bridge made of dropped files, or an ApiCallError: `sent` is undefined where there is no bridge to take them. */
async function handedOver<C extends Channel>(channel: C, sent: Promise<Result<Res<C>>> | undefined): Promise<Res<C>> {
  const result = await (sent ?? Promise.resolve(UNREACHABLE)).catch(() => UNREACHABLE)
  if (!result.ok) throw new ApiCallError(result.error, channel)
  return result.data
}
const bridge = (): Window['aeterna'] => (typeof window !== 'undefined' ? window.aeterna : undefined)

/** Hands dropped files to the bridge, which reads their paths and has them added; returns what that came to, or throws an ApiCallError. */
export const addDropped = ({ req, files }: DroppedFiles): Promise<Res<'files.addDropped'>> => handedOver('files.addDropped', bridge()?.addDropped?.(req, files))
/** As addDropped(), to an enquiry's folder. */
export const addDroppedToEnquiry = ({ req, files }: DroppedOnEnquiry): Promise<Res<'enquiryFiles.addDropped'>> => handedOver('enquiryFiles.addDropped', bridge()?.addDroppedToEnquiry?.(req, files))

export function apiQueryKey<C extends Channel>(channel: C, req: Req<C>): readonly [C, Req<C> | null] {
  return [channel, req === undefined ? null : req] as const
}

export type ApiQueryOptions<C extends Channel> = Omit<UseQueryOptions<Res<C>, ApiCallError, Res<C>, readonly unknown[]>, 'queryKey' | 'queryFn'>

export function useApiQuery<C extends Channel>(channel: C, req: Req<C>, options?: ApiQueryOptions<C>): UseQueryResult<Res<C>, ApiCallError> {
  return useQuery({
    queryKey: apiQueryKey(channel, req),
    queryFn: () => call(channel, req),
    ...options
  })
}

export interface ApiMutationOptions<C extends Channel, Sent = Req<C>> {
  /** Channels whose queries to refresh after success. */
  invalidates?: readonly Channel[]
  onSuccess?: (data: Res<C>, sent: Sent) => void
  onError?: (error: ApiCallError, sent: Sent) => void
}

function useSending<C extends Channel, Sent>(channel: C, send: (sent: Sent) => Promise<Res<C>>, options: ApiMutationOptions<C, Sent>): UseMutationResult<Res<C>, ApiCallError, Sent> {
  const queryClient = useQueryClient()
  return useMutation<Res<C>, ApiCallError, Sent>({
    mutationKey: [channel],
    mutationFn: send,
    onSuccess: async (data, sent) => {
      await Promise.all((options.invalidates ?? []).map((c) => queryClient.invalidateQueries({ queryKey: [c] })))
      options.onSuccess?.(data, sent)
    },
    onError: (error, sent) => options.onError?.(error, sent)
  })
}

export function useApiMutation<C extends Channel>(channel: C, options: ApiMutationOptions<C> = {}): UseMutationResult<Res<C>, ApiCallError, Req<C>> {
  return useSending(channel, (req) => call(channel, req), options)
}

/** Adds files dropped on a screen: useApiMutation() for what the bridge alone may send. */
export function useAddDropped(options: ApiMutationOptions<'files.addDropped', DroppedFiles> = {}): UseMutationResult<Res<'files.addDropped'>, ApiCallError, DroppedFiles> {
  return useSending('files.addDropped', addDropped, options)
}

/** As useAddDropped(), to an enquiry's folder. */
export function useAddDroppedToEnquiry(options: ApiMutationOptions<'enquiryFiles.addDropped', DroppedOnEnquiry> = {}): UseMutationResult<Res<'enquiryFiles.addDropped'>, ApiCallError, DroppedOnEnquiry> {
  return useSending('enquiryFiles.addDropped', addDroppedToEnquiry, options)
}

/** Listens for a main-process event; returns a function that stops listening. */
export function onEvent<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): () => void {
  const bridge = typeof window !== 'undefined' ? window.aeterna : undefined
  return bridge ? bridge.on(event, listener) : demoOn(event, listener)
}

/** onEvent for components: listens while mounted, always calling the latest listener. */
export function useApiEvent<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): void {
  const latest = useRef(listener)
  useEffect(() => {
    latest.current = listener
  })
  useEffect(() => onEvent(event, (payload) => latest.current(payload)), [event])
}

/** The platform and versions, from the bridge (or the preview's stand-ins). */
export function appInfo(): BridgeInfo {
  const bridge = typeof window !== 'undefined' ? window.aeterna : undefined
  return bridge?.info ?? demoInfo
}
