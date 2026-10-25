import axios, { AxiosInstance } from 'axios'
import type { CHCompany, CHCompanyDetail, CHOfficer } from '@shared/types'

let CH_BASE = 'https://api.company-information.service.gov.uk'

/**
 * Points the client at another address — only for checking the app against a
 * stand-in Companies House on this computer; index.ts allows it in development
 * builds alone. Takes effect at the next initCHClient().
 */
export function setCompaniesHouseBase(url: string): void {
  CH_BASE = url.replace(/\/+$/, '')
}

/** An error that keeps Companies House's HTTP status (404 not found, 401 key refused, 429 too many requests). */
export class CompaniesHouseError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message)
  }
}

// Simple token-bucket rate limiter: 600 req / 5 min
class RateLimiter {
  private tokens = 600
  private lastRefill = Date.now()
  private readonly maxTokens = 600
  private readonly refillMs = 5 * 60 * 1000

  acquire(): boolean {
    const now = Date.now()
    const elapsed = now - this.lastRefill
    if (elapsed >= this.refillMs) {
      this.tokens = this.maxTokens
      this.lastRefill = now
    }
    if (this.tokens > 0) {
      this.tokens--
      return true
    }
    return false
  }

  get remaining(): number { return this.tokens }
}

const limiter = new RateLimiter()
let client: AxiosInstance | null = null

export function initCHClient(apiKey: string): void {
  client = axios.create({
    baseURL: CH_BASE,
    auth: { username: apiKey, password: '' },
    timeout: 15000,
    headers: { 'Accept': 'application/json' }
  })

  client.interceptors.request.use((config) => {
    if (!limiter.acquire()) {
      return Promise.reject(new CompaniesHouseError('Too many requests to Companies House just now. Try again in a few minutes.', 429))
    }
    return config
  })

  client.interceptors.response.use(
    (res) => res,
    (err) => {
      const status: number | null = err.response?.status ?? null
      if (status === 429) {
        return Promise.reject(new CompaniesHouseError('Companies House asked the app to slow down. Try again in 5 minutes.', 429))
      }
      if (status === 401) {
        return Promise.reject(new CompaniesHouseError('Companies House refused the API key. Check it in Settings.', 401))
      }
      if (status === 404) return Promise.reject(new CompaniesHouseError('Not found at Companies House.', 404))
      return Promise.reject(new CompaniesHouseError(status ? `Companies House answered ${status}.` : `Companies House couldn’t be reached (${err.code ?? err.message}).`, status))
    }
  )
}

/** Whether a Companies House API key has been given to the client. */
export const hasCHClient = (): boolean => client !== null

/** One company's profile alone (one request): what the daily check compares. */
export async function getCompanyProfileOnly(companyNumber: string): Promise<Record<string, unknown>> {
  const res = await getCHClient().get(`/company/${encodeURIComponent(companyNumber)}`)
  return (res.data ?? {}) as Record<string, unknown>
}

export function getCHClient(): AxiosInstance {
  if (!client) throw new Error('Companies House API not configured. Please add your API key in Settings.')
  return client
}

export function getRateLimitStatus(): { remaining: number; max: number } {
  return { remaining: limiter.remaining, max: 600 }
}

export async function searchCompanies(query: string): Promise<CHCompany[]> {
  const c = getCHClient()
  const res = await c.get('/search/companies', {
    params: { q: query, items_per_page: 20 }
  })
  return (res.data.items || []).map((item: Record<string, unknown>) => ({
    company_number: item.company_number as string,
    title: item.title as string,
    company_status: item.company_status as string,
    company_type: item.company_type as string,
    date_of_creation: item.date_of_creation as string,
    address: (item.address_snippet
      ? { address_line_1: item.address_snippet as string }
      : (item.registered_office_address as Record<string, string> || {})),
    snippet: item.snippet as string
  }))
}

export async function getCompanyProfile(companyNumber: string): Promise<CHCompanyDetail> {
  const c = getCHClient()
  const [profileRes, officersRes] = await Promise.allSettled([
    c.get(`/company/${companyNumber}`),
    c.get(`/company/${companyNumber}/officers`, { params: { items_per_page: 50 } })
  ])

  const profile = profileRes.status === 'fulfilled' ? profileRes.value.data : {}
  const officers: CHOfficer[] = officersRes.status === 'fulfilled'
    ? (officersRes.value.data.items || []).map((o: Record<string, unknown>) => ({
        name: o.name as string,
        role: o.officer_role as string,
        appointed_on: o.appointed_on as string,
        resigned_on: o.resigned_on as string,
        address: o.address as CHOfficer['address']
      }))
    : []

  return { ...profile, officers }
}

export async function testConnection(apiKey: string): Promise<boolean> {
  try {
    const res = await axios.get(`${CH_BASE}/search/companies`, {
      params: { q: 'test', items_per_page: 1 },
      auth: { username: apiKey, password: '' },
      timeout: 10000
    })
    return res.status === 200
  } catch {
    return false
  }
}
