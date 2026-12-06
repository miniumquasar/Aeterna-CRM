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
 *
 * The scan is run as a command, so nothing here imports it. Its text is imported instead, so that
 * a change to the script is related to this test (the gate and the hook run related tests).
 */
import { spawnSync } from 'node:child_process'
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

interface Case {
  readonly name: string
  readonly path: string
  readonly content: string
  readonly reason: string
}

/** Every kind P1.3 and P1.3a refuse, each with the reason the scan gives. */
const REFUSED: readonly Case[] = [
  { name: 'the database key file', path: 'database-key.json', content: '{"key":"made-up"}', reason: 'the database key file' },
  { name: 'the database key file in a folder', path: 'data/practice/database-key.json', content: 'not even JSON', reason: 'the database key file' },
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
  { name: 'a sheet template under another path', path: 'src/main/security/copy-of-recovery-sheet.ts', content: `export const html = '${SHEET_WARNING}'\n`, reason: 'a printed recovery or vault sheet' }
]

/** What must pass: the one deliberate exception, the two templates, and ordinary files. */
const ALLOWED: readonly Omit<Case, 'reason'>[] = [
  { name: 'the development key at its own path', path: DEVELOPMENT_KEY, content: PLAIN_KEY },
  { name: 'the recovery sheet template', path: SHEET_TEMPLATES[0], content: `export const html = '${SHEET_WARNING}'\n` },
  { name: 'the vault sheet template', path: SHEET_TEMPLATES[1], content: `export const html = '${SHEET_WARNING}'\n` },
  { name: 'an ordinary JSON file', path: 'package.json', content: '{"name":"made-up","format":"something-else"}' },
  { name: 'a JSON file that does not parse', path: 'broken.json', content: '{ not JSON' },
  { name: 'a source file that names the key file', path: 'src/main/app/paths.ts', content: "export const KEY_FILE = 'database-key.json'\n" }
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
})
