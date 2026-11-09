/**
 * HMRC's Agent Authorisation Test Support API (1.0, pinned in config.ts),
 * for the sandbox tools of development builds (07 §26.2 item 5, §26.5,
 * §29.10 step 2; C7.18, P8.18e). It plays the client's side of an
 * authorisation request the practice sent with Agent Authorisation
 * (`POST /agents/{arn}/invitations`), which in production the client does
 * on HMRC's own pages.
 *
 *   PUT    /agent-authorisation-test-support/invitations/{invitationId}  accept it
 *   DELETE /agent-authorisation-test-support/invitations/{invitationId}  reject it
 *
 * Both are **open** (no token) and exist **only in the sandbox**: config.ts
 * marks the API sandbox-only and open, so HmrcClient refuses it in
 * production before anything is sent and sends no `Authorization`. A PUT
 * goes with an empty body (HMRC wants `Content-Length: 0`). Every call goes
 * through HmrcClient (P8.11, P8.18d), which adds the fraud headers and
 * writes the API log (the path template only, never the request's id);
 * both are writes, which nothing retries (§26.3).
 *
 * HMRC's answers (its OpenAPI file for the API):
 *   204  accepted (or rejected), including one that already was.
 *   404  no request with that id.
 *   409  it was already rejected (or accepted), has expired, was cancelled or
 *        is partly authorised.
 *   403  it cannot be accepted (or rejected) in its state, or the client is
 *        not authorised.
 * The 404, 409 and 403 come with no body; each is returned as its own
 * result with a sentence for the person. Anything else, and a 403 that
 * says the application is not subscribed (`configuration`), is thrown as
 * the pipeline's HmrcCallError.
 */
import { HmrcCallError, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export const INVITATION_PATH = '/agent-authorisation-test-support/invitations/{invitationId}'

export type InvitationAction = 'accept' | 'reject'

/** What HMRC said: done, no such request, already settled another way, or refused in its state. */
export type InvitationResult = 'done' | 'not-found' | 'conflict' | 'refused'

export interface InvitationAnswer {
  action: InvitationAction
  invitationId: string
  result: InvitationResult
  /** A plain sentence for the person. */
  detail: string
}

/** The part of HmrcClient this module uses. */
export type AgentTestSupportClient = Pick<HmrcClient, 'call'>

export interface AgentTestSupportOptions {
  /** `interactive` when a person pressed the button (the default), `batch` for the weekly sandbox regression. */
  kind?: HmrcCallKind
  userId?: number | null
  signal?: AbortSignal
}

/** HMRC's ids are letters and digits (`CS5AK7O8FPC43`). */
const INVITATION_ID = /^[A-Za-z0-9]{1,64}$/

const DETAIL: Readonly<Record<InvitationAction, Readonly<Record<InvitationResult, string>>>> = {
  accept: {
    done: 'HMRC accepted the authorisation request in the sandbox.',
    'not-found': 'HMRC has no authorisation request with that id.',
    conflict: 'The authorisation request was already rejected, has expired, was cancelled or is only partly authorised.',
    refused: 'HMRC would not accept the authorisation request in its current state.'
  },
  reject: {
    done: 'HMRC rejected the authorisation request in the sandbox.',
    'not-found': 'HMRC has no authorisation request with that id.',
    conflict: 'The authorisation request was already accepted, has expired, was cancelled or is only partly authorised.',
    refused: 'HMRC would not reject the authorisation request in its current state.'
  }
}

const BY_STATUS: Readonly<Record<number, InvitationResult>> = { 404: 'not-found', 409: 'conflict', 403: 'refused' }

/** Accepts or rejects one authorisation request. An id that is not HMRC's shape is refused before anything is sent. */
export async function answerInvitation(client: AgentTestSupportClient, action: InvitationAction, invitationId: string, o: AgentTestSupportOptions = {}): Promise<InvitationAnswer> {
  const id = invitationId.trim()
  if (!INVITATION_ID.test(id)) throw new Error('An HMRC authorisation request id is letters and digits only.')
  const answer = (result: InvitationResult): InvitationAnswer => ({ action, invitationId: id, result, detail: DETAIL[action][result] })
  try {
    const r = await client.call({
      api: 'agent-authorisation-test-support',
      method: action === 'accept' ? 'PUT' : 'DELETE',
      path: INVITATION_PATH,
      params: { invitationId: id },
      kind: o.kind ?? 'interactive',
      userId: o.userId ?? null,
      signal: o.signal
    })
    // A 404 carrying NOT_FOUND comes back from the pipeline as nothing held.
    return answer(r.nothingHeld ? 'not-found' : 'done')
  } catch (err) {
    // A 403 for an application not subscribed to the API (`configuration`) is not the request's state: it is thrown.
    const status = err instanceof HmrcCallError && err.outcome !== 'configuration' ? err.hmrc?.status : undefined
    const result = status === undefined || status === null ? undefined : BY_STATUS[status]
    if (result) return answer(result)
    throw err
  }
}

export const acceptInvitation = (client: AgentTestSupportClient, invitationId: string, o: AgentTestSupportOptions = {}): Promise<InvitationAnswer> => answerInvitation(client, 'accept', invitationId, o)
export const rejectInvitation = (client: AgentTestSupportClient, invitationId: string, o: AgentTestSupportOptions = {}): Promise<InvitationAnswer> => answerInvitation(client, 'reject', invitationId, o)
