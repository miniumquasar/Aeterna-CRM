/**
 * One GET to Companies House, as the REST client sees it: a status code and
 * a body. The real one goes through Chromium's network stack (Electron's
 * `net.fetch`), so it takes the way this PC's proxy settings say, as every
 * outbound call does (04_TRD.md §10.6, OD-16); tests hand the client a
 * function that answers from fixtures instead, so Companies House is never
 * called from a test.
 */
export interface HttpResponse {
  status: number
  body: string
}

export type HttpGet = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<HttpResponse>

/** A network failure (not an answer from Companies House): the message says why, 'timeout' when it took too long. */
export class HttpUnreachable extends Error {}

/** The part of a fetch that a GET needs. */
export type NetFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'text'>>

/** Electron's net.fetch, loaded when a call needs it, so this module still loads under plain Node. */
const electronFetch: NetFetch = async (url, init) => {
  const { net } = await import('electron')
  return net.fetch(url, init)
}

/**
 * A GET through `fetch`, given up after `timeoutMs`, the reply's body
 * included. Nothing is kept in Chromium's HTTP cache (`no-store`), so each
 * look is fresh and no company's record is left on disk outside the
 * database; a redirect is refused rather than followed, since it would go
 * somewhere the egress register doesn't list (04_TRD.md §10.1), the key's
 * header with it.
 */
export function fetchHttpGet(fetch: NetFetch = electronFetch): HttpGet {
  return async (url, headers, timeoutMs) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, { method: 'GET', headers, cache: 'no-store', redirect: 'error', signal: controller.signal })
      return { status: res.status, body: await res.text() }
    } catch (err) {
      throw new HttpUnreachable(controller.signal.aborted ? 'timeout' : err instanceof Error && err.message ? err.message : String(err), { cause: err })
    } finally {
      clearTimeout(timer)
    }
  }
}

/** The client's own GET: Chromium's network stack, and with it the OS proxy. */
export const netHttpGet: HttpGet = fetchHttpGet()
