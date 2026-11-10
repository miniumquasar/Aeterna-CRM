/**
 * The HMRC integration's boundaries (C7.19; 07 §26.1, §26.6, §31 item 4,
 * OD-34). Three things hold, and this file fails the moment one stops:
 *
 *   1. The HMRC module never imports the vault. No file of it
 *      (src/main/integrations/hmrc/**, its handlers in src/main/ipc/hmrc.ts
 *      and its pure rules in src/shared/domain/hmrc/**) imports
 *      src/main/references/vault.ts or vault-sheet.ts, nor anything another
 *      module passes on from them (src/main/references/index.ts re-exports
 *      part of the vault, so a name it takes from there counts too).
 *   2. No channel result carries a token, the client secret or a period key.
 *      Read twice: the contract's result types, with TypeScript's checker,
 *      hold no text field named for one; and every HMRC channel, called by a
 *      partner in a development build against a stand-in for HMRC whose
 *      every answer is full of them, returns none of them, nor raises one in
 *      an error or an event, nor writes one into the exported log.
 *   3. The renderer holds no HMRC host. The code the window is built from
 *      (src/renderer, src/preload, and src/shared, which is built into both
 *      sides) names none of HMRC's API hosts and no OAuth endpoint; the only
 *      HMRC addresses it may name are the few web pages a link opens in the
 *      system browser, listed below.
 *   4. The agent authorisation channels (`hmrcAgent.*`, P8.27) and the VAT
 *      and payment channels (`hmrcVat.*`, `hmrcPay.*`, P8.42; 07 §30.7)
 *      keep a member of staff to the clients assigned to them, and so do the
 *      client file's `hmrcSync.*` channels (the identity, the shared VAT
 *      number's filing client and HMRC's suggestions, P8.62a) and the
 *      sync's own (`hmrcSync.status` to `hmrcSync.coverage`, P8.63b: each
 *      names clients, so each is client-scoped; managers and partners for
 *      the Settings → HMRC ones, partners with the password for the
 *      decisions, staff for their own clients' refresh), and the client
 *      file's Income Tax section (`hmrcItsa.client`, P8.82), which also
 *      never returns the NINO on the record: their proveClientScoping()
 *      fixtures are at the end, and the access matrix
 *      (tests/main/access-matrix.test.ts) classifies them from there.
 *
 * The code is read with TypeScript's parser, so a comment doesn't count;
 * each scanner is first shown made-up code, so one that found nothing
 * couldn't pass. Nothing here reaches HMRC or the network.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { hmrcChannels } from '@shared/contracts/hmrc'
import type { Channel } from '@shared/ipc/contract'
import { clearAllReauth, grantReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { writeApiLog } from '@main/integrations/hmrc/api-log'
import { HMRC_PROFILES } from '@main/integrations/hmrc/config'
import { saveConnection } from '@main/integrations/hmrc/connections'
import { SEALED } from '@main/records/clients'
import { encryptField } from '@main/security/field-crypto'
import { confirmHmrcIdentity, vatFingerprint } from '@main/integrations/hmrc'
import { previewHmrcUpdates } from '@main/integrations/hmrc/preview'
import { VAT_AGENT_DECLARATION_VERSION } from '@main/integrations/hmrc/vat-return'
import { HmrcRateLimiter, setHmrcLimiter } from '@main/integrations/hmrc/http/limiter'
import { closeRun, noTotals, openRun, writeClientResult } from '@main/integrations/hmrc/sync/ledger'
import { raiseIssue } from '@main/access/issues'
import { heldIssueKey } from '@main/records/compliance'
import type { HmrcRequest } from '@main/integrations/hmrc/oauth/authorize'
import { clientSecret, enterLicenceSecret, saveSettings } from '@main/integrations/hmrc/settings'
import { bindSession } from '@main/ipc/context'
import { configureHmrcHandlers } from '@main/ipc/hmrc'
import { setLicenceService } from '@main/licence/runtime'
import { cleanUp, fakePlatform, scratch } from '../../backup/helpers'
import { actorFor, addClient, createTestDb, TEST_PASSWORD } from '../../../helpers/db'
import { createTestIpc, type TestIpc } from '../../../helpers/ipc'
import { issueHmrcSecret } from '../../../../tools/licence-generator/issue'
import { clock, makeService, vendor } from '../../licence/helpers'
import { OUTSIDER, proveClientScoping, type ScopeKit } from '../../../helpers/access'

const ROOT = resolve(__dirname, '../../../..')

/** Every .ts and .tsx file under a folder of the repository, as a path from its root. */
function sources(dir: string): string[] {
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return []
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path] : []
  })
}

const parse = (file: string, text: string): ts.SourceFile => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

// ── 1. The vault ─────────────────────────────────────────────────────────────

/** The HMRC module (07 §26.1): its main-process code, its handlers and its pure rules. */
const HMRC_MODULE = [...sources('src/main/integrations/hmrc'), 'src/main/ipc/hmrc.ts', ...sources('src/shared/domain/hmrc')]

/** The vault's own modules. */
const VAULT_MODULES = ['src/main/references/vault.ts', 'src/main/references/vault-sheet.ts']

/** One module the code asks for, and what it takes from it. */
interface ImportOf {
  line: number
  specifier: string
  /** The names taken; '*' for the whole module (a namespace, `export *`, a side-effect or dynamic import, a require). */
  names: string[]
}

/** Every import, re-export, dynamic import and require in a file. Type-only imports bring no code and are left out. */
function importsOf(file: string, text: string): ImportOf[] {
  const sf = parse(file, text)
  const found: ImportOf[] = []
  const at = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause
      if (!clause?.isTypeOnly) {
        const names: string[] = []
        if (!clause) names.push('*')
        else {
          if (clause.name) names.push('default')
          const b = clause.namedBindings
          if (b && ts.isNamespaceImport(b)) names.push('*')
          if (b && ts.isNamedImports(b)) for (const el of b.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text)
        }
        if (names.length > 0) found.push({ line: at(n), specifier: n.moduleSpecifier.text, names })
      }
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && !n.isTypeOnly) {
      const c = n.exportClause
      const names = !c || ts.isNamespaceExport(c) ? ['*'] : c.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
      if (names.length > 0) found.push({ line: at(n), specifier: n.moduleSpecifier.text, names })
    } else if (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0])) {
      const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword
      const required = ts.isIdentifier(n.expression) && n.expression.text === 'require'
      if (dynamic || required) found.push({ line: at(n), specifier: n.arguments[0].text, names: ['*'] })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return found
}

/** The repository file a specifier names, from the file asking (aliases as vitest and electron-vite have them); null for a package. */
function resolveSpecifier(from: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('.')) base = join(dirname(from), specifier)
  else if (specifier.startsWith('@main/')) base = join('src/main', specifier.slice('@main/'.length))
  else if (specifier.startsWith('@shared/')) base = join('src/shared', specifier.slice('@shared/'.length))
  else if (specifier.startsWith('@renderer/')) base = join('src/renderer/src', specifier.slice('@renderer/'.length))
  else return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    const abs = join(ROOT, candidate)
    if (existsSync(abs) && statSync(abs).isFile()) return relative(ROOT, abs).split('\\').join('/')
  }
  return base.split('\\').join('/')
}

/**
 * What each module passes on from the vault: '*' when a module is the vault,
 * or passes on all of it; otherwise the names it re-exports from it. Found by
 * reading src/main and src/shared, so a barrel added later is caught too.
 */
function vaultCarriers(): Map<string, Set<string>> {
  const carriers = new Map<string, Set<string>>(VAULT_MODULES.map((m) => [m, new Set(['*'])]))
  /** Each module's re-exports: the module named, and the names taken (as they are there) and given (as they are here); '*' for all. */
  const reexports = [...sources('src/main'), ...sources('src/shared')].flatMap((file) =>
    parse(file, readFileSync(join(ROOT, file), 'utf8'))
      .statements.filter((s): s is ts.ExportDeclaration => ts.isExportDeclaration(s) && !s.isTypeOnly && !!s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier))
      .map((s) => {
        const c = s.exportClause
        const names = !c ? [{ taken: '*', given: '*' }] : ts.isNamespaceExport(c) ? [{ taken: '*', given: c.name.text }] : c.elements.filter((el) => !el.isTypeOnly).map((el) => ({ taken: (el.propertyName ?? el.name).text, given: el.name.text }))
        return { file, target: resolveSpecifier(file, (s.moduleSpecifier as ts.StringLiteral).text), names }
      })
  )
  // Re-exports can chain (a barrel of a barrel), so go round until nothing new is found.
  for (let changed = true; changed; ) {
    changed = false
    for (const r of reexports) {
      const carried = r.target ? carriers.get(r.target) : undefined
      if (!carried) continue
      const mine = carriers.get(r.file) ?? new Set<string>()
      for (const { taken, given } of r.names) {
        const passed = taken === '*' ? (given === '*' ? [...carried] : [given]) : carried.has('*') || carried.has(taken) ? [given] : []
        for (const name of passed) {
          if (!mine.has(name)) {
            mine.add(name)
            changed = true
          }
        }
      }
      if (mine.size > 0) carriers.set(r.file, mine)
    }
  }
  return carriers
}

/** The places a file takes something of the vault, as `file:line specifier (names)`. */
function vaultImports(file: string, text: string, carriers: Map<string, Set<string>>): string[] {
  return importsOf(file, text).flatMap((imp) => {
    const target = resolveSpecifier(file, imp.specifier)
    const carried = target ? carriers.get(target) : undefined
    if (!carried && !/(^|\/)vault(-sheet)?$/.test(imp.specifier)) return []
    const taken = !carried || carried.has('*') || imp.names.includes('*') ? imp.names : imp.names.filter((n) => carried.has(n))
    return taken.length > 0 ? [`${file}:${imp.line} ${imp.specifier} (${taken.join(', ')})`] : []
  })
}

describe('the HMRC module never imports the vault (C7.19; 07 §26.6, §31 item 4, OD-34)', () => {
  const carriers = vaultCarriers()

  it('reads the HMRC module and finds what passes on the vault', () => {
    expect(HMRC_MODULE.length).toBeGreaterThan(10)
    expect(HMRC_MODULE).toContain('src/main/integrations/hmrc/http/client.ts')
    for (const m of VAULT_MODULES) expect(existsSync(join(ROOT, m)), m).toBe(true)
    // References' public face passes on part of the vault; its other names are not the vault.
    const index = carriers.get('src/main/references/index.ts')
    expect(index?.has('vaultStatus')).toBe(true)
    expect(index?.has('*')).toBe(false)
  })

  it('catches the vault taken directly, through a barrel, by namespace, dynamically or by require', () => {
    const file = 'src/main/integrations/hmrc/made-up.ts'
    const code = [
      "import { vaultKey } from '../../references/vault'",
      "import { vaultStatus } from '@main/references'",
      "import * as refs from '../../references/index'",
      "export { sealForVault } from '@main/references/vault'",
      "const later = () => import('../../references/vault-sheet')",
      "const old = require('../../references/vault')",
      // Not the vault: a type, and a name References' face offers that isn't the vault's.
      "import type { VaultStatus } from '../../references/vault'",
      "import { applyHmrcRelationship } from '@main/references'"
    ].join('\n')
    const found = vaultImports(file, code, carriers)
    expect(found).toHaveLength(6)
    expect(found.join('\n')).not.toContain('applyHmrcRelationship')
  })

  it('finds no file of the HMRC module that imports the vault', () => {
    const found = HMRC_MODULE.flatMap((f) => vaultImports(f, readFileSync(join(ROOT, f), 'utf8'), carriers))
    expect(found).toEqual([])
  })
})

// ── 2. Channel results ───────────────────────────────────────────────────────

/** A property named for a token, the client secret or a period key, in any case or spelling. */
const SENSITIVE_NAME = /token|secret|period_?key/i

/** The contract's result types, walked with TypeScript's checker: every text-valued property named for a token, a secret or a period key. */
function sensitiveResultFields(): string[] {
  const contract = join(ROOT, 'src/shared/contracts/hmrc.ts')
  const program = ts.createProgram([contract], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, noEmit: true, skipLibCheck: true })
  const checker = program.getTypeChecker()
  const sf = program.getSourceFile(contract)
  if (!sf) throw new Error('src/shared/contracts/hmrc.ts was not read')
  const decl = sf.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === 'HmrcContract')
  if (!decl) throw new Error('HmrcContract was not found')
  const carriesText = (t: ts.Type): boolean => (t.isUnion() ? t.types.some(carriesText) : (t.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0)
  const found: string[] = []
  const walk = (t: ts.Type, path: string, seen: Set<ts.Type>): void => {
    if (seen.has(t)) return
    seen.add(t)
    if (t.isUnion() || t.isIntersection()) return t.types.forEach((u) => walk(u, path, seen))
    if (checker.isArrayType(t) || checker.isTupleType(t)) return checker.getTypeArguments(t as ts.TypeReference).forEach((u) => walk(u, `${path}[]`, seen))
    if (!(t.flags & ts.TypeFlags.Object)) return
    for (const p of checker.getPropertiesOfType(t)) {
      const pt = checker.getTypeOfSymbol(p)
      const at = `${path}.${p.name}`
      if (SENSITIVE_NAME.test(p.name) && carriesText(pt)) found.push(at)
      walk(pt, at, seen)
    }
  }
  const contractType = checker.getTypeAtLocation(decl)
  for (const channel of checker.getPropertiesOfType(contractType)) {
    const spec = checker.getTypeOfSymbol(channel)
    const res = checker.getPropertyOfType(spec, 'res')
    if (res) walk(checker.getTypeOfSymbol(res), channel.name, new Set())
  }
  return found
}

describe('no channel result carries a token, the secret or a period key, by type (07 §26.6)', () => {
  it('reads every channel of the contract', () => {
    // The walk sees the client secret's stand-in (whether one is saved, and a hint) and finds it isn't text.
    expect(sensitiveResultFields()).not.toContain('hmrcConnection.settings.sandbox.clientSecret.hint')
  })

  it('finds no text field named for one in any result', () => {
    expect(sensitiveResultFields()).toEqual([])
  })
})

/**
 * The practice's licence, made up: a key from the licence helpers' stand-in
 * for Bitopi, and the HMRC block delivered with it (OD-32 (a), C7.1a), signed
 * with the same stand-in key, whose public key the handlers are given as the
 * keys they trust (HmrcHandlerWiring.trustedKeys).
 */
const SIGNER = vendor()
const LICENCE_KEY = SIGNER.key({ serial: 7101, issuedOn: '2026-11-02' })
const LICENCE_SECRET = 'planted-licence-block-secret-4d7a19e0b6'
const LICENCE_BLOCK = issueHmrcSecret({ privateKey: SIGNER.privateKey, licenceKey: LICENCE_KEY, generation: 1, issuedOn: '2026-11-02', secret: LICENCE_SECRET })

/** What HMRC holds for the practice, made up, and long enough that one can't turn up by chance. */
const PLANTED = {
  sandboxSecret: 'planted-sandbox-secret-5b1e9c0d7a',
  productionSecret: 'planted-production-secret-2f84ae61c3',
  accessToken: 'planted-access-token-91d0c7e4b2',
  refreshToken: 'planted-refresh-token-6ac3f05d18',
  hmrcAccessToken: 'planted-hmrc-body-access-token-0e7d42a9f5',
  hmrcRefreshToken: 'planted-hmrc-body-refresh-token-c18b6d3e70',
  periodKey: '#P3K',
  /** The secret inside the HMRC block, and the block's own text: neither may come back either. */
  licenceSecret: LICENCE_SECRET,
  licenceBlock: LICENCE_BLOCK
}
const SECRETS = Object.entries(PLANTED)

/** A made-up authorisation request id, in HMRC's shape. */
const INVITATION = 'CS5AK7O8FPC43'

/** A made-up Pay now journey id, in HMRC's shape (a version 4 UUID). */
/** The business name HMRC's stand-in returns for the VAT number, made up. */
const BUSINESS_NAME = 'ALDER BOUNDARY LIMITED'

const JOURNEY = '2d8f6c1a-4b7e-4c3d-9a5f-0e1b2c3d4e5f'

/**
 * A stand-in for HMRC that answers every call with success and a body full of
 * what must not come back: tokens, a client secret and period keys, in the
 * shapes HMRC's token endpoint and VAT API use, plus a test user's fields so
 * the sandbox tools have something to read.
 */
const LEAKY_BODY = JSON.stringify({
  access_token: PLANTED.hmrcAccessToken,
  refresh_token: PLANTED.hmrcRefreshToken,
  token_type: 'bearer',
  expires_in: 14400,
  scope: 'read:vat write:vat hello',
  client_secret: PLANTED.sandboxSecret,
  periodKey: PLANTED.periodKey,
  obligations: [{ periodKey: PLANTED.periodKey, start: '2026-01-01', end: '2026-03-31', due: '2026-05-07', status: 'O' }],
  message: 'Hello User',
  userId: '945350439195',
  password: 'bLohysg8utsa',
  userFullName: 'Ida Walsh',
  emailAddress: 'ida.walsh@example.com',
  organisationDetails: { name: 'Company ABF123', address: { line1: '1 Abbey Road', postcode: 'TS1 1AA' } },
  vrn: '666119668',
  services: [{ key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['organisation'] }],
  code: 'OK',
  errors: [{ code: 'NOTE', message: `period ${PLANTED.periodKey}` }],
  // An authorisation request, so the hmrcAgent channels have one to read (HMRC's Agent Authorisation 2.0 shape).
  _links: { self: { href: `/agents/XARN1234567/invitations/${INVITATION}` } },
  service: ['MTD-VAT'],
  status: 'Pending',
  agentType: 'main',
  clientActionUrl: 'https://test-www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/vat',
  expiresOn: '2026-11-23T00:00:00.00',
  created: '2026-11-02T10:00:00.000',
  // Check a UK VAT number's answer, so hmrcVat.checkNumber has a business to compare (P8.42).
  target: { vatNumber: '101747696', name: 'Alder Boundary Ltd', address: { line1: '1 Abbey Road', postcode: 'TS1 1AA', countryCode: 'GB' } },
  processingDate: '2026-11-02T10:00:00Z',
  // Initiate payment's start and status answers, so the hmrcPay channels have a journey (HMRC's page is the one Pay now may open).
  clientJourneyId: JOURNEY,
  redirectURL: `https://tax.gov.uk/payments/start/${JOURNEY}`,
  taxRegime: 'Vat',
  amountInPence: 0,
  paymentStatus: 'InProgress'
})
const sentBodies: string[] = []
const leakyHmrc: HmrcRequest = async (_url, init) => {
  sentBodies.push(String((init as { body?: unknown } | undefined)?.body ?? ''))
  // A Location on every answer, as HMRC gives a new authorisation request's.
  return { status: 200, headers: new Headers({ 'Content-Type': 'application/json', Location: `/agents/XARN1234567/invitations/${INVITATION}` }), text: async () => LEAKY_BODY }
}

interface Kit {
  ipc: TestIpc
  db: Db
  connectionId: number
  /** A client the hmrcAgent channels work on. */
  clientId: number
}

/** A development build on the sandbox, a partner signed in with the password just entered, and one connection holding a refresh token. */
async function practice(): Promise<Kit> {
  const { db } = createTestDb()
  const c = clock('2026-11-02')
  setLicenceService(makeService({ db, trusted: { 0: SIGNER.publicKey }, clock: c }).service)
  saveSettings(
    db,
    actorFor('partner'),
    { sandboxClientId: 'madeUpSandboxClient01', sandboxClientSecret: PLANTED.sandboxSecret, productionClientId: 'madeUpProductionClient01', productionClientSecret: PLANTED.productionSecret },
    c.now,
    { development: true }
  )
  const ipc = createTestIpc(db, { now: c })
  let limiterMs = 0
  setHmrcLimiter(
    new HmrcRateLimiter({
      now: () => limiterMs,
      setTimer: (fn, ms) => {
        limiterMs += ms
        queueMicrotask(fn)
        return null
      },
      clearTimer: () => undefined
    })
  )
  configureHmrcHandlers({
    request: leakyHmrc,
    sleep: async () => undefined,
    development: true,
    // The licence key the HMRC block opens against, and the key it is signed with (read by the block channel, P8.1f).
    licenceKey: () => LICENCE_KEY,
    trustedKeys: { 0: SIGNER.publicKey },
    // Pay now's page is never opened from a test, and a filed return's receipt is kept with the return only.
    openBrowser: async () => undefined,
    documentsRoot: null,
    signIn: async () => ({ accessToken: PLANTED.accessToken, refreshToken: PLANTED.refreshToken, expiresAt: new Date(c.now.getTime() + 4 * 3_600_000), scopes: ['read:vat', 'write:vat', 'hello'] }),
    headerSet: async (i) => ({ method: i.method, environment: i.environment, headers: { 'Gov-Client-Connection-Method': i.method }, omissions: [], blocked: false, blockedBy: [] })
  })
  const connectionId = saveConnection(db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:vat', 'write:vat', 'hello'], refreshToken: PLANTED.refreshToken, grantedAt: c.now, connectedBy: actorFor('partner').id }).id
  writeApiLog(db, {
    environment: 'sandbox',
    requestedAt: new Date(c.now.getTime() - 60_000),
    api: 'vat',
    apiVersion: '1.0',
    method: 'GET',
    pathTemplate: '/organisations/vat/{vrn}/obligations',
    status: 200,
    durationMs: 120,
    attempt: 1,
    connectionMethod: 'BATCH_PROCESS_DIRECT'
  })
  const clientId = addClient(db, { name: 'Alder Boundary Ltd' })
  bindSession(ipc.senderId, createSession(db, actorFor('partner').id, c.now))
  await ipc.ok('auth.reauth', { password: TEST_PASSWORD })
  return { ipc, db, connectionId, clientId }
}

afterEach(() => {
  sentBodies.length = 0
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  setLicenceService(null)
  clearAllReauth()
  cleanUp()
})

/** A VAT client's known facts, made up. */
const VAT_FACTS = { service: 'MTD-VAT', vrn: '101747696', vatRegistrationDate: '2007-05-18' } as const

/**
 * A VAT client: the VAT number on the record and one open, ended period
 * (with the planted period key, which must never come back). Returns the
 * period's id; called again for the same client, the same period.
 */
function vatPeriod(db: Db, clientId: number): number {
  db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(VAT_FACTS.vrn, clientId)
  db.prepare(
    `INSERT OR IGNORE INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key)
     VALUES ('sandbox', ?, '2026-01-01', '2026-03-31', '2026-05-07', 'open', ?)`
  ).run(clientId, PLANTED.periodKey)
  return (db.prepare("SELECT id FROM vat_obligations WHERE client_id = ? AND environment = 'sandbox' AND period_key = ?").get(clientId, PLANTED.periodKey) as { id: number }).id
}

/** A made-up National Insurance number, which no Income Tax answer may carry. */
const ITSA_NINO = 'TC663795B'

/**
 * An Income Tax client the practice is the main agent for, as the Income Tax
 * sync stores it (made up): the NINO on the record (sealed), an MTD-IT
 * relationship under the connection, this year's status, the tax return
 * obligation, an in-year estimate, the account's balance and the penalties.
 * Called again for the same client, nothing more is added.
 */
function incomeTax(db: Db, clientId: number, connectionId: number): void {
  const seen = '2026-11-01T09:00:00.000Z'
  db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(ITSA_NINO, SEALED.clientNino), clientId)
  db.prepare(
    `INSERT OR IGNORE INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since)
     VALUES ('sandbox', ?, 'MTD-IT', ?, ?, 'main', 'ok', ?)`
  ).run(clientId, connectionId, 'c'.repeat(64), seen)
  db.prepare(`INSERT OR IGNORE INTO itsa_status (environment, client_id, tax_year, status, first_seen_at, last_seen_at) VALUES ('sandbox', ?, '2026-27', 'mtd_voluntary', ?, ?)`).run(clientId, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO itsa_obligations (environment, client_id, kind, tax_year, period_start, period_end, due_date, status, first_seen_at, last_seen_at)
     VALUES ('sandbox', ?, 'tax_return', '2026-27', '2026-04-06', '2027-04-05', '2028-01-31', 'open', ?, ?)`
  ).run(clientId, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO itsa_calculations (environment, client_id, calculation_id, calculation_type, tax_year, requested_by, calculated_at, outcome, first_seen_at, last_seen_at)
     VALUES ('sandbox', ?, ?, 'in_year', '2026-27', 'customer', '2026-10-20T09:00:00Z', 'processed', ?, ?)`
  ).run(clientId, `${String(clientId).padStart(8, '0')}`, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO sa_account_snapshots (environment, client_id, part, summary, details, retrieved_at, changed_at)
     VALUES ('sandbox', ?, 'balance_and_transactions', ?, '[]', ?, ?)`
  ).run(clientId, JSON.stringify({ totalBalancePence: 150_000, nextPaymentsOnAccount: [{ taxYear: '2026-27', description: 'ITSA- POA 1', dueOn: '2027-01-31', outstandingPence: 75_000 }] }), seen, seen)
  db.prepare(`INSERT OR IGNORE INTO sa_penalties (environment, client_id, active_points, threshold, first_seen_at, last_seen_at) VALUES ('sandbox', ?, 1, 4, ?, ?)`).run(clientId, seen, seen)
}

/** A return for the client's period, with the client's approval and the declaration ticked. */
const vatReturnInput = (clientId: number, obligationId: number, connectionId: number) => ({
  clientId,
  obligationId,
  connectionId,
  boxes: { box1: 10_000, box2: 0, box3: 10_000, box4: 2_000, box5: 8_000, box6: 50_000, box7: 10_000, box8: 0, box9: 0 },
  approval: { approvedOn: '2026-10-30', method: 'Email' },
  declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION }
})

/** A Pay now journey started for the client and not yet settled at HMRC; the one Pay now started, if it has. */
function payJourney(db: Db, clientId: number, at: Date): number {
  const when = at.toISOString()
  db.prepare(
    `INSERT OR IGNORE INTO hmrc_payment_journeys (environment, client_id, regime, reference_kind, amount_pence, journey_id, status, started_by, started_at, updated_at)
     VALUES ('sandbox', ?, 'Vat', 'vrn', 0, ?, 'InProgress', ?, ?, ?)`
  ).run(clientId, JOURNEY, actorFor('partner').id, when, when)
  return (db.prepare("SELECT id FROM hmrc_payment_journeys WHERE environment = 'sandbox' AND journey_id = ?").get(JOURNEY) as { id: number }).id
}

/** HMRC's side of the client's identity: a VAT relationship for its number and the business name HMRC returned (P8.62a). */
function identityShown(db: Db, clientId: number, at: Date): { clientId: number; businessName: string } {
  vatPeriod(db, clientId)
  const fp = vatFingerprint(VAT_FACTS.vrn)
  const when = at.toISOString()
  if (!db.prepare("SELECT 1 FROM hmrc_relationships WHERE environment = 'sandbox' AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ?").get(clientId, fp)) {
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
       VALUES ('sandbox', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
    ).run(clientId, fp, when, when, when)
  }
  db.prepare(
    `INSERT OR IGNORE INTO vat_customer_info (environment, client_id, effective_registration_date, business_name, first_seen_at, last_seen_at) VALUES ('sandbox', ?, NULL, ?, ?, ?)`
  ).run(clientId, BUSINESS_NAME, when, when)
  return { clientId, businessName: BUSINESS_NAME }
}

/** The identity confirmed by a partner, and the first of HMRC's suggestions a person may apply, as the screen would send it back. */
function suggestionShown(db: Db, clientId: number, at: Date): { clientId: number; id: string; value: string | number | null } {
  identityShown(db, clientId, at)
  confirmHmrcIdentity(db, actorFor('partner'), { environment: 'sandbox', clientId, now: at })
  const s = previewHmrcUpdates(db, actorFor('partner'), { environment: 'sandbox', clientId, now: at }).suggestions.find((x) => x.action !== null)
  if (!s) throw new Error('HMRC’s stand-in record suggests nothing to apply.')
  return { clientId, id: s.id, value: s.value }
}

const DAY_MS = 86_400_000

/**
 * Shadow looks for a client (P8.63b): `looks` of them, a day apart, the first
 * 15 days ago, each with one difference unless `clean`. Returns the last
 * look's result id.
 */
function shadowLooks(db: Db, clientId: number, at: Date, o: { looks?: number; clean?: boolean } = {}): number {
  const looks = o.looks ?? 1
  let resultId = 0
  for (let i = 0; i < looks; i++) {
    const when = new Date(at.getTime() - (15 - i) * DAY_MS)
    const run = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'BOUNDARY-PC', appVersion: '1.0.0', now: when })
    if (!run) throw new Error('A look was already running.')
    writeClientResult(db, {
      runId: run.runId,
      environment: 'sandbox',
      clientId,
      service: 'MTD-VAT',
      outcome: 'shadow',
      calls: 1,
      obligationsSeen: 1,
      diff: o.clean
        ? []
        : [{ kind: 'vat_return', periodEnd: '2026-03-31', change: 'closed', dueBefore: '2026-05-07', dueAfter: '2026-05-07', statusBefore: 'open', statusAfter: 'filed' }]
    })
    closeRun(db, run.runId, { outcome: 'shadow', totals: { ...noTotals(), clientsDue: 1, clientsDone: 1 } }, when)
    resultId = (db.prepare('SELECT id FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(run.runId, clientId) as { id: number }).id
  }
  return resultId
}

/** A change to one of the client's deadlines the per-client breaker held for a partner (P8.63b). */
function heldChange(db: Db, clientId: number, at: Date): { clientId: number } {
  raiseIssue(
    db,
    {
      dedupeKey: heldIssueKey(clientId, 1),
      source: 'hmrc',
      kind: 'hmrc_change_held',
      title: 'A change to this deadline is held for a partner to accept or reject.',
      detail: 'VAT return to 31 March 2026: closed as received. Held because it closes old periods.',
      clientId,
      entity: 'deadline',
      entityId: 1
    },
    at
  )
  return { clientId }
}

/** The writes that change the sandbox's connection, called last (Disconnect forgets the connection). */
const LAST: Channel[] = ['hmrcConnection.saveSettings', 'hmrcConnection.connect', 'hmrcConnection.disconnect']

/** Every HMRC channel, in the contract's order, with the three in LAST at the end. */
const ORDER: Channel[] = [...(Object.keys(hmrcChannels) as Channel[]).filter((c) => !LAST.includes(c)), ...LAST]

/**
 * Each channel's input, by name; a channel with no entry is called with none.
 * Keyed by plain text, so an entry can be written before its channel is
 * declared; the first test below holds that every entry names one (P8.1g).
 */
const INPUTS: Readonly<Record<string, (k: Kit, exportPath: string) => unknown>> = {
  'hmrcConnection.saveSettings': () => ({ environment: 'sandbox' }),
  'hmrcConnection.connect': () => ({ arn: 'XARN1234567' }),
  'hmrcConnection.disconnect': (k) => ({ id: k.connectionId }),
  // The HMRC block channel (P8.1f): the block delivered with the run's licence key.
  'hmrcConnection.enterLicenceSecret': () => ({ block: LICENCE_BLOCK }),
  'hmrcApiLog.export': (_k, exportPath) => {
    fakePlatform().savePath = exportPath
    return {}
  },
  'hmrcSandbox.createTestUser': () => ({ type: 'organisation' }),
  'hmrcSandbox.answerInvitation': () => ({ action: 'accept', invitationId: 'CS5AK7O8FPC43' }),
  'hmrcSandbox.setScenario': () => ({ vat: 'QUARTERLY_ONE_MET' }),
  'hmrcAgent.request': (k) => ({ clientId: k.clientId, connectionId: k.connectionId, ...VAT_FACTS }),
  'hmrcAgent.authorisation': (k) => ({ clientId: k.clientId }),
  'hmrcAgent.refresh': (k) => ({ clientId: k.clientId }),
  'hmrcAgent.check': (k) => ({ clientId: k.clientId, ...VAT_FACTS }),
  'hmrcAgent.cancel': (k) => ({ id: (k.db.prepare('SELECT id FROM hmrc_invitations WHERE client_id = ?').get(k.clientId) as { id: number }).id }),
  'hmrcAgent.deauthorise': (k) => ({ clientId: k.clientId, connectionId: k.connectionId, service: 'MTD-VAT', vrn: VAT_FACTS.vrn }),
  'hmrcVat.client': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId }
  },
  'hmrcVat.returnForm': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId }
  },
  'hmrcVat.submit': (k) => vatReturnInput(k.clientId, vatPeriod(k.db, k.clientId), k.connectionId),
  'hmrcVat.checkReturn': (k) => ({ obligationId: vatPeriod(k.db, k.clientId), connectionId: k.connectionId }),
  'hmrcVat.checkNumber': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId }
  },
  // The Income Tax section (P8.82), with the main agent's parts, so they are scanned too.
  'hmrcItsa.client': (k) => {
    incomeTax(k.db, k.clientId, k.connectionId)
    return { clientId: k.clientId }
  },
  'hmrcPay.journeys': (k) => ({ clientId: k.clientId }),
  'hmrcPay.start': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId, regime: 'Vat' }
  },
  // The journey hmrcPay.start, called before it, began (HMRC's stand-in gives every start the same id).
  'hmrcPay.check': (k) => ({ id: payJourney(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')) }),
  'hmrcSync.identity': (k) => identityShown(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')),
  'hmrcSync.confirmIdentity': (k) => identityShown(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')),
  'hmrcSync.chooseVatFiler': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId }
  },
  'hmrcSync.suggestions': (k) => {
    vatPeriod(k.db, k.clientId)
    return { clientId: k.clientId }
  },
  'hmrcSync.applySuggestion': (k) => suggestionShown(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')),
  // The sync's own channels (P8.63b).
  'hmrcSync.refreshClient': (k) => ({ clientId: k.clientId }),
  'hmrcSync.shadowDiff': (k) => {
    shadowLooks(k.db, k.clientId, new Date('2026-11-02T09:00:00Z'))
    return {}
  },
  'hmrcSync.markExplained': (k) => ({ resultId: shadowLooks(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')), note: 'Checked against the agent services account.' }),
  // A client of its own, with 10 clean shadow looks over 15 days, so nothing an earlier look found stands in the way.
  'hmrcSync.signOff': (k) => {
    const clientId = addClient(k.db, { name: 'Birch Sign-off Ltd' })
    shadowLooks(k.db, clientId, new Date('2026-11-02T09:00:00Z'), { looks: 10, clean: true })
    return { scope: 'pilot', clientIds: [clientId] }
  },
  'hmrcSync.setFeed': () => ({ mode: 'off' }),
  'hmrcSync.setPilot': (k) => ({ remove: [k.clientId] }),
  'hmrcSync.acceptHeld': (k) => heldChange(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')),
  'hmrcSync.rejectHeld': (k) => ({ ...heldChange(k.db, k.clientId, new Date('2026-11-02T09:00:00Z')), note: 'HMRC’s answer was for another period.' }),
  'hmrcSync.report': () => ({})
}

const inputFor = (channel: string, k: Kit, exportPath: string): never => (Object.hasOwn(INPUTS, channel) ? INPUTS[channel](k, exportPath) : undefined) as never

/** The planted values found in some text, by name. */
const leaksIn = (text: string): string[] => SECRETS.filter(([, value]) => text.includes(value)).map(([name]) => name)

describe('no channel result carries a token, the secret or a period key, when called (07 §26.6)', () => {
  it('calls every HMRC channel, once each', () => {
    expect([...ORDER].sort()).toEqual(Object.keys(hmrcChannels).sort())
    expect(LAST.every((c) => c in hmrcChannels)).toBe(true)
    // Every input is for a channel the contract declares, so none is left over from a renamed or removed one.
    expect(Object.keys(INPUTS).filter((c) => !Object.hasOwn(hmrcChannels, c))).toEqual([])
  })

  it('finds the planted values where they belong, so a scan that found nothing means something', async () => {
    const k = await practice()
    // Held in main: the secret and the refresh token are stored (sealed), and the secret is sent to HMRC's token endpoint.
    await k.ipc.call('hmrcConnection.testConnection', undefined)
    expect(leaksIn(sentBodies.join('\n'))).toContain('sandboxSecret')
    expect(leaksIn(LEAKY_BODY).sort()).toEqual(['hmrcAccessToken', 'hmrcRefreshToken', 'periodKey', 'sandboxSecret'])
    // The block is the block channel's input, and the secret it carries opens in main, with the licence key and signing keys the handlers are given.
    expect(leaksIn(JSON.stringify(inputFor('hmrcConnection.enterLicenceSecret', k, '')))).toEqual(['licenceBlock'])
    expect(enterLicenceSecret(k.db, actorFor('partner'), LICENCE_BLOCK, { licenceKey: LICENCE_KEY, packaged: true, trustedKeys: { 0: SIGNER.publicKey } }, new Date('2026-11-02T12:00:00Z')).outcome).toBe('replaced')
    expect(clientSecret(k.db, 'production')).toBe(PLANTED.licenceSecret)
  })

  it('returns none of them from any channel, in a result, an error or an event, nor writes one into the exported log', async () => {
    const k = await practice()
    const exportPath = join(scratch('aeterna-hmrc-boundary-'), 'export.csv')
    const answered: Record<string, string[]> = {}
    const refused: string[] = []
    for (const channel of ORDER) {
      const r = await k.ipc.call(channel, inputFor(channel, k, exportPath))
      const leaks = leaksIn(JSON.stringify(r))
      if (leaks.length > 0) answered[channel] = leaks
      if (!r.ok) refused.push(`${channel}: ${r.error.code}`)
    }
    // Every channel answered, so each result was a real one, not a refusal that says nothing.
    expect(refused).toEqual([])
    const events = leaksIn(JSON.stringify(k.ipc.events))
    if (events.length > 0) answered.events = events
    if (existsSync(exportPath)) {
      const csv = leaksIn(readFileSync(exportPath, 'utf8'))
      if (csv.length > 0) answered['hmrcApiLog.export (file)'] = csv
    }
    expect(answered).toEqual({})
  })
})

// ── 4. Client access ─────────────────────────────────────────────────────────

/**
 * A practice for one scoping call: the sandbox's credentials, one connection,
 * HMRC's rate limit on a clock of its own and the leaky stand-in for HMRC,
 * which answers each Agent Authorisation call with a request in HMRC's shape.
 */
function agentPractice(k: ScopeKit): number {
  saveSettings(k.db, actorFor('partner'), { sandboxClientId: 'madeUpSandboxClient01', sandboxClientSecret: PLANTED.sandboxSecret }, k.now(), { development: true })
  let limiterMs = 0
  setHmrcLimiter(
    new HmrcRateLimiter({
      now: () => limiterMs,
      setTimer: (fn, ms) => {
        limiterMs += ms
        queueMicrotask(fn)
        return null
      },
      clearTimer: () => undefined
    })
  )
  configureHmrcHandlers({
    request: leakyHmrc,
    sleep: async () => undefined,
    openBrowser: async () => undefined,
    documentsRoot: null,
    headerSet: async (i) => ({ method: i.method, environment: i.environment, headers: { 'Gov-Client-Connection-Method': i.method }, omissions: [], blocked: false, blockedBy: [] })
  })
  return saveConnection(k.db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:sent-invitations', 'write:sent-invitations', 'read:vat', 'write:vat'], refreshToken: PLANTED.refreshToken, grantedAt: k.now(), connectedBy: actorFor('partner').id }).id
}

/** A request the client under test has not answered yet, sent under the connection. */
function waitingRequest(k: ScopeKit, connectionId: number): number {
  const at = k.now().toISOString()
  return Number(
    k.db
      .prepare(
        `INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, agent_type, connection_id, status, client_link, expires_on, created_at, updated_at)
         VALUES ('sandbox', ?, ?, 'MTD-VAT', 'main', ?, 'pending', NULL, '2026-11-23', ?, ?)`
      )
      .run(INVITATION, k.clientId, connectionId, at, at).lastInsertRowid
  )
}

/** Each caller signs in having just entered the password again, as de-authorising asks. */
function withPasswordEntered(k: ScopeKit): void {
  k.signInAs = (who) => {
    const sessionId = createSession(k.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, k.now())
    bindSession(k.ipc.senderId, sessionId)
    grantReauth(sessionId, k.now())
  }
}

const showsRequest = (a: { requests: Array<{ invitationId: string }> }): boolean => a.requests.some((r) => r.invitationId === INVITATION)

describe('the hmrcAgent channels and client access (P8.27; 07 §30.7)', () => {
  proveClientScoping({
    'hmrcAgent.authorisation': {
      arrange: (k) => {
        waitingRequest(k, agentPractice(k))
        return { clientId: k.clientId }
      },
      shows: showsRequest
    },
    'hmrcAgent.request': { arrange: (k) => ({ clientId: k.clientId, connectionId: agentPractice(k), ...VAT_FACTS }), shows: 'refused' },
    'hmrcAgent.refresh': {
      arrange: (k) => {
        waitingRequest(k, agentPractice(k))
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcAgent.cancel': { arrange: (k) => ({ id: waitingRequest(k, agentPractice(k)) }), shows: 'refused' },
    'hmrcAgent.check': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId, ...VAT_FACTS }
      },
      shows: 'refused'
    },
    'hmrcAgent.deauthorise': {
      arrange: (k) => {
        withPasswordEntered(k)
        return { clientId: k.clientId, connectionId: agentPractice(k), service: 'MTD-VAT', vrn: VAT_FACTS.vrn }
      },
      shows: 'refused',
      minRole: 'partner'
    }
  })
})

const showsVat = (v: { clientId: number; obligations: unknown[] }, k: ScopeKit): boolean => v.clientId === k.clientId && v.obligations.length > 0

describe('the hmrcVat and hmrcPay channels and client access (P8.42; 07 §30.7)', () => {
  proveClientScoping({
    'hmrcVat.client': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: showsVat
    },
    'hmrcVat.returnForm': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: (f, k) => f.clientId === k.clientId && f.periods.length > 0
    },
    'hmrcVat.submit': {
      arrange: (k) => {
        withPasswordEntered(k)
        const connectionId = agentPractice(k)
        return vatReturnInput(k.clientId, vatPeriod(k.db, k.clientId), connectionId)
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcVat.checkReturn': {
      arrange: (k) => {
        const connectionId = agentPractice(k)
        return { obligationId: vatPeriod(k.db, k.clientId), connectionId }
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcVat.checkNumber': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcPay.journeys': {
      arrange: (k) => {
        agentPractice(k)
        payJourney(k.db, k.clientId, k.now())
        return { clientId: k.clientId }
      },
      shows: (p, k) => p.clientId === k.clientId && p.journeys.length > 0
    },
    'hmrcPay.start': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId, regime: 'Vat' }
      },
      shows: 'refused'
    },
    'hmrcPay.check': {
      arrange: (k) => {
        agentPractice(k)
        return { id: payJourney(k.db, k.clientId, k.now()) }
      },
      shows: 'refused'
    }
  })
})

describe('the client file’s hmrcSync channels and client access (P8.62a; 07 §27.1, §27.3, §30.7, OD-36, OD-49)', () => {
  proveClientScoping({
    'hmrcSync.identity': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: identityShown(k.db, k.clientId, k.now()).clientId }
      },
      shows: (i, k) => i.clientId === k.clientId && i.hmrcBusinessName === BUSINESS_NAME
    },
    'hmrcSync.confirmIdentity': {
      arrange: (k) => {
        agentPractice(k)
        return identityShown(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcSync.chooseVatFiler': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcSync.suggestions': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: (s, k) => s.clientId === k.clientId && s.suggestions.length > 0
    },
    'hmrcSync.applySuggestion': {
      arrange: (k) => {
        agentPractice(k)
        const s = suggestionShown(k.db, k.clientId, k.now())
        return { clientId: s.clientId, id: s.id as 'mtdVat', value: s.value }
      },
      shows: 'refused'
    }
  })
})

const onLedger = (s: { ledger: Array<{ client: { id: number } }> }, k: ScopeKit): boolean => s.ledger.some((l) => l.client.id === k.clientId)

describe('the sync’s hmrcSync channels and client access (P8.63b; 07 §29.4, §29.5, §29.7, §30.7, OD-36, OD-42)', () => {
  proveClientScoping({
    'hmrcSync.status': {
      arrange: (k) => {
        agentPractice(k)
        shadowLooks(k.db, k.clientId, k.now())
      },
      shows: onLedger,
      minRole: 'manager'
    },
    'hmrcSync.syncNow': {
      arrange: (k) => {
        agentPractice(k)
        shadowLooks(k.db, k.clientId, k.now())
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'manager'
    },
    'hmrcSync.refreshClient': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcSync.shadowDiff': {
      arrange: (k) => {
        shadowLooks(k.db, k.clientId, k.now())
        return {}
      },
      shows: (d, k) => d.results.some((r) => r.client.id === k.clientId),
      minRole: 'manager'
    },
    'hmrcSync.markExplained': {
      arrange: (k) => {
        withPasswordEntered(k)
        return { resultId: shadowLooks(k.db, k.clientId, k.now()) }
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.signOff': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now(), { looks: 10, clean: true })
        return { scope: 'pilot', clientIds: [k.clientId] }
      },
      shows: (s, k) => s.clients.some((c) => c.id === k.clientId),
      minRole: 'partner'
    },
    'hmrcSync.setFeed': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now())
        return { mode: 'off' }
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'partner'
    },
    'hmrcSync.setPilot': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now())
        return { remove: [k.clientId] }
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'partner'
    },
    'hmrcSync.held': {
      arrange: (k) => {
        heldChange(k.db, k.clientId, k.now())
      },
      shows: (h, k) => h.clients.some((c) => c.client.id === k.clientId),
      minRole: 'manager'
    },
    'hmrcSync.acceptHeld': {
      arrange: (k) => {
        withPasswordEntered(k)
        return heldChange(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.rejectHeld': {
      arrange: (k) => {
        withPasswordEntered(k)
        return heldChange(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.report': {
      arrange: (k) => {
        shadowLooks(k.db, k.clientId, k.now())
        return {}
      },
      shows: (r, k) => r.report?.clients.some((c) => c.client.id === k.clientId) ?? false,
      minRole: 'manager'
    },
    // A VAT client with no VAT return stored yet: a line with neither period, and the plan problem's reason.
    'hmrcSync.coverage': {
      arrange: (k) => {
        vatPeriod(k.db, k.clientId)
        k.db.prepare(`INSERT INTO client_services (client_id, service, frequency) VALUES (?, 'vat', 'quarterly')`).run(k.clientId)
      },
      shows: (c, k) => c.lines.some((l) => l.client.id === k.clientId),
      minRole: 'manager'
    }
  })
})

describe('the hmrcItsa channel and client access (P8.82; 07 §30.2, §30.7, OD-36)', () => {
  proveClientScoping({
    'hmrcItsa.client': {
      arrange: (k) => {
        incomeTax(k.db, k.clientId, agentPractice(k))
        return { clientId: k.clientId }
      },
      // The client's section, with the main agent's parts, and never the NINO on the record.
      shows: (v, k) =>
        v.clientId === k.clientId && v.agentType === 'main' && v.hasNino && v.obligations.length > 0 && v.estimate !== null && v.penalties !== null && !JSON.stringify(v).includes(ITSA_NINO)
    }
  })
})

// ── 3. The renderer ──────────────────────────────────────────────────────────

/** The code the window is built from: the renderer, the preload, and shared code, which both sides bundle. */
const WINDOW_SIDE = [...sources('src/renderer'), ...sources('src/preload'), ...sources('src/shared')]

/** HMRC's domains: its API hosts are under the first, its sign-in pages under the second. */
const HMRC_DOMAIN = /(^|\.)(hmrc\.gov\.uk|tax\.service\.gov\.uk)$/i

/** The hosts main calls HMRC's APIs and token endpoint on (src/main/integrations/hmrc/config.ts). */
const API_HOSTS = new Set(Object.values(HMRC_PROFILES).flatMap((p) => [new URL(p.apiBase).host, new URL(p.tokenUrl).host]))

/**
 * HMRC's web pages the window may link to, opened in the system browser
 * (src/main/app/external-links.ts), never called: Manage authority, where a
 * person withdraws the authority they gave software (KB §B5), in each
 * environment, and the Developer Hub's applications (07 §26.4, C13.8).
 */
const BROWSER_PAGES = new Set([
  'https://test-www.tax.service.gov.uk/applications-manage-authority',
  'https://www.tax.service.gov.uk/applications-manage-authority',
  'https://developer.service.hmrc.gov.uk/developer/applications'
])

const URL_IN_TEXT = /\b(https?|wss?):\/\/([a-z0-9.-]+)(?::\d+)?([^\s'"`<>)]*)/gi
const BARE_HOST = /^[a-z0-9.-]+$/i

/** Every HMRC address written in a string or template of the code, as `file:line text`, with the reason it is refused; none for the pages a link may open. */
function hmrcAddresses(file: string, text: string): string[] {
  const sf = parse(file, text)
  const found: string[] = []
  const check = (n: ts.Node, value: string): void => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
    if (BARE_HOST.test(value) && HMRC_DOMAIN.test(value)) found.push(`${file}:${line} ${value} (a host)`)
    for (const m of value.matchAll(URL_IN_TEXT)) {
      const host = m[2].toLowerCase()
      if (!HMRC_DOMAIN.test(host)) continue
      const url = m[0]
      if (API_HOSTS.has(host)) found.push(`${file}:${line} ${url} (an API host)`)
      else if (/\/oauth\//i.test(m[3])) found.push(`${file}:${line} ${url} (an OAuth endpoint)`)
      else if (!BROWSER_PAGES.has(url)) found.push(`${file}:${line} ${url} (not a page a link may open)`)
    }
  }
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n)) check(n, n.text)
    else if (ts.isTemplateExpression(n)) {
      check(n.head, n.head.text)
      for (const span of n.templateSpans) check(span.literal, span.literal.text)
    } else if (ts.isJsxText(n)) check(n, n.text)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return found
}

describe('the renderer holds no HMRC host (C7.19; 07 §26.1, §26.6)', () => {
  it('reads the window’s code', () => {
    expect(WINDOW_SIDE.length).toBeGreaterThan(50)
    expect(WINDOW_SIDE).toContain('src/renderer/src/screens/hmrc/settings/useHmrcSettings.ts')
    expect(WINDOW_SIDE).toContain('src/preload/index.ts')
    expect([...API_HOSTS].sort()).toEqual(['api.service.hmrc.gov.uk', 'test-api.service.hmrc.gov.uk'])
  })

  it('catches an API host, an OAuth endpoint, a bare host and an unlisted page, but not a comment or a listed page', () => {
    const code = [
      "const base = 'https://test-api.service.hmrc.gov.uk/organisations/vat'",
      'const token = `https://api.service.hmrc.gov.uk/oauth/token?x=${1}`',
      "const signIn = 'https://www.tax.service.gov.uk/oauth/authorize'",
      "const host = 'api.service.hmrc.gov.uk'",
      "const other = 'https://www.tax.service.gov.uk/business-account'",
      '// https://api.service.hmrc.gov.uk in a comment does not count',
      "const ok = 'https://www.tax.service.gov.uk/applications-manage-authority'",
      "const companies = 'https://find-and-update.company-information.service.gov.uk/'"
    ].join('\n')
    const found = hmrcAddresses('src/renderer/src/made-up.ts', code)
    expect(found.map((f) => f.slice(f.lastIndexOf('(')))).toEqual(['(an API host)', '(an API host)', '(an OAuth endpoint)', '(a host)', '(not a page a link may open)'])
  })

  it('finds no HMRC host in the window’s code, only the pages a link opens', () => {
    const found = WINDOW_SIDE.flatMap((f) => hmrcAddresses(f, readFileSync(join(ROOT, f), 'utf8')))
    expect(found).toEqual([])
  })
})
