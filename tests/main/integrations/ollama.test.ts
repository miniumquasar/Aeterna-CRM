/**
 * The assistant on this computer (assistant/ollama.ts, tool-call.ts): whether
 * Ollama is installed, running and has the model — and what to do when not —
 * downloading a model with progress and cancelling it, answers and their
 * errors in plain words, and reading a tool call out of a small model's
 * reply. A stand-in Ollama on another port plays the real one.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL, MODEL_NAME, type AiPullProgress } from '@shared/contracts/integrations'
import { generate, hasModel, listModels, LocalAiError, nextSteps, NOT_VERIFIED_STEP, OLLAMA_MISSING, ollamaAddress, ollamaPlaces, ollamaStatus, pullModel, setOllamaAddress, setOllamaVerifier } from '@main/integrations/assistant/ollama'
import { chosenModel, saveModel } from '@main/integrations/assistant/settings'
import { findToolCall, withoutToolCall } from '@main/integrations/assistant/tool-call'
import { createTestDb } from '../../helpers/db'
import { manager, NOW, staff } from './helpers'

const original = ollamaAddress()
let server: Server | null = null

/** A stand-in Ollama: `routes` answers each path. */
export async function standIn(routes: Record<string, (req: IncomingMessage, res: ServerResponse, body: string) => void>): Promise<number> {
  if (server) {
    server.closeAllConnections()
    await new Promise<void>((r) => server!.close(() => r()))
  }
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const route = routes[req.url ?? '']
      if (route) route(req, res, body)
      else {
        res.statusCode = 404
        res.end('{}')
      }
    })
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()))
  const port = (server!.address() as AddressInfo).port
  setOllamaAddress('127.0.0.1', port)
  return port
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  const port = (s.address() as AddressInfo).port
  await new Promise<void>((r) => s.close(() => r()))
  return port
}

afterEach(async () => {
  setOllamaVerifier(null)
  setOllamaAddress(original.host, original.port)
  if (server) {
    server.closeAllConnections()
    await new Promise<void>((r) => server!.close(() => r()))
  }
  server = null
})

describe('whether the assistant can run here', () => {
  it('is ready when Ollama answers and has the chosen model ("llama3.1" meaning "llama3.1:latest")', async () => {
    await standIn({
      '/api/version': (_q, res) => res.end(JSON.stringify({ version: '0.5.7' })),
      '/api/tags': (_q, res) => res.end(JSON.stringify({ models: [{ name: 'mistral:7b' }, { name: 'llama3.1:8b' }, { name: 'phi3:latest' }] }))
    })
    const s = await ollamaStatus('llama3.1:8b')
    expect(s).toMatchObject({ state: 'ready', version: '0.5.7', models: ['llama3.1:8b', 'mistral:7b', 'phi3:latest'], steps: [], installedAt: null, pulling: null, canDownload: true })
    expect((await ollamaStatus('phi3')).state).toBe('ready')
    expect((await ollamaStatus('PHI3:LATEST')).state).toBe('ready')
  })

  it('says the model is missing, and how to get it, for whoever is asking', async () => {
    await standIn({
      '/api/version': (_q, res) => res.end(JSON.stringify({ version: '0.5.7' })),
      '/api/tags': (_q, res) => res.end(JSON.stringify({ models: [{ name: 'mistral:7b' }] }))
    })
    const m = await ollamaStatus('llama3.1:8b', { platform: 'win32' })
    expect(m.state).toBe('no_model')
    expect(m.steps[0]).toBe('Download the model “llama3.1:8b”: choose Download the model here, or run “ollama pull llama3.1:8b” in a terminal.')
    const s = await ollamaStatus('llama3.1:8b', { platform: 'win32', canDownload: false })
    expect(s.steps[0]).toBe('Ask a partner or manager to download the model “llama3.1:8b” here, or run “ollama pull llama3.1:8b” in a terminal.')
    expect(s.canDownload).toBe(false)
  })

  it('tells "installed but not running" from "not installed", by where Ollama usually lives', async () => {
    setOllamaAddress('127.0.0.1', await closedPort())
    const env = { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local', ProgramFiles: 'C:\\Program Files', PATH: '' }
    const found = await ollamaStatus('llama3.1:8b', { platform: 'win32', env, home: 'C:\\Users\\sam', exists: (p) => p === win32.join('C:\\Users\\sam\\AppData\\Local', 'Programs', 'Ollama', 'ollama.exe') })
    expect(found).toMatchObject({ state: 'not_running', installedAt: win32.join('C:\\Users\\sam\\AppData\\Local', 'Programs', 'Ollama', 'ollama.exe'), version: null, models: [] })
    expect(found.steps).toEqual(['Start Ollama from the Start menu. It runs in the background, with an icon by the clock.', 'Then choose Check again.'])
    const missing = await ollamaStatus('llama3.1:8b', { platform: 'darwin', env: { PATH: '/usr/bin' }, home: '/Users/sam', exists: () => false })
    expect(missing.state).toBe('not_installed')
    expect(missing.steps).toHaveLength(3)
    expect(missing.steps[0]).toContain('ollama.com/download')
    // A check that can't even look at the disk still answers.
    const unreadable = await ollamaStatus('llama3.1:8b', {
      platform: 'linux',
      env: {},
      home: '/home/sam',
      exists: () => {
        throw new Error('EACCES')
      }
    })
    expect(unreadable.state).toBe('not_installed')
  })

  it('knows where Ollama is installed on each kind of computer, and looks along the PATH', () => {
    expect(ollamaPlaces('darwin', { PATH: '/opt/bin:/usr/bin' }, '/Users/sam')).toEqual(['/Applications/Ollama.app', '/Users/sam/Applications/Ollama.app', '/usr/local/bin/ollama', '/opt/homebrew/bin/ollama', '/opt/bin/ollama', '/usr/bin/ollama'])
    expect(ollamaPlaces('linux', {}, '/home/sam')).toEqual(['/usr/local/bin/ollama', '/usr/bin/ollama', '/snap/bin/ollama', '/home/sam/.local/bin/ollama'])
    expect(ollamaPlaces('win32', { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local', PATH: 'C:\\a;C:\\b' }, 'C:\\Users\\sam')).toEqual(['C:\\Users\\sam\\AppData\\Local\\Programs\\Ollama\\ollama.exe', 'C:\\a\\ollama.exe', 'C:\\b\\ollama.exe'])
    expect(nextSteps('ready', 'linux', 'x')).toEqual([])
    expect(nextSteps('not_running', 'linux', 'x')[0]).toContain('ollama serve')
  })

  it('matches models by name and tag, and reads model names as Ollama writes them', () => {
    expect(hasModel(['llama3.1:8b'], 'llama3.1:8b')).toBe(true)
    expect(hasModel(['llama3.1:latest'], 'llama3.1')).toBe(true)
    expect(hasModel(['llama3.1:8b'], 'llama3.1')).toBe(false)
    expect(hasModel(['llama3.1:8b'], 'llama3.1:70b')).toBe(false)
    for (const ok of ['llama3.1:8b', 'qwen2.5:7b-instruct', 'library/mistral', 'phi3']) expect([ok, MODEL_NAME.test(ok)]).toEqual([ok, true])
    for (const bad of ['', ' llama', 'llama 3', 'a;rm -rf', ':::', 'a'.repeat(81)]) expect([bad, MODEL_NAME.test(bad)]).toEqual([bad, false])
  })

  it('uses the model chosen in Settings, or the default; managers choose, and the choice is recorded', () => {
    const { db } = createTestDb()
    expect(chosenModel(db)).toBe(DEFAULT_MODEL)
    expect(saveModel(db, manager, { model: ' mistral:7b ' }, NOW)).toBe('mistral:7b')
    expect(chosenModel(db)).toBe('mistral:7b')
    expect(() => saveModel(db, manager, { model: 'not a model!' }, NOW)).toThrow(/isn’t a model name/)
    expect(() => saveModel(db, staff, { model: 'phi3' }, NOW)).toThrow(/manager or a partner/)
    expect((db.prepare("SELECT summary FROM audit_log WHERE action = 'assistant.settings'").get() as { summary: string }).summary).toBe('Chose the assistant’s model: mistral:7b')
  })
})

describe('downloading a model', () => {
  it('reports progress as Ollama sends it, and finishes once', async () => {
    await standIn({
      '/api/pull': (_q, res, body) => {
        expect(JSON.parse(body)).toMatchObject({ model: 'llama3.1:8b', stream: true })
        res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`)
        res.write(`${JSON.stringify({ status: 'pulling abc', total: 1000, completed: 250 })}\n{"status":"pulling abc",`)
        res.write(`"total":1000,"completed":1000}\n`)
        res.end(`${JSON.stringify({ status: 'success' })}\n`)
      }
    })
    const seen: AiPullProgress[] = []
    const job = pullModel('llama3.1:8b', (p) => seen.push(p))
    const final = await job.done
    expect(final).toEqual({ model: 'llama3.1:8b', status: 'Downloaded', completed: 1000, total: 1000, done: true, error: null })
    expect(seen.map((p) => [p.status, p.completed])).toEqual([
      ['pulling manifest', null],
      ['pulling abc', 250],
      ['pulling abc', 1000],
      ['Downloaded', 1000]
    ])
    expect(seen.filter((p) => p.done)).toHaveLength(1)
  })

  it('says plainly when the model doesn’t exist, when Ollama isn’t there, and when it was cancelled', async () => {
    await standIn({ '/api/pull': (_q, res) => res.end(`${JSON.stringify({ error: 'pull model manifest: file does not exist' })}\n`) })
    const nope = await pullModel('no-such-model', () => undefined).done
    expect(nope).toMatchObject({ done: true, status: 'Failed', error: 'There is no model called “no-such-model”. Check the name in Settings → Assistant.' })

    setOllamaAddress('127.0.0.1', await closedPort())
    expect((await pullModel('llama3.1:8b', () => undefined).done).error).toBe(OLLAMA_MISSING)

    await standIn({
      '/api/pull': (_q, res) => {
        res.write(`${JSON.stringify({ status: 'pulling abc', total: 1000, completed: 10 })}\n`) // and never finishes
      }
    })
    const seen: AiPullProgress[] = []
    const job = pullModel('llama3.1:8b', (p) => seen.push(p))
    await new Promise((r) => setTimeout(r, 100))
    job.cancel()
    expect(await job.done).toMatchObject({ done: true, status: 'Cancelled', error: null })
    expect(seen.filter((p) => p.done)).toHaveLength(1)
  })
})

describe('answers', () => {
  it('returns the answer, and each failure in words a person can act on', async () => {
    await standIn({
      '/api/generate': (_q, res, body) => {
        const { model } = JSON.parse(body) as { model: string }
        if (model === 'missing') res.end(JSON.stringify({ error: 'model "missing" not found, try pulling it first' }))
        else if (model === 'garbled') res.end('not json')
        else if (model === 'slow') setTimeout(() => res.end('{}'), 500)
        else res.end(JSON.stringify({ response: '  Three VAT returns are due.  ' }))
      },
      '/api/tags': (_q, res) => res.end(JSON.stringify({ models: [{ name: 'b' }, { name: 'a' }] }))
    })
    expect(await generate('llama3.1:8b', 'hi')).toBe('Three VAT returns are due.')
    await expect(generate('missing', 'hi')).rejects.toThrow('The model “missing” isn’t downloaded. Download it from the Assistant screen, or run “ollama pull missing”.')
    await expect(generate('garbled', 'hi')).rejects.toBeInstanceOf(LocalAiError)
    await expect(generate('slow', 'hi', 100)).rejects.toThrow(/took too long/)
    expect(await listModels()).toEqual({ ok: true, models: ['a', 'b'] })
    setOllamaAddress('127.0.0.1', await closedPort())
    await expect(generate('llama3.1:8b', 'hi')).rejects.toThrow(OLLAMA_MISSING)
    expect(await listModels()).toEqual({ ok: false, error: OLLAMA_MISSING })
  })
})

describe('only a verified Ollama is asked anything (GAP-TRD-19)', () => {
  /** A stand-in that records every path it is asked for. */
  async function recording(): Promise<string[]> {
    const asked: string[] = []
    const answer = (path: string, body: unknown) => (req: IncomingMessage, res: ServerResponse): void => {
      asked.push(path)
      res.end(JSON.stringify(body))
    }
    await standIn({
      '/api/version': answer('/api/version', { version: '0.5.7' }),
      '/api/tags': answer('/api/tags', { models: [{ name: 'llama3.1:8b' }] }),
      '/api/generate': answer('/api/generate', { response: 'the context was read' }),
      '/api/pull': answer('/api/pull', { status: 'success' })
    })
    return asked
  }
  const stranger = async (): Promise<{ ok: false; reason: string }> => ({ ok: false, reason: 'Another program is answering on the assistant’s address (/tmp/listener), not Ollama.' })

  it('reports not_verified, with the reason in its first step, and asks for no models', async () => {
    const asked = await recording()
    setOllamaVerifier(stranger)
    const s = await ollamaStatus('llama3.1:8b', { platform: 'darwin' })
    expect(s).toMatchObject({ state: 'not_verified', models: [], version: null, installedAt: null })
    expect(s.steps[0]).toContain(NOT_VERIFIED_STEP)
    expect(s.steps[0]).toContain('/tmp/listener')
    expect(s.steps.at(-1)).toBe('Then choose Check again.')
    expect(asked).toEqual(['/api/version'])
    expect(nextSteps('not_verified', 'win32', 'x')[0]).toBe(NOT_VERIFIED_STEP)
  })

  it('refuses an answer, the model list and a download, sending the program nothing', async () => {
    const asked = await recording()
    setOllamaVerifier(stranger)
    const err = await generate('llama3.1:8b', 'the practice’s context').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LocalAiError)
    expect((err as Error).message).toContain('Nothing was sent')
    const list = await listModels()
    expect(list).toMatchObject({ ok: false, error: expect.stringContaining('Nothing was sent') })
    const seen: AiPullProgress[] = []
    const pulled = await pullModel('llama3.1:8b', (p) => seen.push(p)).done
    expect(pulled).toMatchObject({ done: true, status: 'Failed', error: expect.stringContaining('Nothing was sent') })
    expect(seen).toHaveLength(1)
    // Only the version is asked, to word the refusal; no context, models or download.
    expect(asked.every((p) => p === '/api/version')).toBe(true)
  })

  it('says Ollama isn’t running, not unverified, when nothing answers on the address', async () => {
    setOllamaAddress('127.0.0.1', await closedPort())
    setOllamaVerifier(async () => ({ ok: false, reason: 'No program could be found listening on the assistant’s address.' }))
    const err = await generate('llama3.1:8b', 'the practice’s context').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LocalAiError)
    expect((err as Error).message).toBe(OLLAMA_MISSING)
    expect(await listModels()).toEqual({ ok: false, error: OLLAMA_MISSING })
    expect(await pullModel('llama3.1:8b', () => undefined).done).toMatchObject({ status: 'Failed', error: OLLAMA_MISSING })
  })

  it('lists no models, and starts no check of the program, when nothing answers on the address (P4.25c)', async () => {
    // On Windows the check starts PowerShell, and Settings → Assistant waits for this list.
    setOllamaAddress('127.0.0.1', await closedPort())
    let checks = 0
    setOllamaVerifier(async () => {
      checks += 1
      return { ok: false, reason: 'No program could be found listening on the assistant’s address.' }
    })
    expect(await listModels()).toEqual({ ok: false, error: OLLAMA_MISSING })
    expect(checks).toBe(0)
    // Something answering is still checked before its models are asked for.
    const asked = await recording()
    setOllamaVerifier(async () => {
      checks += 1
      return { ok: true, pid: 7, path: '/usr/local/bin/ollama' }
    })
    expect(await listModels()).toEqual({ ok: true, models: ['llama3.1:8b'] })
    expect(checks).toBe(1)
    expect(asked).toEqual(['/api/version', '/api/tags'])
  })

  it('a download cancelled before the version answers, or before the check finishes, asks for no download', async () => {
    // Cancelled at once: the version is already asked (P4.25d), which carries no practice data; no check starts.
    let asked = await recording()
    let checks = 0
    setOllamaVerifier(async () => {
      checks += 1
      return { ok: true, pid: 1, path: '/usr/local/bin/ollama' }
    })
    const pull = pullModel('llama3.1:8b', () => undefined)
    pull.cancel()
    expect(await pull.done).toMatchObject({ status: 'Cancelled', error: null })
    expect(asked).toEqual(['/api/version'])
    expect(checks).toBe(0)
    // Cancelled while the program is being checked: the check passes, and still no download is asked for.
    asked = await recording()
    let checking!: () => void
    const started = new Promise<void>((r) => (checking = r))
    let pass!: () => void
    setOllamaVerifier(() => {
      checking()
      return new Promise((r) => (pass = () => r({ ok: true, pid: 1, path: '/usr/local/bin/ollama' })))
    })
    const during = pullModel('llama3.1:8b', () => undefined)
    await started
    during.cancel()
    pass()
    expect(await during.done).toMatchObject({ status: 'Cancelled', error: null })
    expect(asked).toEqual(['/api/version'])
  })

  it('refuses an answer and a download at once, starting no check of the program, when nothing answers on the address (P4.25d)', async () => {
    // On Windows the check starts PowerShell (0.7 to 3.7 s on GitHub's machine), to say what a refused connection says.
    setOllamaAddress('127.0.0.1', await closedPort())
    let checks = 0
    setOllamaVerifier(async () => {
      checks += 1
      return { ok: false, reason: 'No program could be found listening on the assistant’s address.' }
    })
    const err = await generate('llama3.1:8b', 'the practice’s context').catch((e: unknown) => e)
    expect([err instanceof LocalAiError, (err as Error).message]).toEqual([true, OLLAMA_MISSING])
    expect(await pullModel('llama3.1:8b', () => undefined).done).toMatchObject({ done: true, status: 'Failed', error: OLLAMA_MISSING })
    expect(checks).toBe(0)
    // Something answering is still checked before it is asked for an answer or a download.
    const asked = await recording()
    setOllamaVerifier(async () => {
      asked.push('check')
      return { ok: true, pid: 7, path: '/usr/local/bin/ollama' }
    })
    expect(await generate('llama3.1:8b', 'q')).toBe('the context was read')
    await pullModel('llama3.1:8b', () => undefined).done
    expect(asked).toEqual(['/api/version', 'check', '/api/generate', '/api/version', 'check', '/api/pull'])
  })

  it('keeps the verified process, passes it as known, and checks again after the address changes', async () => {
    const asked = await recording()
    const known: Array<{ pid: number; path: string } | undefined> = []
    setOllamaVerifier(async (_port, k) => {
      known.push(k)
      return { ok: true, pid: 4242, path: '/usr/local/bin/ollama' }
    })
    expect(await generate('llama3.1:8b', 'q')).toBe('the context was read')
    expect((await listModels()).ok).toBe(true)
    expect(known).toEqual([undefined, { pid: 4242, path: '/usr/local/bin/ollama' }])
    // An answer and the model list each ask the version first (P4.25c, P4.25d), which carries no practice data.
    expect(asked).toEqual(['/api/version', '/api/generate', '/api/version', '/api/tags'])
    await recording()
    await listModels()
    expect(known.at(-1)).toBeUndefined()
  })

  it('a verifier that throws is a refusal, not a crash', async () => {
    await recording()
    setOllamaVerifier(async () => {
      throw new Error('boom')
    })
    expect((await ollamaStatus('llama3.1:8b')).state).toBe('not_verified')
  })

  it('lets the stand-in through, unchecked, in an unpackaged build once the verifier is cleared', async () => {
    await recording()
    setOllamaVerifier(stranger)
    setOllamaVerifier(null)
    expect((await ollamaStatus('llama3.1:8b')).state).toBe('ready')
  })
})

describe('tool calls in a reply', () => {
  it('finds a tool call wrapped in prose or a code fence, with nested arguments', () => {
    expect(findToolCall('{"tool": "get_firm", "args": {"scope": "global"}}')).toMatchObject({ tool: 'get_firm', args: { scope: 'global' } })
    const fenced = 'Let me look.\n```json\n{"tool": "search_clients", "args": {"query": "Smith {Ltd}"}}\n```'
    const call = findToolCall(fenced)
    expect(call).toMatchObject({ tool: 'search_clients', args: { query: 'Smith {Ltd}' } })
    expect(withoutToolCall(fenced, call!)).toBe('Let me look.')
    expect(findToolCall('{"tool":"create_task","args":{"client":"CL0001","title":"Say \\"hi\\" }"}}')?.args).toEqual({ client: 'CL0001', title: 'Say "hi" }' })
  })

  it('takes arguments written beside "tool", and ignores what isn’t a tool call', () => {
    expect(findToolCall('{"tool": "get_client", "client": "CL0001"}')).toMatchObject({ tool: 'get_client', args: { client: 'CL0001' } })
    expect(findToolCall('No tools needed: the answer is {"a": 1}.')).toBeNull()
    expect(findToolCall('{"tool": 5}')).toBeNull()
    expect(findToolCall('{"tool": "x", "args": {')).toBeNull()
    expect(findToolCall('{"tool": oops} then {"tool": "get_money"}')).toMatchObject({ tool: 'get_money', args: {} })
  })
})
