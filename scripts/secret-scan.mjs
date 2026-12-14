#!/usr/bin/env node
/**
 * Refuses files that must never be committed (CLAUDE.md "Secrets and client
 * data"): the database key file, the vendor's licence signing key and its
 * folder, the master workbook, and a printed recovery or vault sheet (saved by
 * the app as a PDF, whose text is compressed glyph codes, so any PDF is refused).
 * Since P1.3b, what a slip could also put in the repository: any other
 * spreadsheet or CSV export, a database, a .env file, a key or certificate
 * file, a PEM private key in any file, an Ed25519 private key in base64 outside
 * the development key's folder, and a GitHub token. Since P1.3c, the app's own
 * copies of client data: a backup (.aeterna, and .aeterna.partial while it is
 * written) and a saved import report. Since P1.3d, the neighbours of what it
 * refused by name: Excel's binary and template workbooks, a TSV export, SQLite's
 * other files and other key stores. Since P1.3g, Excel's older template workbook
 * (.xlt) and LibreOffice's template and flat spreadsheets (.ots, .fods).
 *
 *   node scripts/secret-scan.mjs          staged files (as staged, from the index)
 *   node scripts/secret-scan.mjs --all    every tracked file (as in the working tree)
 *
 * Exits 1 and names each file and the reason. No dependencies.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'

/** The development key: trusted only by unpackaged builds, committed on purpose. */
const DEVELOPMENT_KEY = 'tools/licence-generator/dev/development-signing-key.json'
/** Its folder: the one place a private key may be written out (tools/licence-generator/dev/README.md). */
const DEVELOPMENT_FOLDER = 'tools/licence-generator/dev/'
/** The vault format's marker (tools/licence-generator/vault.ts) and the private key field (commands.ts). */
const SIGNING_KEY_FORMAT = 'aeterna-licence-signing-key'
/** The warning printed on the recovery sheet (src/main/security/recovery-sheet.ts) and the vault sheet. */
// Joined at run time so this file doesn't hold the phrase and refuse itself.
const SHEET_WARNING = ['Keep this sheet', 'sealed and locked away'].join(' ')
/** The templates that draw those sheets: they hold the warning but never a key. */
const SHEET_TEMPLATES = new Set(['src/main/security/recovery-sheet.ts', 'src/main/references/vault-sheet.ts'])
/**
 * The master workbook (.xlsx, .xlsm), Excel's binary and template workbooks (.xlt the older template),
 * and the other forms a client list is saved in (LibreOffice's template and flat spreadsheet beside .ods);
 * Numbers is checked by name (a file or a folder).
 */
const WORKBOOK = new Set(['.xlsx', '.xlsm', '.xls', '.xlsb', '.xltx', '.xltm', '.xlt', '.ods', '.ots', '.fods'])
/** Exports of client data as delimited text. */
const EXPORT = new Set(['.csv', '.tsv'])
/** SQLite's databases (the app's is aeterna.db) under each name they are given, and the journals beside each. */
const DATABASE = new Set(
  ['.db', '.db3', '.sqlite', '.sqlite3'].flatMap((db) => ['', '-wal', '-shm', '-journal'].map((journal) => `${db}${journal}`))
)
/**
 * Key and certificate files: PEM, a bare private key, PKCS #12 (the Windows code-signing certificate), and
 * other key stores: a KeePass vault, a PuTTY private key, a Java key store.
 */
const KEY_FILE = new Set(['.pem', '.key', '.p12', '.pfx', '.kdbx', '.ppk', '.jks', '.keystore'])
/** A PEM private key of any kind: PKCS #8, RSA, EC, OpenSSH, encrypted, or PGP's block. */
const PEM_PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/
/**
 * The DER header that starts every Ed25519 private key in PKCS #8 (RFC 8410), as base64 and
 * base64url write it. Built from its bytes so this file doesn't hold it and refuse itself.
 */
const ED25519_PRIVATE_KEY = Buffer.from('302e020100300506032b6570', 'hex').toString('base64')
/** A backup's name ends so (src/main/backup/store.ts, BACKUP_EXTENSION), and the file it is written to before the rename. */
const BACKUP_ENDINGS = ['.aeterna', '.aeterna.partial']
/**
 * The line under the heading of the import report a partner saves (src/main/import/core/report.ts):
 * the report names the workbook and quotes its rows. Joined at run time, as SHEET_WARNING is.
 */
const IMPORT_REPORT_LINE = ['**Nothing has been written.**', 'This is a dry run.'].join(' ')
/** The generators that print that line: they hold it but no client's data. */
const IMPORT_REPORT_GENERATORS = new Set([
  'src/main/import/core/report.ts',
  'recovered-from-claude-chat/early-bundles/crm-import/src/main/import/core/report.ts'
])
/** GitHub's tokens: personal, OAuth, user-to-server, server-to-server and refresh, then fine-grained. */
const GITHUB_TOKEN = /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22})/

/** Runs git with `args` and gives back what it printed. @param {...string} args */
const git = (...args) => execFileSync('git', args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 })
/** The paths in git's NUL-separated output. @param {Buffer} out */
const list = (out) => out.toString('utf8').split('\0').filter(Boolean)

/**
 * Why `path` with `content` must not be committed, or null.
 * @param {string} path
 * @param {Buffer} content
 * @returns {string | null}
 */
function reasonToRefuse(path, content) {
  const p = path.replace(/\\/g, '/')
  const name = basename(p).toLowerCase()
  const ext = extname(p).toLowerCase()
  if (name === 'database-key.json') return 'the database key file'
  if (p.split('/').includes('.aeterna-licensing')) return 'a file from the licence signing key folder'
  if (WORKBOOK.has(ext) || p.split('/').some((part) => part.toLowerCase().endsWith('.numbers'))) {
    return 'a spreadsheet (the master workbook is never committed)'
  }
  if (EXPORT.has(ext)) return 'a CSV file (an export of client data is never committed)'
  if (ext === '.pdf') return 'a PDF (the recovery and vault sheets are saved as PDFs)'
  if (DATABASE.has(ext)) return 'a database file (the practice’s data is never committed)'
  if (BACKUP_ENDINGS.some((ending) => name.endsWith(ending))) return 'an AETERNA CRM backup (the practice’s data is never committed)'
  if (name === '.env' || name.startsWith('.env.')) return 'an environment file (.env files hold keys and passwords)'
  if (KEY_FILE.has(ext)) return 'a key or certificate file'
  if (p === DEVELOPMENT_KEY) return null
  if (ext === '.json') {
    let json
    try {
      json = JSON.parse(content.toString('utf8'))
    } catch {
      json = null
    }
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      if (json.format === SIGNING_KEY_FORMAT) return 'a sealed licence signing key'
      if ('privateKeyPkcs8' in json) return 'a private signing key'
    }
  }
  if (!SHEET_TEMPLATES.has(p) && content.includes(SHEET_WARNING)) return 'a printed recovery or vault sheet'
  if (!IMPORT_REPORT_GENERATORS.has(p) && content.includes(IMPORT_REPORT_LINE)) return 'a saved import report (it quotes rows from the practice’s workbook)'
  // Byte for byte, so a binary file is read as it is and never fails to decode.
  const text = content.toString('latin1')
  if (PEM_PRIVATE_KEY.test(text)) return 'a private key (a PEM private key block)'
  if (!p.startsWith(DEVELOPMENT_FOLDER) && text.includes(ED25519_PRIVATE_KEY)) return 'an Ed25519 private key (only the development key’s folder may hold one)'
  if (GITHUB_TOKEN.test(text)) return 'a GitHub token'
  return null
}

function main() {
  const all = process.argv.includes('--all')
  const paths = all ? list(git('ls-files', '-z')) : list(git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'))
  const refused = []
  for (const path of paths) {
    let content
    try {
      content = all ? readFileSync(path) : git('cat-file', 'blob', `:${path}`)
    } catch {
      continue // a tracked file deleted in the working tree
    }
    const reason = reasonToRefuse(path, content)
    if (reason) refused.push(`  ${path}: ${reason}`)
  }
  if (refused.length) {
    console.error(`Secret scan: ${refused.length} file(s) must not be committed (CLAUDE.md, "Secrets and client data"):`)
    console.error(refused.join('\n'))
    console.error(all ? 'Remove them from git (git rm --cached <file>).' : 'Unstage them (git restore --staged <file>).')
    process.exit(1)
  }
  console.log(`Secret scan: ${paths.length} ${all ? 'tracked' : 'staged'} file(s), nothing refused.`)
}

main()
