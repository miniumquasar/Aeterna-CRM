/**
 * Which program is answering on the assistant's local address (GAP-TRD-19,
 * OD-17 (b)). Ollama's address is plain HTTP with no password, so any
 * program on this computer that listens on 127.0.0.1:11434 would be sent the
 * practice's (redacted) context. Before anything is sent, the main process
 * finds the process listening there, checks that its program is Ollama in a
 * place Ollama is installed, and that /api/version answers as Ollama does.
 *
 *   Windows  PowerShell Get-NetTCPConnection for the owning process, then
 *            Get-Process for its program's path
 *   Mac      lsof for the listening process, then ps for its program's path
 *   Linux    lsof, then the process's /proc/<pid>/exe link
 *
 * Every command runs with execFile and fixed arguments (never a shell
 * string), each within three seconds. Any failure is { ok: false, reason }:
 * nothing here throws.
 */
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

/** Each command, and the version request, has this long. */
export const VERIFY_TIMEOUT_MS = 3000

export type VerifyResult = { ok: true; pid: number; path: string } | { ok: false; reason: string }

/** What the check reads from the computer; tests put in their own. */
export interface VerifyProbe {
  platform: string
  env: NodeJS.ProcessEnv
  home: string
  /** Runs a program with fixed arguments and resolves with what it printed; rejects on a failure or after `timeoutMs`. */
  run: (file: string, args: readonly string[], timeoutMs: number) => Promise<string>
  /** GET http://127.0.0.1:<port>/api/version; resolves with the body, rejects on a failure or after `timeoutMs`. */
  fetchVersion: (port: number, timeoutMs: number) => Promise<string>
  /** The real path behind a link (Homebrew's ollama is one); the path itself when it can't be read. */
  realpath?: (path: string) => string
}

const runFile = (file: string, args: readonly string[], timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })

const getVersion = (port: number, timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path: '/api/version', method: 'GET', timeout: timeoutMs }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => {
        text += c
        if (text.length > 64 * 1024) res.destroy(new Error('too long'))
      })
      res.on('end', () => (res.statusCode === 200 ? resolve(text) : reject(new Error(`status ${res.statusCode ?? 0}`))))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })

const realpath = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** This computer, as it is. */
export const defaultProbe = (): VerifyProbe => ({ platform: process.platform, env: process.env, home: homedir(), run: runFile, fetchVersion: getVersion, realpath })

const validPort = (port: number): boolean => Number.isInteger(port) && port > 0 && port < 65536

/** Windows PowerShell by its full path, so a program called powershell.exe elsewhere on the PATH isn't run instead. */
function powershell(env: NodeJS.ProcessEnv): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir
  return root ? win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
}

const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'] as const

/** The one process listening on 127.0.0.1 at the port, or why it couldn't be found. */
export async function findListener(port: number, probe: VerifyProbe): Promise<{ ok: true; pid: number } | { ok: false; reason: string }> {
  if (!validPort(port)) return { ok: false, reason: 'The assistant’s address has no valid port.' }
  let out: string
  try {
    out =
      probe.platform === 'win32'
        ? await probe.run(powershell(probe.env), [...PS_ARGS, `Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ${port} -State Listen -ErrorAction Stop | ForEach-Object { $_.OwningProcess }`], VERIFY_TIMEOUT_MS)
        : await probe.run(probe.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof', ['-nP', `-iTCP@127.0.0.1:${port}`, '-sTCP:LISTEN', '-Fp'], VERIFY_TIMEOUT_MS)
  } catch {
    return { ok: false, reason: 'No program could be found listening on the assistant’s address.' }
  }
  const pids = [
    ...new Set(
      out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .flatMap((line) => {
          const m = probe.platform === 'win32' ? /^(\d+)$/.exec(line) : /^p(\d+)$/.exec(line)
          return m ? [Number(m[1])] : []
        })
        .filter((pid) => pid > 0)
    )
  ]
  if (pids.length === 0) return { ok: false, reason: 'No program could be found listening on the assistant’s address.' }
  if (pids.length > 1) return { ok: false, reason: 'More than one program is listening on the assistant’s address.' }
  return { ok: true, pid: pids[0] }
}

/** The program file of a process, or null when it can't be read. */
async function programOf(pid: number, probe: VerifyProbe): Promise<string | null> {
  try {
    const out =
      probe.platform === 'win32'
        ? await probe.run(powershell(probe.env), [...PS_ARGS, `(Get-Process -Id ${pid} -ErrorAction Stop).Path`], VERIFY_TIMEOUT_MS)
        : probe.platform === 'darwin'
          ? await probe.run('/bin/ps', ['-p', String(pid), '-o', 'comm='], VERIFY_TIMEOUT_MS)
          : await probe.run('readlink', ['-f', `/proc/${pid}/exe`], VERIFY_TIMEOUT_MS)
    const path = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
    return path ?? null
  } catch {
    return null
  }
}

/** Where Ollama is usually installed on each kind of computer, and anywhere on the PATH. */
export function ollamaPlaces(platform: string, env: NodeJS.ProcessEnv, home: string): string[] {
  // The rules of the computer asked about, not of the one running this: a
  // Windows place keeps its backslashes and a Mac one its slashes on any host.
  const p = platform === 'win32' ? win32 : posix
  const exe = platform === 'win32' ? 'ollama.exe' : 'ollama'
  const known =
    platform === 'win32'
      ? [env.LOCALAPPDATA ? p.join(env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : null, env.ProgramFiles ? p.join(env.ProgramFiles, 'Ollama', 'ollama.exe') : null]
      : platform === 'darwin'
        ? ['/Applications/Ollama.app', p.join(home, 'Applications', 'Ollama.app'), '/usr/local/bin/ollama', '/opt/homebrew/bin/ollama']
        : ['/usr/local/bin/ollama', '/usr/bin/ollama', '/snap/bin/ollama', p.join(home, '.local', 'bin', 'ollama')]
  const onPath = (env.PATH ?? env.Path ?? '')
    .split(p.delimiter)
    .filter(Boolean)
    .map((dir) => p.join(dir, exe))
  return [...new Set([...known.filter((place): place is string => !!place), ...onPath])]
}

/** Whether a program file is Ollama in one of the places Ollama is installed (on a Mac, anywhere inside Ollama.app). */
export function isOllamaProgram(path: string, probe: VerifyProbe): boolean {
  const win = probe.platform === 'win32'
  const p = win ? win32 : posix
  const norm = (x: string): string => {
    const n = p.normalize(x)
    return win ? n.toLowerCase() : n
  }
  const resolve = probe.realpath ?? ((x: string) => x)
  const safe = (x: string): string => {
    try {
      return resolve(x)
    } catch {
      return x
    }
  }
  const candidates = new Set([norm(path), norm(safe(path))])
  for (const place of ollamaPlaces(probe.platform, probe.env, probe.home)) {
    for (const known of new Set([norm(place), norm(safe(place))])) {
      if (candidates.has(known)) return true
      if (probe.platform === 'darwin' && known.endsWith('/Ollama.app') && [...candidates].some((c) => c.startsWith(`${known}/`))) return true
    }
  }
  return false
}

/** Whether a /api/version answer reads as Ollama's: JSON with a `version` string. */
function readsAsOllama(text: string): boolean {
  try {
    const v = (JSON.parse(text) as { version?: unknown }).version
    return typeof v === 'string' && v.trim().length > 0 && v.length <= 100
  } catch {
    return false
  }
}

/**
 * Whether the program answering on 127.0.0.1:<port> is Ollama. `known`: a
 * process already verified; while it is still the one listening it passes
 * without being checked again, and a new process is checked in full.
 */
export async function verifyOllama(port: number, probe: VerifyProbe = defaultProbe(), known?: { pid: number; path: string }): Promise<VerifyResult> {
  try {
    const listener = await findListener(port, probe)
    if (!listener.ok) return listener
    const { pid } = listener
    if (known && known.pid === pid) return { ok: true, pid, path: known.path }
    const path = await programOf(pid, probe)
    if (!path) return { ok: false, reason: 'The program listening on the assistant’s address couldn’t be identified.' }
    if (!isOllamaProgram(path, probe)) return { ok: false, reason: `Another program is answering on the assistant’s address (${path}), not Ollama.` }
    let text: string
    try {
      text = await probe.fetchVersion(port, VERIFY_TIMEOUT_MS)
    } catch {
      return { ok: false, reason: 'The program on the assistant’s address didn’t answer as Ollama does.' }
    }
    if (!readsAsOllama(text)) return { ok: false, reason: 'The program on the assistant’s address didn’t answer as Ollama does.' }
    return { ok: true, pid, path }
  } catch {
    return { ok: false, reason: 'The program on the assistant’s address couldn’t be checked.' }
  }
}
