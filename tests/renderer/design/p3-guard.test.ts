/**
 * The Display P3 status colours stay a Mac's, on a wide-gamut display only
 * (P9.68b). Every style rule in src/renderer/src/styles/*.css that reads or
 * sets a --*-p3 property, or names display-p3, must:
 *   - sit inside `@media screen and (color-gamut: p3)`, so an sRGB display
 *     (and paper) never matches it;
 *   - have every selector start with :where(html[data-platform='darwin']) or
 *     html[data-platform='darwin'], so a wide-gamut Windows laptop never
 *     matches it;
 *   - be in index.css after `@tailwind utilities`, so it wins over the
 *     utility it overrides at equal specificity (Tailwind moves glass.css's
 *     layered rules to the components position).
 */
import postcss, { type AtRule, type Root, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

/**
 * The style sheets as written. A renderer test is type-checked without Node's types, and vitest hands back an
 * empty module for a style sheet imported with ?raw, so the files are read through Node's own fs, asked for by
 * name (process.getBuiltinModule) with only the two calls this file uses typed.
 */
interface Fs {
  readdirSync(dir: URL): string[]
  readFileSync(file: URL, encoding: 'utf8'): string
}
const fs = (globalThis as unknown as { process: { getBuiltinModule(id: 'node:fs'): Fs } }).process.getBuiltinModule('node:fs')
const STYLES = new URL('../../../src/renderer/src/styles/', import.meta.url)
const MEDIA = 'screen and (color-gamut: p3)'
const GATES = [":where(html[data-platform='darwin'])", "html[data-platform='darwin']"]
const WIDE = /--[\w-]+-p3\b|display-p3/

/** Every rule that reads or sets a P3 value, and what is wrong with it (empty when it keeps the three rules). */
function wideRuleProblems(file: string, root: Root): { selector: string; problems: string[] }[] {
  const utilities = root.nodes.findIndex((n) => n.type === 'atrule' && n.name === 'tailwind' && n.params === 'utilities')
  const found: { selector: string; problems: string[] }[] = []
  root.walkRules((rule: Rule) => {
    const wide = rule.nodes.some((n) => n.type === 'decl' && (WIDE.test(n.prop) || WIDE.test(n.value)))
    if (!wide) return
    const problems: string[] = []
    let top: Rule | AtRule = rule
    let inMedia = false
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
      if (p.type === 'atrule' && (p as AtRule).name === 'media' && (p as AtRule).params === MEDIA) inMedia = true
      top = p as AtRule
    }
    if (!inMedia) problems.push(`not inside @media ${MEDIA}`)
    for (const s of rule.selectors) if (!GATES.some((g) => s.trim().startsWith(g))) problems.push(`selector “${s.trim()}” doesn’t start with the darwin gate`)
    if (file !== 'index.css') problems.push(`in ${file}, not index.css`)
    else if (utilities < 0 || root.index(top) < utilities) problems.push('before @tailwind utilities')
    found.push({ selector: rule.selector, problems })
  })
  return found
}

const sheets = fs
  .readdirSync(STYLES)
  .filter((f) => f.endsWith('.css'))
  .sort()
  .map((f) => [f, postcss.parse(fs.readFileSync(new URL(f, STYLES), 'utf8'), { from: f })] as const)

describe('the Display P3 rules stay behind the darwin gate and color-gamut: p3', () => {
  it('reads the four style sheets, each with something in it', () => {
    expect(sheets.map(([f]) => f)).toEqual(['fonts.css', 'glass.css', 'index.css', 'print.css'])
    for (const [, root] of sheets) expect(root.nodes.length).toBeGreaterThan(0)
  })

  it.each(sheets)('%s: every rule that uses a P3 value keeps the three rules', (file, root) => {
    for (const { selector, problems } of wideRuleProblems(file, root)) expect({ selector, problems }).toEqual({ selector, problems: [] })
  })

  it('index.css lifts the status text and solid fills, and nothing else on a sRGB display', () => {
    const index = sheets.find(([f]) => f === 'index.css')![1]
    const selectors = wideRuleProblems('index.css', index).map((r) => r.selector)
    for (const tone of ['success', 'warning', 'danger', 'info']) {
      expect(selectors).toContain(`:where(html[data-platform='darwin']) .text-${tone}`)
      expect(selectors).toContain(`:where(html[data-platform='darwin']) .bg-${tone}`)
    }
    // Opacity-modified classes and the -soft tints stay sRGB.
    for (const s of selectors) expect(s).not.toMatch(/\\\/|-soft/)
  })

  it('catches a rule that breaks any of the three', () => {
    const bad = postcss.parse(
      [
        '@tailwind utilities;',
        ".text-danger { color: var(--danger-p3) }",
        "@media (color-gamut: p3) { :where(html[data-platform='darwin']) .a { color: color(display-p3 1 0 0) } }",
        "@media screen and (color-gamut: p3) { html .b { color: var(--info-p3) } }"
      ].join('\n')
    )
    const early = postcss.parse("@media screen and (color-gamut: p3) { html[data-platform='darwin'] .c { color: var(--info-p3) } }\n@tailwind utilities;")
    expect(wideRuleProblems('index.css', bad).map((r) => r.problems.length)).toEqual([2, 1, 1])
    expect(wideRuleProblems('index.css', early)[0].problems).toEqual(['before @tailwind utilities'])
    expect(wideRuleProblems('glass.css', postcss.parse("@media screen and (color-gamut: p3) { html[data-platform='darwin'] .d { --x-p3: initial } }"))[0].problems).toEqual(['in glass.css, not index.css'])
  })
})
