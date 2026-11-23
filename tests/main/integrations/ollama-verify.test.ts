/**
 * The check of the program behind the assistant's local address
 * (assistant/verify.ts, GAP-TRD-19): the listening process is found with a
 * fixed command, its program must be Ollama in a known place, and
 * /api/version must answer as Ollama does. Every failure is { ok: false }.
 */
import { describe, expect, it } from 'vitest'
import { findListener, isOllamaProgram, verifyOllama, VERIFY_TIMEOUT_MS, type VerifyProbe } from '@main/integrations/assistant/verify'

type Call = { file: string; args: readonly string[]; timeoutMs: number }

/** A computer made up for the test: `answers` maps a command to what it prints (or an Error to fail with). */
function probe(platform: string, answers: (call: Call) => string | Error, version: string | Error = '{"version":"0.5.7"}'): VerifyProbe & { calls: Call[] } {
  const calls: Call[] = []
  return {
    platform,
    env: platform === 'win32' ? { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local', SystemRoot: 'C:\\Windows', Path: '' } : { PATH: '/usr/local/bin:/usr/bin' },
    home: platform === 'win32' ? 'C:\\Users\\sam' : '/Users/sam',
    calls,
    run: async (file, args, timeoutMs) => {
      const call = { file, args, timeoutMs }
      calls.push(call)
      const a = answers(call)
      if (a instanceof Error) throw a
      return a
    },
    fetchVersion: async () => {
      if (version instanceof Error) throw version
      return version
    },
    realpath: (p) => p
  }
}

const macOllama = (call: Call): string => (call.file === '/usr/sbin/lsof' ? 'p4242\n' : '/Applications/Ollama.app/Contents/Resources/ollama\n')
const winOllama = (call: Call): string => (call.args.at(-1)!.startsWith('Get-NetTCPConnection') ? '5150\r\n' : 'C:\\Users\\sam\\AppData\\Local\\Programs\\Ollama\\ollama.exe\r\n')

describe('verifyOllama', () => {
  it('passes Ollama on a Mac, inside Ollama.app', async () => {
    const p = probe('darwin', macOllama)
    expect(await verifyOllama(11434, p)).toEqual({ ok: true, pid: 4242, path: '/Applications/Ollama.app/Contents/Resources/ollama' })
    expect(p.calls[0]).toEqual({ file: '/usr/sbin/lsof', args: ['-nP', '-iTCP@127.0.0.1:11434', '-sTCP:LISTEN', '-Fp'], timeoutMs: VERIFY_TIMEOUT_MS })
    expect(p.calls[1]).toEqual({ file: '/bin/ps', args: ['-p', '4242', '-o', 'comm='], timeoutMs: VERIFY_TIMEOUT_MS })
  })

  it('passes Ollama on Windows, in its usual place, by PowerShell from System32', async () => {
    const p = probe('win32', winOllama)
    expect(await verifyOllama(11434, p)).toEqual({ ok: true, pid: 5150, path: 'C:\\Users\\sam\\AppData\\Local\\Programs\\Ollama\\ollama.exe' })
    expect(p.calls[0].file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(p.calls[0].args.at(-1)).toBe('Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 11434 -State Listen -ErrorAction Stop | ForEach-Object { $_.OwningProcess }')
    expect(p.calls[1].args.at(-1)).toBe('(Get-Process -Id 5150 -ErrorAction Stop).Path')
    expect(p.calls.every((c) => c.timeoutMs === VERIFY_TIMEOUT_MS)).toBe(true)
  })

  it('passes a Homebrew link by the program it points to', async () => {
    const p = { ...probe('darwin', (c) => (c.file === '/usr/sbin/lsof' ? 'p7\n' : '/opt/homebrew/Cellar/ollama/0.5.7/bin/ollama\n')), realpath: (x: string) => (x === '/opt/homebrew/bin/ollama' ? '/opt/homebrew/Cellar/ollama/0.5.7/bin/ollama' : x) }
    expect(await verifyOllama(11434, p)).toMatchObject({ ok: true, pid: 7 })
  })

  it('refuses a stranger’s program on the address, naming it', async () => {
    const p = probe('darwin', (c) => (c.file === '/usr/sbin/lsof' ? 'p99\n' : '/Users/sam/Downloads/listener\n'))
    const r = await verifyOllama(11434, p)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('/Users/sam/Downloads/listener') })
  })

  it('refuses a program called ollama outside the known places', async () => {
    const p = probe('win32', (c) => (c.args.at(-1)!.startsWith('Get-NetTCPConnection') ? '12\r\n' : 'C:\\Users\\sam\\Downloads\\ollama.exe\r\n'))
    expect((await verifyOllama(11434, p)).ok).toBe(false)
  })

  it('refuses when nothing listens', async () => {
    expect(await verifyOllama(11434, probe('darwin', () => ''))).toMatchObject({ ok: false, reason: expect.stringContaining('No program') })
    // lsof exits 1 when it finds nothing
    expect((await verifyOllama(11434, probe('darwin', () => new Error('exit 1')))).ok).toBe(false)
  })

  it('refuses when a command fails or runs out of time, without throwing', async () => {
    const timedOut = Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' })
    expect((await verifyOllama(11434, probe('win32', () => timedOut))).ok).toBe(false)
    expect((await verifyOllama(11434, probe('darwin', (c) => (c.file === '/usr/sbin/lsof' ? 'p5\n' : timedOut))))).toMatchObject({ ok: false, reason: expect.stringContaining('couldn’t be identified') })
    const throwing: VerifyProbe = { ...probe('darwin', macOllama), run: () => { throw new Error('spawn failed') } }
    await expect(verifyOllama(11434, throwing)).resolves.toMatchObject({ ok: false })
  })

  it('refuses a wrong /api/version answer', async () => {
    for (const answer of ['<html>hello</html>', '{"name":"x"}', '{"version":12}', '{"version":""}']) {
      expect((await verifyOllama(11434, probe('darwin', macOllama, answer))).ok).toBe(false)
    }
    expect((await verifyOllama(11434, probe('darwin', macOllama, new Error('timeout'))))).toMatchObject({ ok: false, reason: expect.stringContaining('didn’t answer as Ollama') })
  })

  it('refuses two processes on the address, and a port that is not a port, running nothing', async () => {
    expect((await verifyOllama(11434, probe('darwin', (c) => (c.file === '/usr/sbin/lsof' ? 'p1\np2\n' : '/usr/local/bin/ollama'))))).toMatchObject({ ok: false, reason: expect.stringContaining('More than one') })
    const p = probe('darwin', macOllama)
    expect((await findListener(0, p)).ok).toBe(false)
    expect((await findListener(1.5, p)).ok).toBe(false)
    expect(p.calls).toEqual([])
  })

  it('passes a process already verified without looking it up again, and checks a new one in full', async () => {
    const p = probe('darwin', macOllama)
    expect(await verifyOllama(11434, p, { pid: 4242, path: '/Applications/Ollama.app/Contents/Resources/ollama' })).toMatchObject({ ok: true, pid: 4242 })
    expect(p.calls).toHaveLength(1)
    const q = probe('darwin', (c) => (c.file === '/usr/sbin/lsof' ? 'p77\n' : '/tmp/imposter\n'))
    expect((await verifyOllama(11434, q, { pid: 4242, path: '/Applications/Ollama.app/Contents/Resources/ollama' })).ok).toBe(false)
  })
})

describe('isOllamaProgram', () => {
  it('compares Windows paths without regard to case', () => {
    expect(isOllamaProgram('c:\\users\\SAM\\appdata\\local\\programs\\ollama\\OLLAMA.EXE', probe('win32', () => ''))).toBe(true)
  })
  it('keeps a Mac path to inside Ollama.app, not a folder that only starts with its name', () => {
    expect(isOllamaProgram('/Applications/Ollama.app/Contents/Resources/ollama', probe('darwin', () => ''))).toBe(true)
    expect(isOllamaProgram('/Applications/Ollama.appx/ollama', probe('darwin', () => ''))).toBe(false)
  })
  it('passes Linux Ollama in a known place', () => {
    expect(isOllamaProgram('/usr/local/bin/ollama', probe('linux', () => ''))).toBe(true)
    expect(isOllamaProgram('/home/sam/ollama', probe('linux', () => ''))).toBe(false)
  })
})
