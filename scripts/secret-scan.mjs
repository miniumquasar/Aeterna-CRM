#!/usr/bin/env node
/**
 * Refuses files that must never be committed (CLAUDE.md "Secrets and client
 * data"): the database key file, the vendor's licence signing key and its
 * folder, the master workbook, and a printed recovery or vault sheet (saved by
 * the app as a PDF, whose text is compressed glyph codes, so any PDF is refused).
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
/** The vault format's marker (tools/licence-generator/vault.ts) and the private key field (commands.ts). */
const SIGNING_KEY_FORMAT = 'aeterna-licence-signing-key'
/** The warning printed on the recovery sheet (src/main/security/recovery-sheet.ts) and the vault sheet. */
// Joined at run time so this file doesn't hold the phrase and refuse itself.
const SHEET_WARNING = ['Keep this sheet', 'sealed and locked away'].join(' ')
/** The templates that draw those sheets: they hold the warning but never a key. */
const SHEET_TEMPLATES = new Set(['src/main/security/recovery-sheet.ts', 'src/main/references/vault-sheet.ts'])
const WORKBOOK = new Set(['.xlsx', '.xlsm'])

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
  if (basename(p) === 'database-key.json') return 'the database key file'
  if (p.split('/').includes('.aeterna-licensing')) return 'a file from the licence signing key folder'
  if (WORKBOOK.has(extname(p).toLowerCase())) return 'a spreadsheet (the master workbook is never committed)'
  if (extname(p).toLowerCase() === '.pdf') return 'a PDF (the recovery and vault sheets are saved as PDFs)'
  if (p === DEVELOPMENT_KEY) return null
  if (extname(p).toLowerCase() === '.json') {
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
