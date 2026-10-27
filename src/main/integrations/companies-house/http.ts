/**
 * One GET to Companies House, as the REST client sees it: a status code and
 * a body. The real one goes over HTTPS with Node's own client; tests hand
 * the client a function that answers from fixtures instead, so Companies
 * House is never called from a test.
 */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

export interface HttpResponse {
  status: number
  body: string
}

export type HttpGet = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<HttpResponse>

/** A network failure (not an answer from Companies House): the message says why. */
export class HttpUnreachable extends Error {}

export const nodeHttpGet: HttpGet = (url, headers, timeoutMs) =>
  new Promise((resolve, reject) => {
    const u = new URL(url)
    const req = (u.protocol === 'http:' ? httpRequest : httpsRequest)(
      { hostname: u.hostname, port: u.port || undefined, path: `${u.pathname}${u.search}`, method: 'GET', headers, timeout: timeoutMs },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (body += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        res.on('error', (err) => reject(new HttpUnreachable(err.message)))
      }
    )
    req.on('timeout', () => req.destroy(new HttpUnreachable('timeout')))
    req.on('error', (err) => reject(new HttpUnreachable(err instanceof Error ? err.message : String(err))))
    req.end()
  })
