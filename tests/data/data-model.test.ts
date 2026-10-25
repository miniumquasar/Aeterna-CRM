import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { columnLabel, DOMAINS, maskValue, TABLES } from '../../src/shared/data-model'

describe('the data dictionary', () => {
  it('describes every table in the database, and nothing that is not there', () => {
    const db = freshDb()
    const actual = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((r) => r.name).sort()
    expect(TABLES.map((t) => t.table).sort()).toEqual(actual)
  })

  it('names only columns that exist, and domains that are defined', () => {
    const db = freshDb()
    const cols = (t: string): Set<string> => new Set((db.prepare(`PRAGMA table_info("${t}")`).all() as Array<{ name: string }>).map((c) => c.name))
    const domains = new Set(DOMAINS.map((d) => d.key))
    for (const t of TABLES) {
      const have = cols(t.table)
      expect(domains.has(t.domain), t.table).toBe(true)
      for (const c of [...(t.hidden ?? []), ...(t.masked ?? []), ...Object.keys(t.superseded ?? {}), ...Object.keys(t.labels ?? {})]) expect(have.has(c), `${t.table}.${c}`).toBe(true)
      if (t.orderBy) expect(have.has(t.orderBy), `${t.table} orderBy`).toBe(true)
      if (t.alsoClient) expect(have.has(t.alsoClient), `${t.table} alsoClient`).toBe(true)
      const link = t.client
      if (link?.kind === 'column') expect(have.has(link.column), `${t.table} client`).toBe(true)
      if (link?.kind === 'via') {
        expect(have.has(link.column)).toBe(true)
        expect(cols(link.table).has(link.key) && cols(link.table).has(link.clientColumn)).toBe(true)
      }
      if (link?.kind === 'entity') expect(have.has(link.tableColumn) && have.has(link.idColumn)).toBe(true)
    }
    for (const d of DOMAINS) expect(TABLES.some((t) => t.domain === d.key), d.key).toBe(true)
  })

  it('never lets secrets or internals be browsed', () => {
    const never = TABLES.filter((t) => t.browse === 'never').map((t) => t.table).sort()
    expect(never).toEqual(['app_settings', 'audit_seals', 'backup_hashes', 'companies_house_cache', 'credential_secrets', 'licence_markers', 'notification_seen', 'schema_migrations', 'user_invites', 'vault_keys'])
  })

  it('labels columns in plain English and masks to the last two characters', () => {
    expect(columnLabel('payroll_schemes', 'accounts_office_ref')).toBe('Accounts office reference')
    expect(columnLabel('clients', 'ct_ref')).toBe('Corporation Tax UTR')
    expect(columnLabel('clients', 'vat_no')).toBe('VAT number')
    expect(columnLabel('clients', 'last_conf_stmt')).toBe('Last confirmation statement')
    expect(columnLabel('compliance_periods', 'client_ref')).toBe('Client')
    expect(maskValue('AB123456C')).toBe('•••••••6C')
    expect(maskValue('A1')).toBe('••')
    expect(maskValue(null)).toBeNull()
  })
})
