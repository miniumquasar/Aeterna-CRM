import { describe, expect, it, vi } from 'vitest'
import type { FphFeedback, HeaderResult } from '../../src/main/integrations/hmrc/apis/test-fph'
import { HMRC_PROFILES } from '../../src/main/integrations/hmrc/config'
import {
  AGENT_SECRETS,
  feedbackSince,
  isSandboxUrl,
  judge,
  multiFactorFinding,
  planFrom,
  runRegression,
  SANDBOX_ORIGIN,
  sandboxProfile,
  sandboxRequest,
  SKIPPED_NOTICE
} from '../../tools/hmrc-sandbox/regression'

const app = { HMRC_SANDBOX_CLIENT_ID: 'id', HMRC_SANDBOX_CLIENT_SECRET: 'secret' }
const agent = Object.fromEntries(AGENT_SECRETS.map((n) => [n, `v-${n}`]))
const valid = (header: string, sent = true): HeaderResult => ({ header, result: 'valid', messages: [], sent })

describe('planFrom', () => {
  it('skips when no secret is set, blank values counting as unset', () => {
    expect(planFrom({})).toEqual({ kind: 'skip' })
    expect(planFrom({ HMRC_SANDBOX_CLIENT_ID: '  ' })).toEqual({ kind: 'skip' })
  })
  it('runs the application part alone when only the client id and secret are set', () => {
    expect(planFrom(app)).toEqual({ kind: 'run', clientId: 'id', clientSecret: 'secret', agent: null })
  })
  it('runs the agent part when every agent secret is set', () => {
    const plan = planFrom({ ...app, ...agent })
    expect(plan.kind === 'run' && plan.agent?.arn).toBe('v-HMRC_SANDBOX_AGENT_ARN')
  })
  it('refuses a half-set group and names what is missing', () => {
    expect(planFrom({ HMRC_SANDBOX_CLIENT_ID: 'id' })).toEqual({ kind: 'incomplete', missing: ['HMRC_SANDBOX_CLIENT_SECRET'] })
    expect(planFrom({ ...app, HMRC_SANDBOX_AGENT_ARN: 'x' })).toEqual({ kind: 'incomplete', missing: AGENT_SECRETS.filter((n) => n !== 'HMRC_SANDBOX_AGENT_ARN') })
  })
})

describe('the sandbox-only guard', () => {
  it('accepts the sandbox API host only', () => {
    expect(isSandboxUrl(`${SANDBOX_ORIGIN}/hello/world`)).toBe(true)
    expect(isSandboxUrl('https://api.service.hmrc.gov.uk/hello/world')).toBe(false)
    expect(isSandboxUrl('http://test-api.service.hmrc.gov.uk/hello/world')).toBe(false)
    expect(isSandboxUrl('https://test-api.service.hmrc.gov.uk:8443/x')).toBe(false)
    expect(isSandboxUrl('https://u:p@test-api.service.hmrc.gov.uk/x')).toBe(false)
    expect(isSandboxUrl('not a url')).toBe(false)
  })
  it('refuses the production profile', () => {
    expect(sandboxProfile().apiBase).toBe(SANDBOX_ORIGIN)
    expect(() => sandboxProfile(HMRC_PROFILES.production)).toThrow(/Refusing/)
  })
  it('never sends a request to production', async () => {
    const fetchImpl = vi.fn()
    const request = sandboxRequest(fetchImpl as unknown as typeof fetch)
    await expect(request('https://api.service.hmrc.gov.uk/hello/world', { method: 'GET', headers: {} })).rejects.toThrow(/only/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('judge', () => {
  it('passes VALID_HEADERS', () => {
    expect(judge({ code: 'VALID_HEADERS', headers: [valid('Gov-Client-Timezone')] }).passed).toBe(true)
  })
  it('fails a warning or an error not on the agreed list, naming the header', () => {
    const j = judge({ code: 'POTENTIALLY_INVALID_HEADERS', headers: [{ header: 'Gov-Client-Screens', result: 'warning', messages: ['odd'], sent: true }] }, [])
    expect(j.passed).toBe(false)
    expect(j.problems).toEqual([{ header: 'Gov-Client-Screens', result: 'warning', messages: ['odd'] }])
  })
  it('passes when every header named is an agreed omission', () => {
    const v = { code: 'INVALID_HEADERS' as const, headers: [{ header: 'Gov-Client-Multi-Factor', result: 'error' as const, messages: ['missing'], sent: true }] }
    expect(judge(v, ['gov-client-multi-factor']).passed).toBe(true)
  })
  it('fails when HMRC gave no verdict', () => {
    expect(judge({ code: null, headers: [] }).passed).toBe(false)
  })
})

describe('feedbackSince', () => {
  it('keeps only the requests made since the run started', () => {
    const base = { code: 'VALID_HEADERS' as const, message: null, specVersion: null, headers: [], path: '/x', method: 'GET' }
    const f: FphFeedback = {
      api: 'vat-mtd',
      connectionMethod: 'DESKTOP_APP_DIRECT',
      nothingHeld: false,
      requests: [
        { ...base, requestTimestamp: '2026-11-23T09:59:59.000Z' },
        { ...base, requestTimestamp: '2026-11-23T10:00:01.000Z' },
        { ...base, requestTimestamp: null }
      ]
    }
    expect(feedbackSince(f, new Date('2026-11-23T10:00:00Z')).requests.map((r) => r.requestTimestamp)).toEqual(['2026-11-23T10:00:01.000Z'])
  })
})

describe('multiFactorFinding', () => {
  it('reports the millisecond timestamp accepted, refused or not checked', () => {
    expect(multiFactorFinding([{ headers: [valid('Gov-Client-Multi-Factor')] }]).state).toBe('accepted')
    expect(multiFactorFinding([{ headers: [{ header: 'Gov-Client-Multi-Factor', result: 'error', messages: ['timestamp'], sent: true }] }])).toEqual({ state: 'refused', messages: ['timestamp'] })
    expect(multiFactorFinding([{ headers: [valid('Gov-Client-Multi-Factor', false)] }]).state).toBe('not-checked')
    expect(multiFactorFinding([]).state).toBe('not-checked')
  })
})

describe('runRegression', () => {
  it('passes with the skip notice, and sends nothing, when the secrets are not set', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      expect(await runRegression({})).toBe(0)
      expect(log.mock.calls.flat().join('\n')).toContain(SKIPPED_NOTICE)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
      fetchSpy.mockRestore()
    }
  })
})
