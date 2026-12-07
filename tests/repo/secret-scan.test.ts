/**
 * P4.1 (GAP-TRD-20): the secret scan (scripts/secret-scan.mjs), run in a temporary repository.
 *
 * CLAUDE.md, "Secrets and client data": the database key file, the vendor's licence signing key
 * and its folder, the master workbook and a printed or saved recovery or vault sheet are never
 * committed; the development signing key is the one deliberate exception. The pre-commit hook and
 * the checks job both run the scan, and until this test nothing ran the scan against a file it
 * must refuse. Each case stages one made-up file in a new repository and reads what the scan
 * prints and how it exits: staged files as staged (the default), then every tracked file (--all).
 *
 * The sheet warning is joined at run time, as the scan itself does, because the scan refuses any
 * file but the two templates that holds it; written out here, this test could not be committed.
 * P1.3b's made-up secrets (a PEM private key, an Ed25519 private key in base64, GitHub tokens) are
 * built at run time for the same reason, and none of them is a working key or token. So is
 * P1.3c's line from the import report, which the scan refuses in any file but its generators.
 *
 * The scan is run as a command, so nothing here imports it. Its text is imported instead, so that
 * a change to the script is related to this test (the gate and the hook run related tests).
 * P1.3f: `.gitignore` lists, in lower case, every kind the scan refuses by its name, so the last
 * block copies it into a temporary repository and asks git which made-up files it ignores.
 */
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- a ?raw import has no declaration here; it gives the script's text and relates this test to the script
import scanSource from '../../scripts/secret-scan.mjs?raw'

const ROOT = join(__dirname, '..', '..')
const SCAN = join(ROOT, 'scripts', 'secret-scan.mjs')

/** The warning both sheets print, never written out in one piece (see the header). */
const SHEET_WARNING = ['Keep this sheet', 'sealed and locked away'].join(' ')
const DEVELOPMENT_KEY = 'tools/licence-generator/dev/development-signing-key.json'
const SHEET_TEMPLATES = ['src/main/security/recovery-sheet.ts', 'src/main/references/vault-sheet.ts'] as const

/** A made-up key in the shape `npm run licence -- init` writes (tools/licence-generator/vault.ts). */
const SEALED_KEY = JSON.stringify({ format: 'aeterna-licence-signing-key', version: 1, keyId: 9, publicKey: 'made-up', sealed: 'made-up' })
/** A made-up key in the shape of the development key (an unsealed private key). */
const PLAIN_KEY = JSON.stringify({ format: 'aeterna-licence-development-key', keyId: 15, publicKey: 'made-up', privateKeyPkcs8: 'made-up' })
const SHEET_TEXT = `<h1>Recovery sheet</h1>\n<p>${SHEET_WARNING}, apart from the computer and its backups.</p>\n`

/** A PEM block with `label`, holding made-up bytes; the label decides whether it is a private key. */
const pem = (label: string): string => [`-----BEGIN ${label}-----`, 'bWFkZS11cCwgbm90IGEga2V5', `-----END ${label}-----`, ''].join('\n')
/** The DER header every Ed25519 private key in PKCS #8 starts with, in base64, as the scan builds it. */
const ED25519_PRIVATE_HEADER = Buffer.from('302e020100300506032b6570', 'hex').toString('base64')
/** A made-up Ed25519 private key in base64: the header, then made-up bytes in place of the key. */
const ED25519_PRIVATE = `${ED25519_PRIVATE_HEADER}BCIEIG1hZGUtdXAsIG5vdCBhIGtleSwgbWFkZS11cCEh`
/** A made-up Ed25519 public key in base64 (SPKI's header): public, so the scan lets it through. */
const ED25519_PUBLIC = `${Buffer.from('302a300506032b6570032100', 'hex').toString('base64')}bWFkZS11cCwgbm90IGEga2V5LCBtYWRlLXVwISE=`
/** A made-up GitHub token: `prefix`, an underscore and `length` letters and digits. */
const token = (prefix: string, length = 36): string => `${prefix}_${'Ma4dE0uPn0Tr3aL'.repeat(6).slice(0, length)}`
const SPREADSHEET = 'a spreadsheet (the master workbook is never committed)'
const CSV = 'a CSV file (an export of client data is never committed)'
const DATABASE = 'a database file (the practice’s data is never committed)'
const ENV_FILE = 'an environment file (.env files hold keys and passwords)'
const KEY_FILE = 'a key or certificate file'
const PEM_KEY = 'a private key (a PEM private key block)'
const ED25519_KEY = 'an Ed25519 private key (only the development key’s folder may hold one)'
const GITHUB_TOKEN = 'a GitHub token'
/** P1.3c: the line under the import report's heading, joined at run time as the scan joins it. */
const IMPORT_REPORT_LINE = ['**Nothing has been written.**', 'This is a dry run.'].join(' ')
/** The two generators that print it, the only files the scan lets hold it. */
const IMPORT_REPORT_GENERATORS = ['src/main/import/core/report.ts', 'recovered-from-claude-chat/early-bundles/crm-import/src/main/import/core/report.ts'] as const
/** A saved import report as the app writes it, with made-up rows. */
const REPORT_TEXT = `# Import preview — Made-up LLP master.xlsx\n\n${IMPORT_REPORT_LINE}\n\n| warning | Missing UTR | 1 | Made-up Ltd |\n`
const BACKUP = 'an AETERNA CRM backup (the practice’s data is never committed)'
const IMPORT_REPORT = 'a saved import report (it quotes rows from the practice’s workbook)'
/** P1.3f: the reasons the scan gives a file for its name alone, whatever it holds (P1.3 to P1.3d, P1.3g). */
const BY_NAME: ReadonlySet<string> = new Set([
  'the database key file',
  'a file from the licence signing key folder',
  SPREADSHEET,
  CSV,
  'a PDF (the recovery and vault sheets are saved as PDFs)',
  DATABASE,
  BACKUP,
  ENV_FILE,
  KEY_FILE
])

interface Case {
  readonly name: string
  readonly path: string
  readonly content: string
  readonly reason: string
}

/** Every kind P1.3 to P1.3g refuse, each with the reason the scan gives. */
const REFUSED: readonly Case[] = [
  { name: 'the database key file', path: 'database-key.json', content: '{"key":"made-up"}', reason: 'the database key file' },
  { name: 'the database key file in a folder', path: 'data/practice/database-key.json', content: 'not even JSON', reason: 'the database key file' },
  { name: 'the database key file, in capitals', path: 'backup/DATABASE-KEY.JSON', content: 'made-up', reason: 'the database key file' },
  { name: 'a file in the signing key folder', path: '.aeterna-licensing/signing-key-0.json', content: '{}', reason: 'a file from the licence signing key folder' },
  { name: 'a file in a copy of the signing key folder', path: 'backup/.aeterna-licensing/notes.txt', content: 'made-up', reason: 'a file from the licence signing key folder' },
  { name: 'a workbook', path: 'clients/Master.xlsx', content: 'made-up', reason: 'a spreadsheet (the master workbook is never committed)' },
  { name: 'a workbook with macros, in capitals', path: 'MASTER.XLSM', content: 'made-up', reason: 'a spreadsheet (the master workbook is never committed)' },
  { name: 'a PDF', path: 'sheets/recovery-sheet.pdf', content: '%PDF-1.4 made-up', reason: 'a PDF (the recovery and vault sheets are saved as PDFs)' },
  { name: 'a PDF, in capitals', path: 'VAULT.PDF', content: '%PDF-1.4 made-up', reason: 'a PDF (the recovery and vault sheets are saved as PDFs)' },
  { name: 'a sealed signing key', path: 'keys/signing-key-9.json', content: SEALED_KEY, reason: 'a sealed licence signing key' },
  { name: 'a private signing key', path: 'keys/plain.json', content: PLAIN_KEY, reason: 'a private signing key' },
  { name: 'the development key under another path', path: 'tools/licence-generator/development-signing-key.json', content: PLAIN_KEY, reason: 'a private signing key' },
  { name: 'a sheet saved as a web page', path: 'notes/recovery.html', content: SHEET_TEXT, reason: 'a printed recovery or vault sheet' },
  { name: 'a sheet pasted into a text file', path: 'vault-sheet.txt', content: `Vault passphrase sheet\n${SHEET_WARNING}.\n`, reason: 'a printed recovery or vault sheet' },
  { name: 'a sheet template under another path', path: 'src/main/security/copy-of-recovery-sheet.ts', content: `export const html = '${SHEET_WARNING}'\n`, reason: 'a printed recovery or vault sheet' },
  // P1.3b: other spreadsheets and exports of client data.
  { name: 'a spreadsheet in the old Excel format', path: 'exports/Clients.xls', content: 'made-up', reason: SPREADSHEET },
  { name: 'an OpenDocument spreadsheet, in capitals', path: 'exports/FEES.ODS', content: 'made-up', reason: SPREADSHEET },
  { name: 'a Numbers spreadsheet', path: 'exports/deadlines.numbers', content: 'made-up', reason: SPREADSHEET },
  { name: 'a file in a Numbers package', path: 'Budget.numbers/Index.zip', content: 'made-up', reason: SPREADSHEET },
  { name: 'a CSV export', path: 'exports/audit-log.csv', content: 'id,when,who\n1,2026-12-06,made-up\n', reason: CSV },
  { name: 'a CSV export, in capitals', path: 'CLIENTS.CSV', content: 'name\nmade-up\n', reason: CSV },
  // Databases and their journals.
  { name: 'a database', path: 'aeterna.db', content: 'made-up', reason: DATABASE },
  { name: 'a database’s write-ahead log', path: 'data/aeterna.db-wal', content: 'made-up', reason: DATABASE },
  { name: 'a database’s shared memory file', path: 'data/aeterna.db-shm', content: 'made-up', reason: DATABASE },
  { name: 'a database’s journal', path: 'data/aeterna.db-journal', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite file', path: 'backup/practice.sqlite', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite 3 file, in capitals', path: 'backup/PRACTICE.SQLITE3', content: 'made-up', reason: DATABASE },
  // Environment files, an example among them: none is committed, so none is excepted.
  { name: 'a .env file', path: '.env', content: 'API_KEY=made-up\n', reason: ENV_FILE },
  { name: 'a .env file for one environment', path: 'config/.env.production', content: 'API_KEY=made-up\n', reason: ENV_FILE },
  { name: 'a .env file in capitals', path: 'config/.ENV.LOCAL', content: 'API_KEY=made-up\n', reason: ENV_FILE },
  { name: 'a .env example', path: '.env.example', content: 'API_KEY=\n', reason: ENV_FILE },
  // Key and certificate files, whatever they hold.
  { name: 'a PKCS #12 certificate (Windows code signing)', path: 'signing/codesign.pfx', content: 'made-up', reason: KEY_FILE },
  { name: 'a PKCS #12 certificate under its other name', path: 'signing/apple.p12', content: 'made-up', reason: KEY_FILE },
  { name: 'a PEM file', path: 'tls/server.pem', content: pem('CERTIFICATE'), reason: KEY_FILE },
  { name: 'a key file, in capitals', path: 'tls/server.KEY', content: 'made-up', reason: KEY_FILE },
  // A PEM private key in any file.
  { name: 'a PKCS #8 private key in a text file', path: 'notes/key.txt', content: pem('PRIVATE KEY'), reason: PEM_KEY },
  { name: 'an RSA private key in source', path: 'src/main/fixture.ts', content: `export const key = \`${pem('RSA PRIVATE KEY')}\`\n`, reason: PEM_KEY },
  { name: 'an EC private key', path: 'notes/ec.txt', content: pem('EC PRIVATE KEY'), reason: PEM_KEY },
  { name: 'an encrypted private key', path: 'notes/encrypted.txt', content: pem('ENCRYPTED PRIVATE KEY'), reason: PEM_KEY },
  { name: 'an OpenSSH private key, no extension', path: 'deploy/id_ed25519', content: pem('OPENSSH PRIVATE KEY'), reason: PEM_KEY },
  { name: 'a PGP private key', path: 'notes/signing.asc', content: pem('PGP PRIVATE KEY BLOCK'), reason: PEM_KEY },
  // An Ed25519 private key in base64, outside the development key's folder.
  { name: 'an Ed25519 private key in a text file', path: 'notes/ed25519.txt', content: `private key: ${ED25519_PRIVATE}\n`, reason: ED25519_KEY },
  { name: 'an Ed25519 private key in source', path: 'src/main/licence/fixture.ts', content: `export const KEY = '${ED25519_PRIVATE}'\n`, reason: ED25519_KEY },
  { name: 'an Ed25519 private key beside the development folder', path: 'tools/licence-generator/dev-key-copy.txt', content: ED25519_PRIVATE, reason: ED25519_KEY },
  // GitHub tokens of every kind.
  { name: 'a personal access token in a workflow', path: '.github/workflows/release.yml', content: `env:\n  GH_TOKEN: ${token('ghp')}\n`, reason: GITHUB_TOKEN },
  { name: 'an OAuth token', path: 'scripts/publish.mjs', content: `const auth = '${token('gho')}'\n`, reason: GITHUB_TOKEN },
  { name: 'a user-to-server token', path: 'notes/ghu.txt', content: token('ghu'), reason: GITHUB_TOKEN },
  { name: 'a server-to-server token', path: 'notes/ghs.txt', content: `Bearer ${token('ghs')}`, reason: GITHUB_TOKEN },
  { name: 'a refresh token', path: 'notes/ghr.txt', content: `refresh=${token('ghr')}`, reason: GITHUB_TOKEN },
  { name: 'a fine-grained token in the documents', path: 'docs/notes.md', content: `Token: ${token('github_pat', 82)}\n`, reason: GITHUB_TOKEN },
  // P1.3c: the app's own copies of client data. A backup, whatever it holds, and the file it is written to first.
  { name: 'a backup', path: 'backups/AETERNA CRM backup - Made-up LLP - 2026-12-06 12.30.aeterna', content: 'made-up', reason: BACKUP },
  { name: 'a backup being written', path: 'x.aeterna.partial', content: 'made-up', reason: BACKUP },
  { name: 'a backup, in capitals', path: 'BACKUP.AETERNA', content: 'made-up', reason: BACKUP },
  // A saved import report, under the name the app suggests or any other, and the generator's line copied elsewhere.
  { name: 'a saved import report', path: 'notes/Import preview - Made-up LLP - 2026-12-06.md', content: REPORT_TEXT, reason: IMPORT_REPORT },
  { name: 'an import report pasted into a text file', path: 'notes/report.txt', content: REPORT_TEXT, reason: IMPORT_REPORT },
  { name: 'the report generator under another path', path: 'src/main/import/core/report-copy.ts', content: `L.push('${IMPORT_REPORT_LINE}', '')\n`, reason: IMPORT_REPORT },
  // P1.3e: the generators are excepted at their own paths only, not by the end of their name.
  { name: 'the report generator under its own name in another folder', path: 'notes/report.ts', content: `L.push('${IMPORT_REPORT_LINE}', '')\n`, reason: IMPORT_REPORT },
  // P1.3d: the neighbours of what the scan refused by name. Excel's binary and template workbooks.
  { name: 'an Excel binary workbook', path: 'clients/Master.xlsb', content: 'made-up', reason: SPREADSHEET },
  { name: 'an Excel template, in capitals', path: 'templates/FEES.XLTX', content: 'made-up', reason: SPREADSHEET },
  { name: 'an Excel template with macros', path: 'templates/deadlines.xltm', content: 'made-up', reason: SPREADSHEET },
  // A TSV export, with the CSV export's reason.
  { name: 'a TSV export', path: 'exports/clients.tsv', content: 'name\tUTR\nmade-up\t\n', reason: CSV },
  { name: 'a TSV export, in capitals', path: 'exports/FEES.TSV', content: 'made-up', reason: CSV },
  // SQLite's other files: a database named .db3, and the journals beside a .sqlite, .sqlite3 or .db3 file.
  { name: 'a SQLite database named .db3', path: 'backup/practice.db3', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite file’s write-ahead log', path: 'backup/practice.sqlite-wal', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite file’s shared memory file, in capitals', path: 'backup/PRACTICE.SQLITE-SHM', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite file’s journal', path: 'backup/practice.sqlite-journal', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite 3 file’s write-ahead log', path: 'backup/practice.sqlite3-wal', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite 3 file’s shared memory file', path: 'backup/practice.sqlite3-shm', content: 'made-up', reason: DATABASE },
  { name: 'a SQLite 3 file’s journal', path: 'backup/practice.sqlite3-journal', content: 'made-up', reason: DATABASE },
  { name: 'a .db3 file’s write-ahead log', path: 'backup/practice.db3-wal', content: 'made-up', reason: DATABASE },
  { name: 'a .db3 file’s shared memory file', path: 'backup/practice.db3-shm', content: 'made-up', reason: DATABASE },
  { name: 'a .db3 file’s journal, in capitals', path: 'backup/PRACTICE.DB3-JOURNAL', content: 'made-up', reason: DATABASE },
  // Other key stores, whatever they hold.
  { name: 'a KeePass vault', path: 'vault/Practice.kdbx', content: 'made-up', reason: KEY_FILE },
  { name: 'a PuTTY private key', path: 'deploy/server.ppk', content: 'PuTTY-User-Key-File-3: ssh-ed25519\nmade-up\n', reason: KEY_FILE },
  { name: 'a Java key store', path: 'signing/release.jks', content: 'made-up', reason: KEY_FILE },
  { name: 'a Java key store under its other name, in capitals', path: 'signing/RELEASE.KEYSTORE', content: 'made-up', reason: KEY_FILE },
  // P1.3g: Excel's older template workbook, and LibreOffice's template and flat spreadsheets beside .ods.
  { name: 'an older Excel template', path: 'clients/Master.xlt', content: 'made-up', reason: SPREADSHEET },
  { name: 'an older Excel template, in capitals', path: 'templates/FEES.XLT', content: 'made-up', reason: SPREADSHEET },
  { name: 'an OpenDocument spreadsheet template', path: 'templates/deadlines.ots', content: 'made-up', reason: SPREADSHEET },
  { name: 'a flat OpenDocument spreadsheet', path: 'exports/clients.fods', content: '<?xml version="1.0"?>\n<office:document>made-up</office:document>\n', reason: SPREADSHEET }
]

/** What must pass: the one deliberate exception, the two templates, ordinary files, and what is close to a secret but isn't one. */
const ALLOWED: readonly Omit<Case, 'reason'>[] = [
  { name: 'the development key at its own path', path: DEVELOPMENT_KEY, content: PLAIN_KEY },
  { name: 'the recovery sheet template', path: SHEET_TEMPLATES[0], content: `export const html = '${SHEET_WARNING}'\n` },
  { name: 'the vault sheet template', path: SHEET_TEMPLATES[1], content: `export const html = '${SHEET_WARNING}'\n` },
  { name: 'an ordinary JSON file', path: 'package.json', content: '{"name":"made-up","format":"something-else"}' },
  { name: 'a JSON file that does not parse', path: 'broken.json', content: '{ not JSON' },
  { name: 'a source file that names the key file', path: 'src/main/app/paths.ts', content: "export const KEY_FILE = 'database-key.json'\n" },
  // P1.3b: close to a refused kind, but no secret.
  { name: 'an Ed25519 private key in the development key’s folder', path: 'tools/licence-generator/dev/notes.txt', content: ED25519_PRIVATE },
  { name: 'an Ed25519 public key', path: 'src/main/licence/fixture-public.ts', content: `export const PUBLIC = '${ED25519_PUBLIC}'\n` },
  { name: 'a certificate', path: 'tls/ca.crt', content: pem('CERTIFICATE') },
  { name: 'a public key in PEM', path: 'keys/public.txt', content: pem('PUBLIC KEY') },
  { name: 'the prefixes of GitHub’s tokens alone', path: 'docs/tokens.md', content: 'Tokens start ghp_, gho_, ghu_, ghs_, ghr_ or github_pat_.\n' },
  { name: 'a token one character short', path: 'notes/short.txt', content: token('ghp', 35) },
  { name: 'a word that ends like a token’s prefix', path: 'notes/sighs.txt', content: token('sighs') },
  { name: 'a source file named env', path: 'src/main/app/env.ts', content: 'export const ENV = process.env\n' },
  { name: 'a source file that names the refused kinds', path: 'src/main/import/kinds.ts', content: "export const KINDS = ['.xlsx', '.csv', 'aeterna.db', '.env', '.pfx']\n" },
  // P1.3c: the report's generators at their own paths, and what names a backup or the report but is neither.
  { name: 'the import report generator', path: IMPORT_REPORT_GENERATORS[0], content: `L.push('${IMPORT_REPORT_LINE}', '')\n` },
  { name: 'the recovered import report generator', path: IMPORT_REPORT_GENERATORS[1], content: `L.push('${IMPORT_REPORT_LINE}', '')\n` },
  { name: 'a document that names the backup extension', path: 'docs/backups.md', content: 'A backup is saved as an `.aeterna` file.\n' },
  { name: 'the import report’s heading alone', path: 'tests/main/import/saved.test.ts', content: "expect(text).toContain('# Import preview — master.xlsx')\n" }
]

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) {
    // Git writes its objects read-only, and Windows deletes no read-only file (EPERM), so each is made writable first.
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) if (entry.isFile()) chmodSync(join(entry.parentPath, entry.name), 0o666)
    rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * The environment for git and the scan. Git's own variables are dropped: under the pre-commit
 * hook they name the real repository and its index, and a command run in the temporary one
 * would follow them there. HOME points away from the user's own git settings.
 */
function cleanEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('GIT_')) env[key] = value
  return { ...env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), GIT_CONFIG_NOSYSTEM: '1', ELECTRON_RUN_AS_NODE: '1' }
}

function run(command: string, args: readonly string[], cwd: string, home: string): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env: cleanEnv(home) })
  if (r.error) throw r.error
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

/** A new repository with `files` written and staged. */
function repositoryWith(files: readonly { path: string; content: string }[]): { dir: string; home: string } {
  const top = mkdtempSync(join(tmpdir(), 'aeterna-secret-scan-'))
  made.push(top)
  const dir = join(top, 'repo')
  const home = join(top, 'home')
  mkdirSync(dir)
  mkdirSync(home)
  const init = run('git', ['init', '--quiet'], dir, home)
  if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`)
  for (const file of files) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true })
    writeFileSync(join(dir, file.path), file.content)
    const add = run('git', ['add', '--force', '--', file.path], dir, home)
    if (add.status !== 0) throw new Error(`git add ${file.path} failed: ${add.stderr}`)
  }
  return { dir, home }
}

const scan = (repo: { dir: string; home: string }, ...args: string[]) => run(process.execPath, [SCAN, ...args], repo.dir, repo.home)

const HEADING = (count: number) => `Secret scan: ${count} file(s) must not be committed (CLAUDE.md, "Secrets and client data"):`

describe('the secret scan on staged files', () => {
  it.each(REFUSED)('refuses $name', ({ path, content, reason }) => {
    const r = scan(repositoryWith([{ path, content }]))
    expect(r.stderr.split('\n')).toEqual([HEADING(1), `  ${path}: ${reason}`, 'Unstage them (git restore --staged <file>).', ''])
    expect(r.status).toBe(1)
    expect(r.stdout).toBe('')
  })

  it.each(ALLOWED)('allows $name', ({ path, content }) => {
    const r = scan(repositoryWith([{ path, content }]))
    expect(r.stderr).toBe('')
    expect(r.stdout).toBe('Secret scan: 1 staged file(s), nothing refused.\n')
    expect(r.status).toBe(0)
  })

  it('names every refused file among allowed ones', () => {
    const r = scan(repositoryWith([...REFUSED, ...ALLOWED]))
    const lines = r.stderr.split('\n')
    expect(lines[0]).toBe(HEADING(REFUSED.length))
    expect(lines.slice(1, -2).sort()).toEqual(REFUSED.map((c) => `  ${c.path}: ${c.reason}`).sort())
    expect(r.status).toBe(1)
  })

  it('reads a file as staged, not as it stands in the folder', () => {
    const repo = repositoryWith([{ path: 'keys/signing-key-9.json', content: SEALED_KEY }])
    writeFileSync(join(repo.dir, 'keys/signing-key-9.json'), '{}')
    const r = scan(repo)
    expect(r.stderr).toContain('  keys/signing-key-9.json: a sealed licence signing key')
    expect(r.status).toBe(1)
  })

  it('leaves alone a file that is in the folder and not staged', () => {
    const repo = repositoryWith([{ path: 'notes.txt', content: 'made-up' }])
    writeFileSync(join(repo.dir, 'database-key.json'), '{"key":"made-up"}')
    const r = scan(repo)
    expect(r.stdout).toBe('Secret scan: 1 staged file(s), nothing refused.\n')
    expect(r.status).toBe(0)
  })

  it('passes with nothing staged', () => {
    const r = scan(repositoryWith([]))
    expect(r.stdout).toBe('Secret scan: 0 staged file(s), nothing refused.\n')
    expect(r.status).toBe(0)
  })
})

describe('the secret scan on every tracked file (--all)', () => {
  it.each(REFUSED)('refuses $name', ({ path, content, reason }) => {
    const r = scan(repositoryWith([{ path, content }]), '--all')
    expect(r.stderr.split('\n')).toEqual([HEADING(1), `  ${path}: ${reason}`, 'Remove them from git (git rm --cached <file>).', ''])
    expect(r.status).toBe(1)
  })

  it.each(ALLOWED)('allows $name', ({ path, content }) => {
    const r = scan(repositoryWith([{ path, content }]), '--all')
    expect(r.stderr).toBe('')
    expect(r.stdout).toBe('Secret scan: 1 tracked file(s), nothing refused.\n')
    expect(r.status).toBe(0)
  })

  it('reads a tracked file as it stands in the folder', () => {
    const repo = repositoryWith([{ path: 'notes/recovery.html', content: '<p>made-up</p>' }])
    writeFileSync(join(repo.dir, 'notes/recovery.html'), SHEET_TEXT)
    const r = scan(repo, '--all')
    expect(r.stderr).toContain('  notes/recovery.html: a printed recovery or vault sheet')
    expect(r.status).toBe(1)
  })

  it('passes over a tracked file that has been deleted from the folder', () => {
    const repo = repositoryWith([{ path: 'keys/plain.json', content: PLAIN_KEY }])
    rmSync(join(repo.dir, 'keys/plain.json'))
    const r = scan(repo, '--all')
    expect(r.stdout).toBe('Secret scan: 1 tracked file(s), nothing refused.\n')
    expect(r.status).toBe(0)
  })
})

describe('the secret scan and this repository', () => {
  it('finds the warning that both sheet templates print', () => {
    for (const template of SHEET_TEMPLATES) expect(readFileSync(join(ROOT, template), 'utf8'), template).toContain(SHEET_WARNING)
  })

  it('does not hold the warning in one piece, so it does not refuse itself', () => {
    expect(scanSource).not.toContain(SHEET_WARNING)
    expect(scanSource).toContain("['Keep this sheet', 'sealed and locked away'].join(' ')")
  })

  it('allows the real development key at its own path and nowhere else', () => {
    const key = readFileSync(join(ROOT, DEVELOPMENT_KEY), 'utf8')
    expect(JSON.parse(key)).toHaveProperty('privateKeyPkcs8')
    const inPlace = scan(repositoryWith([{ path: DEVELOPMENT_KEY, content: key }]))
    expect(inPlace.stderr).toBe('')
    expect(inPlace.status).toBe(0)
    const moved = scan(repositoryWith([{ path: 'keys/development-signing-key.json', content: key }]))
    expect(moved.stderr).toContain('  keys/development-signing-key.json: a private signing key')
    expect(moved.status).toBe(1)
  })

  it('looks for the header every Ed25519 private key starts with, and does not hold it itself', () => {
    const generated = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' })
    expect(generated.toString('base64').startsWith(ED25519_PRIVATE_HEADER)).toBe(true)
    expect(generated.toString('base64url').startsWith(ED25519_PRIVATE_HEADER)).toBe(true)
    const { privateKeyPkcs8 } = JSON.parse(readFileSync(join(ROOT, DEVELOPMENT_KEY), 'utf8')) as { privateKeyPkcs8: string }
    expect(privateKeyPkcs8.startsWith(ED25519_PRIVATE_HEADER)).toBe(true)
    expect(scanSource).not.toContain(ED25519_PRIVATE_HEADER)
    // Taken out of its folder, the development key's private key is refused like any other.
    const loose = scan(repositoryWith([{ path: 'notes/development-key.txt', content: privateKeyPkcs8 }]))
    expect(loose.stderr).toContain(`  notes/development-key.txt: ${ED25519_KEY}`)
    expect(loose.status).toBe(1)
  })

  it('finds the line that both import report generators print, and does not hold it in one piece', () => {
    for (const generator of IMPORT_REPORT_GENERATORS) expect(readFileSync(join(ROOT, generator), 'utf8'), generator).toContain(IMPORT_REPORT_LINE)
    expect(scanSource).not.toContain(IMPORT_REPORT_LINE)
    expect(scanSource).toContain("['**Nothing has been written.**', 'This is a dry run.'].join(' ')")
  })

  it('allows the SMTP tests’ certificate maker, which makes its key at run time', () => {
    // The P1.2 fixture is code, not a key file: `git ls-files` lists no certificate or key file to except.
    const path = 'tests/main/comms/test-cert.ts'
    const r = scan(repositoryWith([{ path, content: readFileSync(join(ROOT, path), 'utf8') }]))
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
  })

  it('passes on every file this repository tracks, this test among them', () => {
    // Git's own variables are dropped (see cleanEnv); HOME is kept, so this checkout's owner settings still apply.
    const env: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('GIT_')) env[key] = value
    const r = spawnSync(process.execPath, [SCAN, '--all'], { cwd: ROOT, encoding: 'utf8', env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })
    expect(r.stderr).toBe('')
    expect(r.stdout).toMatch(/^Secret scan: \d+ tracked file\(s\), nothing refused\.\n$/)
    expect(r.status).toBe(0)
  })
})

describe('the .gitignore beside the scan (P1.3f)', () => {
  /** A temporary repository holding this checkout's `.gitignore` and `files`, none of them staged but `.gitignore`. */
  function withGitignore(files: readonly string[]): { dir: string; home: string } {
    const repo = repositoryWith([{ path: '.gitignore', content: readFileSync(join(ROOT, '.gitignore'), 'utf8') }])
    for (const path of files) {
      mkdirSync(dirname(join(repo.dir, path)), { recursive: true })
      writeFileSync(join(repo.dir, path), 'made-up')
    }
    return repo
  }
  /** What `git check-ignore` says is ignored among `paths`, sorted, and its exit status. */
  const checkIgnore = (repo: { dir: string; home: string }, paths: readonly string[]) => {
    const r = run('git', ['check-ignore', '--', ...paths], repo.dir, repo.home)
    return { ignored: r.stdout.split('\n').filter(Boolean).sort(), status: r.status, stderr: r.stderr }
  }

  it('ignores a made-up file of each kind the scan refuses by its name, in lower case', () => {
    const byName = REFUSED.filter((c) => BY_NAME.has(c.reason))
    // Every reason given by name has a case, so every such kind is checked here.
    expect(new Set(byName.map((c) => c.reason))).toEqual(BY_NAME)
    const paths = [...new Set(byName.map((c) => c.path.toLowerCase()))].sort()
    const r = checkIgnore(withGitignore(paths), paths)
    expect(r.stderr).toBe('')
    expect(r.ignored).toEqual(paths)
    expect(r.status).toBe(0)
  })

  it('ignores none of the files the scan lets through, nor ordinary source', () => {
    const paths = [...ALLOWED.map((c) => c.path), 'src/x.ts', 'docs/x.md', 'env.ts'].sort()
    const r = checkIgnore(withGitignore(paths), paths)
    expect(r.stderr).toBe('')
    expect(r.ignored).toEqual([])
    expect(r.status).toBe(1)
  })

  it('ignores no file this repository tracks', () => {
    const env: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('GIT_')) env[key] = value
    const r = spawnSync('git', ['ls-files', '--cached', '--ignored', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', env })
    expect(r.stderr).toBe('')
    expect(r.stdout).toBe('')
    expect(r.status).toBe(0)
  })
})
