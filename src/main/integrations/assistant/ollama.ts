/**
 * The assistant runs on this PC through Ollama (http://127.0.0.1:11434).
 * Nothing is sent anywhere else: the model, the questions and the answers
 * stay here.
 *
 *   ollamaStatus   whether Ollama is running, which models are downloaded,
 *                  and — when it isn't running — whether it is installed at
 *                  all, with what to do next in plain steps for this computer
 *   pullModel      a model downloaded from inside the app, with progress
 *   generate       one answer from the model
 *
 * Always 127.0.0.1, never "localhost": on Windows "localhost" can mean the
 * IPv6 address, where Ollama doesn't listen, and the app would wrongly say
 * it isn't running.
 *
 * The address has no password, so before anything but its version (which
 * carries no practice data) is asked of it, the program listening there is
 * verified as Ollama (verify.ts, GAP-TRD-19): otherwise the status is
 * "not_verified" and nothing is sent. When nothing answers the version, the
 * check isn't started: Ollama isn't running (P4.25c, P4.25d).
 */
import { existsSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import type { AiPullProgress, AiState, AiStatus } from '@shared/contracts/integrations'
import { runtimeInfo } from '../../app/runtime'
import { defaultProbe, ollamaPlaces, verifyOllama, type VerifyResult } from './verify'

// Where Ollama is installed lives with the check that a program is Ollama (verify.ts), which
// this file imports, so the two import nothing from each other in a circle (P4.14b); it is
// passed on from here under the name it always had.
export { ollamaPlaces }

export const OLLAMA_MISSING = 'The assistant isn’t running. Install Ollama from ollama.com, start it, and download a model (for example “ollama pull llama3.1:8b”), then try again.'

/** The most of the practice's data one question carries. */
export const MAX_CONTEXT = 20_000

const OLLAMA_HOME = { host: '127.0.0.1', port: 11434 } as const

/** The process last verified as Ollama: while it is still the one listening it isn't checked again. */
let verified: { pid: number; path: string } | null = null

/** Where Ollama listens. Tests, and the screenshot run of an unpackaged build, point it at a stand-in on another port. */
let address: { host: string; port: number } = { ...OLLAMA_HOME }
let standIn = false
export function setOllamaAddress(host: string, port: number): void {
  address = { host, port }
  standIn = host !== OLLAMA_HOME.host || port !== OLLAMA_HOME.port
  verified = null
}
export const ollamaAddress = (): { host: string; port: number } => ({ ...address })

type Verifier = (port: number, known?: { pid: number; path: string }) => Promise<VerifyResult>
let verifier: Verifier | null = null
/** Tests: check the stand-in with this, instead of letting it through. `null` puts the real check back. */
export function setOllamaVerifier(v: Verifier | null): void {
  verifier = v
  verified = null
}

/**
 * Whether the program on the address is Ollama, checked before anything is
 * asked of it. A stand-in address is let through only in an unpackaged build,
 * as the override itself is honoured only there. Never throws.
 */
export async function verifyResponder(): Promise<VerifyResult> {
  if (!verifier && standIn && !runtimeInfo().packaged) return { ok: true, pid: 0, path: 'stand-in' }
  try {
    const check: Verifier = verifier ?? ((port, known) => verifyOllama(port, defaultProbe(), known))
    const r = await check(address.port, verified ?? undefined)
    verified = r.ok ? { pid: r.pid, path: r.path } : null
    return r
  } catch {
    verified = null
    return { ok: false, reason: 'The program on the assistant’s address couldn’t be checked.' }
  }
}

/** The words for a refusal: nothing was sent, and why. */
export const notVerifiedText = (reason: string): string => `Nothing was sent to the assistant: the program on its address couldn’t be confirmed as Ollama. ${reason}`

/**
 * Why a refused request was refused, in words for the screen. The check fails
 * the same way when nothing is listening as when a program can't be checked, so
 * the address is asked for its version (which carries no practice data): no
 * answer means Ollama isn't running, an answer means it isn't verified.
 */
async function refusalText(reason: string): Promise<string> {
  try {
    const v = await call('GET', '/api/version', undefined, 2500)
    if (v.status > 0) return notVerifiedText(reason)
  } catch {
    // Nothing answered.
  }
  return OLLAMA_MISSING
}

/** The step that says what to do when the program isn't Ollama. */
export const NOT_VERIFIED_STEP = 'Another program is answering on the assistant’s address; quit it and start Ollama.'

/** One request to Ollama; resolves with the status code and body, or rejects. */
function call(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = request(
      {
        hostname: address.host,
        port: address.port,
        path,
        method,
        timeout: timeoutMs,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : undefined
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (text += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }))
        res.on('error', reject)
      }
    )
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end(payload)
  })
}

/**
 * Whether anything answers on the address, asked before the program check
 * (P4.25c, P4.25d): the version carries no practice data. When nothing
 * answers, Ollama isn't running and the check isn't started, which on Windows
 * starts PowerShell (0.7 to 3.7 seconds on GitHub's machine). Anything that
 * answers is still checked before it is asked for anything else.
 */
async function answers(): Promise<boolean> {
  try {
    await call('GET', '/api/version', undefined, 2500)
    return true
  } catch {
    return false
  }
}

/** Whether a downloaded model is the one asked for ("llama3.1" means "llama3.1:latest"). */
export function hasModel(models: readonly string[], model: string): boolean {
  const want = model.trim().toLowerCase()
  const full = want.includes(':') ? want : `${want}:latest`
  return models.some((m) => {
    const name = m.toLowerCase()
    return name === want || name === full
  })
}

/** What to do next, for this state on this kind of computer. `canDownload`: the person may download a model from the app (partners and managers). `reason`: why the program on the address wasn't verified. */
export function nextSteps(state: AiState, platform: string, model: string, canDownload = true, reason?: string): string[] {
  const start =
    platform === 'win32'
      ? 'Start Ollama from the Start menu. It runs in the background, with an icon by the clock.'
      : platform === 'darwin'
        ? 'Open Ollama from Applications. It runs in the background, with an icon in the menu bar.'
        : 'Start Ollama: run “ollama serve” in a terminal, or “sudo systemctl start ollama” if it was installed as a service.'
  const download = canDownload
    ? `Download the model “${model}”: choose Download the model here, or run “ollama pull ${model}” in a terminal.`
    : `Ask a partner or manager to download the model “${model}” here, or run “ollama pull ${model}” in a terminal.`
  // Before Ollama runs there is no download button yet: it appears once Check again finds Ollama without the model.
  const downloadOnceRunning = canDownload
    ? `Then download the model “${model}”: choose Check again, and Download the model here appears once Ollama is running; or run “ollama pull ${model}” in a terminal.`
    : download
  switch (state) {
    case 'ready':
      return []
    case 'no_model':
      return [download, 'Or choose a model this computer already has, in Settings → Assistant.']
    case 'not_running':
      return [start, 'Then choose Check again.']
    case 'not_verified':
      return [reason ? `${NOT_VERIFIED_STEP} (${reason.replace(/\.$/, '')}.)` : NOT_VERIFIED_STEP, start, 'Then choose Check again.']
    case 'not_installed':
      return ['Download Ollama from ollama.com/download and install it. It is free, and runs on this computer: nothing you ask it leaves the computer.', start, downloadOnceRunning]
  }
}

export interface StatusOptions {
  platform?: string
  env?: NodeJS.ProcessEnv
  home?: string
  exists?: (path: string) => boolean
  timeoutMs?: number
  canDownload?: boolean
}

/** Whether the assistant can run on this computer, and what to do if not. Never throws: a problem is a state. */
export async function ollamaStatus(model: string, opts: StatusOptions = {}): Promise<AiStatus> {
  const platform = opts.platform ?? process.platform
  const canDownload = opts.canDownload ?? true
  const base = { model, platform, checkedAt: new Date().toISOString(), canDownload }
  let version: string | null = null
  try {
    const v = await call('GET', '/api/version', undefined, opts.timeoutMs ?? 2500)
    if (v.status === 200) version = (JSON.parse(v.text) as { version?: string }).version ?? 'unknown'
  } catch {
    version = null
  }
  if (version) {
    // Something answers: before its models are asked for, it must be Ollama.
    const check = await verifyResponder()
    if (!check.ok) return { ...base, state: 'not_verified', models: [], version: null, installedAt: null, steps: nextSteps('not_verified', platform, model, canDownload, check.reason), pulling: null }
    let models: string[] = []
    try {
      const t = await call('GET', '/api/tags', undefined, opts.timeoutMs ?? 5000)
      models = ((JSON.parse(t.text) as { models?: Array<{ name?: string }> }).models ?? []).flatMap((m) => (m.name ? [m.name] : [])).sort()
    } catch {
      models = []
    }
    const state: AiState = hasModel(models, model) ? 'ready' : 'no_model'
    return { ...base, state, models, version, installedAt: null, steps: nextSteps(state, platform, model, canDownload), pulling: null }
  }
  const exists = opts.exists ?? existsSync
  const installedAt =
    ollamaPlaces(platform, opts.env ?? process.env, opts.home ?? homedir()).find((p) => {
      try {
        return exists(p)
      } catch {
        return false
      }
    }) ?? null
  const state: AiState = installedAt ? 'not_running' : 'not_installed'
  return { ...base, state, models: [], version: null, installedAt, steps: nextSteps(state, platform, model, canDownload), pulling: null }
}

/**
 * Downloads a model, reporting progress as Ollama sends it. Resolves when
 * the download finishes, fails or is cancelled; `cancel` stops it.
 */
export function pullModel(model: string, onProgress: (p: AiPullProgress) => void): { done: Promise<AiPullProgress>; cancel: () => void } {
  let cancelled = false
  let req: ReturnType<typeof request> | null = null
  const done = new Promise<AiPullProgress>((resolve) => {
    let last: AiPullProgress = { model, status: 'Starting', completed: null, total: null, done: false, error: null }
    let settled = false
    // Once only, however the request ends (finished, failed, cancelled, cut off).
    const finish = (p: Partial<AiPullProgress>): void => {
      if (settled) return
      settled = true
      last = { ...last, ...p, done: true }
      onProgress(last)
      resolve(last)
    }
    const payload = JSON.stringify({ model, name: model, stream: true })
    const start = (): void => {
      req = request({ hostname: address.host, port: address.port, path: '/api/pull', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, (res) => {
        res.setEncoding('utf8')
        let buffer = ''
        let ended = false
        res.on('data', (chunk: string) => {
          buffer += chunk
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.trim()) continue
            let msg: { status?: string; error?: string; total?: number; completed?: number }
            try {
              msg = JSON.parse(line)
            } catch {
              continue
            }
            if (msg.error) {
              ended = true
              finish({ status: 'Failed', error: /not found|file does not exist|pull model manifest/i.test(msg.error) ? `There is no model called “${model}”. Check the name in Settings → Assistant.` : msg.error })
              res.destroy()
              return
            }
            if (msg.status === 'success') {
              ended = true
              finish({ status: 'Downloaded', error: null })
              return
            }
            last = { ...last, status: msg.status ?? last.status, completed: typeof msg.completed === 'number' ? msg.completed : last.completed, total: typeof msg.total === 'number' ? msg.total : last.total }
            onProgress(last)
          }
        })
        res.on('end', () => {
          if (!ended) finish(cancelled ? { status: 'Cancelled', error: null } : { status: 'Stopped', error: 'The download stopped before it finished. Try again.' })
        })
        res.on('error', () => {
          if (!ended) finish(cancelled ? { status: 'Cancelled', error: null } : { status: 'Stopped', error: 'The download stopped before it finished. Try again.' })
          ended = true
        })
      })
      req.on('error', () => finish(cancelled ? { status: 'Cancelled', error: null } : { status: 'Failed', error: OLLAMA_MISSING }))
      req.end(payload)
    }
    // Nothing is asked of the address until its program is verified as Ollama, and nothing answering is
    // refused at once, without the check (P4.25d). A cancel before the version answers, or before the check
    // finishes, starts nothing more.
    void (async () => {
      const up = await answers()
      if (cancelled) return finish({ status: 'Cancelled', error: null })
      if (!up) return finish({ status: 'Failed', error: OLLAMA_MISSING })
      const check = await verifyResponder()
      if (cancelled) return finish({ status: 'Cancelled', error: null })
      if (check.ok) return start()
      const error = await refusalText(check.reason)
      finish(cancelled ? { status: 'Cancelled', error: null } : { status: 'Failed', error })
    })()
  })
  return {
    done,
    cancel: () => {
      cancelled = true
      req?.destroy()
    }
  }
}

/**
 * The models downloaded to this computer, for the model choice in Settings.
 * The address is asked for its version first, as ollamaStatus does: when
 * nothing answers, Ollama isn't running, and the program check isn't started
 * (Settings → Assistant waits for this list; P4.25c).
 */
export async function listModels(timeoutMs = 5000): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  if (!(await answers())) return { ok: false, error: OLLAMA_MISSING }
  const check = await verifyResponder()
  if (!check.ok) return { ok: false, error: await refusalText(check.reason) }
  try {
    const t = await call('GET', '/api/tags', undefined, timeoutMs)
    const models = ((JSON.parse(t.text) as { models?: Array<{ name?: string }> }).models ?? []).flatMap((m) => (m.name ? [m.name] : [])).sort()
    return { ok: true, models }
  } catch (err) {
    if (err instanceof SyntaxError) return { ok: false, error: 'Ollama gave an unreadable list of models.' }
    return { ok: false, error: (err as Error).message === 'timeout' ? `Ollama didn’t answer within ${Math.round(timeoutMs / 1000)} seconds.` : OLLAMA_MISSING }
  }
}

/** Why the assistant couldn't answer, in words for the screen. */
export class LocalAiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalAiError'
  }
}

/** One answer from the model. Rejects with a LocalAiError whose message can be shown as it is. */
export async function generate(model: string, prompt: string, timeoutMs = 90_000): Promise<string> {
  // The practice's context is in the prompt: it goes only to a verified Ollama. Nothing answering is
  // refused at once, without the check (P4.25d).
  if (!(await answers())) throw new LocalAiError(OLLAMA_MISSING)
  const check = await verifyResponder()
  if (!check.ok) throw new LocalAiError(await refusalText(check.reason))
  let reply: { status: number; text: string }
  try {
    reply = await call('POST', '/api/generate', { model, prompt, stream: false }, timeoutMs)
  } catch (err) {
    throw new LocalAiError((err as Error).message === 'timeout' ? 'The assistant took too long to answer. Try a shorter question, or a smaller model in Settings → Assistant.' : OLLAMA_MISSING)
  }
  let parsed: { response?: string; error?: string }
  try {
    parsed = JSON.parse(reply.text) as { response?: string; error?: string }
  } catch {
    throw new LocalAiError('The assistant gave an unreadable answer.')
  }
  if (parsed.error) {
    throw new LocalAiError(/not found|no such model|pull/i.test(parsed.error) ? `The model “${model}” isn’t downloaded. Download it from the Assistant screen, or run “ollama pull ${model}”.` : `The assistant couldn’t answer: ${parsed.error}`)
  }
  return (parsed.response ?? '').trim()
}
