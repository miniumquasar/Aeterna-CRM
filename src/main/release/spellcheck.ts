/**
 * The spelling checker without the internet. On Windows and Linux Chromium
 * spell-checks with Hunspell and, when a language's dictionary isn't in the
 * profile's Dictionaries folder, downloads it from Google's servers. The app
 * must stay offline, so the British English dictionary ships with it
 * (build/dictionaries, packaged as resources/dictionaries) and is put in that
 * folder before the language is chosen; the download address is pointed at
 * this computer, so nothing ever leaves it even if the copy fails. macOS uses
 * its own spelling checker and needs none of this.
 *
 * Plain functions over paths and an fs, so the plan and the copy are tested
 * without Electron; installOfflineSpellCheck() is the one Electron call.
 */
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../system/atomic-write'

/** Chromium's file name for the British English dictionary (the version is Chromium's, not ours). */
export const DICTIONARY_FILE = 'en-GB-10-1.bdic'
export const SPELL_LANGUAGE = 'en-GB'
/** Chromium's `Dictionaries` folder, under the profile (Electron's userData). */
export const DICTIONARIES_FOLDER = 'Dictionaries'
/**
 * Where Chromium would download dictionaries from: this computer's discard
 * port, which refuses at once, instead of Google's servers. It must end in /.
 */
export const OFFLINE_DOWNLOAD_URL = 'http://127.0.0.1:9/dictionaries/'

export interface SpellCheckEnvironment {
  platform: NodeJS.Platform
  packaged: boolean
  /** Electron's resourcesPath (holds resources/dictionaries in a packaged build). */
  resourcesPath: string
  /** The project folder when run from source (holds build/dictionaries). */
  appPath: string
  /** Electron's userData: Chromium's profile. */
  userData: string
}

export interface DictionaryPlan {
  /** The dictionary that ships with the app. */
  source: string
  /** Where Chromium looks for it. */
  target: string
}

/** What to copy where, or null when the platform brings its own spelling checker (macOS). */
export function dictionaryPlan(env: SpellCheckEnvironment): DictionaryPlan | null {
  if (env.platform === 'darwin') return null
  const source = env.packaged ? join(env.resourcesPath, 'dictionaries', DICTIONARY_FILE) : join(env.appPath, 'build', 'dictionaries', DICTIONARY_FILE)
  return { source, target: join(env.userData, DICTIONARIES_FOLDER, DICTIONARY_FILE) }
}

export type DictionaryOutcome = 'copied' | 'present' | 'missing_source'

/**
 * Puts the bundled dictionary in the profile unless a file of its size is
 * already there. The dictionary is opened once, then measured and read
 * through that one handle, so what is copied is what was measured (P1.15b);
 * the copy is written beside the target and renamed over it.
 */
export function installDictionary(plan: DictionaryPlan): DictionaryOutcome {
  let source: number
  try {
    source = openSync(plan.source, 'r')
  } catch (err) {
    if (isMissing(err)) return 'missing_source'
    throw err
  }
  try {
    if (sizeOf(plan.target) === fstatSync(source).size) return 'present'
    mkdirSync(dirname(plan.target), { recursive: true })
    writeFileAtomic(plan.target, readFileSync(source), { mode: 0o644 })
    return 'copied'
  } finally {
    closeSync(source)
  }
}

/** True for an error that means nothing is at the path. */
function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** The size of the file at `path`, or null when nothing is there. */
function sizeOf(path: string): number | null {
  try {
    return statSync(path).size
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

/** What installOfflineSpellCheck needs from Electron, so it can be tested with a fake. */
export interface SpellCheckSession {
  availableSpellCheckerLanguages: string[]
  setSpellCheckerDictionaryDownloadURL(url: string): void
  setSpellCheckerLanguages(languages: string[]): void
}

export interface SpellCheckReport {
  dictionary: DictionaryOutcome | 'not_needed'
  language: string | null
}

/**
 * Copies the dictionary, points downloads at this computer and chooses British
 * English (where Chromium offers it). Never throws: a spelling checker that
 * can't be set up is a warning, not a reason to stop the app.
 */
export function installOfflineSpellCheck(env: SpellCheckEnvironment, session: SpellCheckSession, warn: (message: string) => void): SpellCheckReport {
  const plan = dictionaryPlan(env)
  if (!plan) return { dictionary: 'not_needed', language: null }
  let dictionary: DictionaryOutcome = 'missing_source'
  try {
    dictionary = installDictionary(plan)
    if (dictionary === 'missing_source') warn(`The spelling dictionary isn’t at ${plan.source}; spell-checking stays off rather than download one.`)
  } catch (err) {
    warn(`Couldn’t put the spelling dictionary in ${plan.target}: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    session.setSpellCheckerDictionaryDownloadURL(OFFLINE_DOWNLOAD_URL)
  } catch (err) {
    warn(`Couldn’t redirect dictionary downloads: ${err instanceof Error ? err.message : String(err)}`)
  }
  // Without the file, Chromium would try to fetch it (and fail, at this computer): leave the language unset instead.
  const language = dictionary !== 'missing_source' && session.availableSpellCheckerLanguages.includes(SPELL_LANGUAGE) ? SPELL_LANGUAGE : null
  try {
    session.setSpellCheckerLanguages(language ? [language] : [])
  } catch (err) {
    warn(`Couldn’t choose the spelling language: ${err instanceof Error ? err.message : String(err)}`)
  }
  return { dictionary, language }
}
