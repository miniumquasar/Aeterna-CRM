/**
 * Finding clients the way people look for them: by name, trading name or
 * another name the client goes by, by code, by company number or one of
 * their references, or by a person at the client. The client list, Go to…
 * and every client picker search through the main process with these, so a
 * client is found the same way everywhere. Pure functions.
 */

/** Lower case, accents dropped, '&' read as 'and', punctuation as spaces: 'Smith & Sons (Leeds) Ltd.' → 'smith and sons leeds ltd'. */
export function searchText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const SUFFIXES: ReadonlyArray<[RegExp, string]> = [
  [/\bpublic limited company\b/g, 'plc'],
  [/\blimited liability partnership\b/g, 'llp'],
  [/\blimited\b/g, 'ltd'],
  [/\bcompany\b/g, 'co'],
  [/\bl l p\b/g, 'llp'],
  [/\bthe\b/g, '']
]

/**
 * A key for telling whether two names are the same client's name:
 * 'The Alpha & Sons Limited' and 'ALPHA AND SONS LTD' give the same key.
 */
export function nameKey(value: string | null | undefined): string {
  let text = searchText(value)
  for (const [pattern, replacement] of SUFFIXES) text = text.replace(pattern, replacement)
  return text.replace(/\s+/g, ' ').trim()
}

/** Letters and digits only, upper case: how references are compared ('GB 123 4567 82' → 'GB123456782'). */
export function referenceKey(value: string | null | undefined): string {
  return (value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function scoreOf(t: string, q: string): number {
  if (!q || !t) return 0
  if (t === q) return 100
  if (t.startsWith(q)) return 80
  let score = 0
  for (const word of q.split(' ')) {
    if (new RegExp(`(^| )${escape(word)}`).test(t)) score += 20
    else if (word.length >= 3 && t.includes(word)) score += 8
    else return 0
  }
  return Math.min(score, 79)
}

/**
 * How well `text` matches `query` (0 = not at all): the whole text, its
 * start, the start of one of its words, then anywhere in it. Every word of
 * the query must match somewhere in the text. 'Limited' and 'Ltd', '&' and
 * 'and', and a leading 'The' count as the same.
 */
export function matchScore(text: string | null | undefined, query: string): number {
  return Math.max(scoreOf(searchText(text), searchText(query)), scoreOf(nameKey(text), nameKey(query)))
}

export interface SearchableName {
  name: string
  /** How the name is shown when it's what matched: 'Trading as', 'Former name'. */
  label: string
}

export interface SearchableReference {
  /** 'UTR', 'VAT number', 'Company number'. */
  label: string
  value: string
  /** The value as it reads ('12345 67890'). */
  display?: string
}

export interface SearchablePerson {
  name: string
  /** 'Director', 'Partner', 'Contact'. */
  role: string
}

export interface SearchableClient {
  name: string
  code: string
  tradingName?: string | null
  otherNames?: readonly SearchableName[]
  references?: readonly SearchableReference[]
  people?: readonly SearchablePerson[]
}

export interface ClientMatch {
  score: number
  /** What matched, when it wasn't the name or the code: 'Trading as Alpha Bakeries', 'UTR 12345 67890'. */
  matchedOn: string | null
}

/**
 * Whether a client matches a search, how well, and on what. Null when it
 * doesn't match. Codes and references match exactly or from their start
 * (spaces and punctuation ignored); names by matchScore.
 */
export function matchClient(c: SearchableClient, query: string): ClientMatch | null {
  const q = query.trim()
  if (!searchText(q) && !referenceKey(q)) return null
  const key = referenceKey(q)
  const candidates: ClientMatch[] = []
  const code = referenceKey(c.code)
  if (key && code === key) candidates.push({ score: 300, matchedOn: null })
  else if (key.length >= 2 && code.startsWith(key)) candidates.push({ score: 150, matchedOn: null })
  const byName = matchScore(c.name, q)
  if (byName) candidates.push({ score: byName * 2, matchedOn: null })
  if (c.tradingName) {
    const s = matchScore(c.tradingName, q)
    if (s) candidates.push({ score: s * 2 - 1, matchedOn: `Trading as ${c.tradingName}` })
  }
  for (const n of c.otherNames ?? []) {
    const s = matchScore(n.name, q)
    if (s) candidates.push({ score: s * 2 - 2, matchedOn: `${n.label} ${n.name}` })
  }
  if (key.length >= 4) {
    for (const r of c.references ?? []) {
      const v = referenceKey(r.value)
      if (!v) continue
      if (v === key) candidates.push({ score: 250, matchedOn: `${r.label} ${r.display ?? r.value}` })
      else if (v.startsWith(key) || (key.length >= 6 && v.includes(key))) candidates.push({ score: 120, matchedOn: `${r.label} ${r.display ?? r.value}` })
    }
  }
  for (const p of c.people ?? []) {
    const s = matchScore(p.name, q)
    if (s) candidates.push({ score: s, matchedOn: `${p.role}: ${p.name}` })
  }
  if (candidates.length === 0) return null
  return candidates.reduce((best, m) => (m.score > best.score ? m : best))
}
