/**
 * P9.67a: every style the Mac app adds sits behind `html[data-platform='darwin']`, so Windows and
 * Linux can never pick one up (OD-132 (5)).
 *
 * The page's platform is the main process's own (`process.platform`, through the preload's
 * `info.platform`; `main.tsx` puts it on `<html data-platform>`), so a rule whose every selector
 * starts with `html[data-platform='darwin']`, or with `:where(html[data-platform='darwin'])` where
 * the rule must add no specificity, matches nothing off a Mac.
 *
 * What counts as a Mac style, in `src/renderer/src/styles/*.css` (each read as it is written and
 * parsed with postcss, which the build already uses):
 *  - a rule whose selector mentions `data-fullscreen` (the Mac's full screen, P9.67c);
 *  - a declaration that names `display-p3`, or reads or sets a custom property ending `-p3`
 *    (wide colour, P9.68), wherever it is;
 *  - any rule inside an at-rule that asks about `color-gamut` or names `display-p3`.
 *
 * The check is first run on made-up style sheets, so it is known to catch each kind, then on the
 * real ones. The one Mac rule the styles had before 9G, the room the title bar leaves for the
 * traffic lights, is held by name: on a Mac only and, from P9.67d, not in full screen, where the
 * traffic lights are hidden.
 */
import postcss, { type AtRule, type ChildNode, type Container, type Document, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

/**
 * Each style sheet's text as it is written, before Tailwind or the build touch it. A renderer test has no Node file
 * APIs, so the text comes the way a screen's does elsewhere (`import.meta.glob` with `?raw`); vitest.config.ts's
 * `css.include` names these files, or vitest would hand back an empty module for each, as it does for any other style sheet.
 */
const RAW = import.meta.glob<string>('/src/renderer/src/styles/*.css', { query: '?raw', import: 'default', eager: true })

/** A selector that only a Mac's page can match: it starts with the darwin attribute on `html`, bare or in `:where()`. */
const DARWIN_FIRST = /^(?:html\[data-platform=(['"])darwin\1\]|:where\(html\[data-platform=(['"])darwin\2\]\))/
const FULL_SCREEN = /data-fullscreen/i
const P3_VALUE = /display-p3/i
const P3_PROPERTY = /^--[\w-]*-p3$/i
const P3_READ = /var\(\s*--[\w-]*-p3\b/i
const WIDE_QUERY = /color-gamut|display-p3/i
/** The room the title bar leaves at the left for the Mac's traffic lights (03_UI_Spec §6.1). */
const TRAFFIC_LIGHT_INSET = '78px'
/** A property that sets, or can set, an element's left padding. */
const LEFT_PADDING = /^padding(?:-left|-inline|-inline-start)?$/

type Parent = Container<ChildNode> | Document | undefined

/** The at-rules a node sits inside, nearest first. */
function atRulesAround(node: { parent?: Parent }): AtRule[] {
  const found: AtRule[] = []
  for (let p = node.parent; p; p = p.parent as Parent) if (p.type === 'atrule') found.push(p as AtRule)
  return found
}

function darwinOnly(rule: Rule): boolean {
  return rule.selectors.every((selector) => DARWIN_FIRST.test(selector.trim()))
}

/** Every Mac style in `css` that Windows or Linux could match, each as `file:line what`. An empty list is a pass. */
function unguarded(css: string, file: string): string[] {
  const problems: string[] = []
  const root = postcss.parse(css, { from: file })
  const at = (node: { source?: { start?: { line: number } } }): string => `${file}:${node.source?.start?.line ?? 0}`
  root.walkRules((rule) => {
    if (darwinOnly(rule)) return
    if (FULL_SCREEN.test(rule.selector)) problems.push(`${at(rule)} the rule “${rule.selector}” reads data-fullscreen`)
    const wide = atRulesAround(rule).find((a) => WIDE_QUERY.test(a.params))
    if (wide) problems.push(`${at(rule)} the rule “${rule.selector}” is inside @${wide.name} ${wide.params}`)
  })
  root.walkDecls((decl) => {
    if (!P3_VALUE.test(decl.value) && !P3_PROPERTY.test(decl.prop) && !P3_READ.test(decl.value)) return
    const rule = decl.parent?.type === 'rule' ? (decl.parent as Rule) : null
    if (rule && darwinOnly(rule)) return
    problems.push(`${at(decl)} “${decl.prop}: ${decl.value}” is a wide-colour value ${rule ? `in the rule “${rule.selector}”` : 'outside any rule'}`)
  })
  return problems
}

const sheets = Object.entries(RAW)
  .map(([path, css]) => ({ name: path.slice(path.lastIndexOf('/') + 1), css }))
  .sort((a, b) => a.name.localeCompare(b.name))

describe('the check itself, on made-up styles', () => {
  it.each([
    ["html[data-platform='darwin'][data-fullscreen='true'] .titlebar { padding-left: 20px; }"],
    ["html[data-platform='darwin']:not([data-fullscreen='true']) .titlebar { padding-left: 78px; }"],
    ['html[data-platform="darwin"] .titlebar, html[data-platform="darwin"][data-fullscreen] .x { padding-left: 0; }'],
    ["@layer components { html[data-platform='darwin'][data-fullscreen='true'] .titlebar { padding-left: 20px; } }"],
    ["@media screen and (color-gamut: p3) { :where(html[data-platform='darwin']) .text-danger { color: var(--danger-p3, rgb(var(--danger))); } }"],
    ["@media (color-gamut: p3) { :where(html[data-platform='darwin'])[data-scheme='light'], :where(html[data-platform='darwin']) [data-scheme='light'] { --danger-ink-p3: initial; } }"],
    ["html[data-platform='darwin'] .swatch { background: color(display-p3 0.6661 0.1157 0); }"],
    ["html[data-platform='darwin'] .field { border-color: color-mix(in display-p3, var(--danger-p3) 85%, transparent); }"],
    // Styles that are nobody's concern here.
    ['.titlebar { height: 40px; } @media (prefers-reduced-motion: reduce) { .x { animation: none; } }'],
    ['.x { --step-3: 1rem; color: var(--p3x); }']
  ])('passes %s', (css) => {
    expect(unguarded(css, 'made-up.css')).toEqual([])
  })

  it.each([
    ["html[data-fullscreen='true'] .titlebar { padding-left: 20px; }", /reads data-fullscreen/],
    ["[data-fullscreen] .titlebar { padding-left: 20px; }", /reads data-fullscreen/],
    // The darwin attribute must come first, on html itself: anywhere later, or on another element, doesn't count.
    [".shell html[data-platform='darwin'][data-fullscreen] .titlebar { padding-left: 0; }", /reads data-fullscreen/],
    ["[data-platform='darwin'][data-fullscreen] .titlebar { padding-left: 0; }", /reads data-fullscreen/],
    ["html[data-platform='win32'][data-fullscreen] .titlebar { padding-left: 0; }", /reads data-fullscreen/],
    [":where(html[data-platform='darwin'] [data-fullscreen]) .titlebar { padding-left: 0; }", /reads data-fullscreen/],
    // One selector of the list without it is enough to fail.
    ["html[data-platform='darwin'][data-fullscreen] .titlebar, html[data-fullscreen] .x { padding-left: 0; }", /reads data-fullscreen/],
    ['@media (color-gamut: p3) { .text-danger { color: red; } }', /inside @media \(color-gamut: p3\)/],
    ["@media screen and (color-gamut: p3) { @layer utilities { html .text-danger { color: red; } } }", /inside @media screen and \(color-gamut: p3\)/],
    ['@supports (color: color(display-p3 1 0 0)) { .text-danger { color: red; } }', /inside @supports/],
    ['.text-danger { color: color(display-p3 0.6661 0.1157 0); }', /wide-colour value in the rule “\.text-danger”/],
    ['.btn-danger { background: color-mix(in display-p3, red 85%, transparent); }', /wide-colour value/],
    [':root { --danger-p3: 0.6661 0.1157 0; }', /“--danger-p3: 0\.6661 0\.1157 0” is a wide-colour value/],
    ['.text-danger { color: var(--danger-p3, rgb(var(--danger))); }', /wide-colour value/],
    ['.text-danger { color: var( --danger-P3 ); }', /wide-colour value/],
    ['@property --danger-p3 { syntax: "<color>"; inherits: true; initial-value: color(display-p3 1 0 0); }', /outside any rule/]
  ])('fails %s', (css, why) => {
    const problems = unguarded(css, 'made-up.css')
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.join('\n')).toMatch(why)
    expect(problems[0]).toMatch(/^made-up\.css:1 /)
  })
})

describe('the app’s styles', () => {
  it('are read: the glass sheet and the index sheet among them, each sheet with rules or declarations', () => {
    expect(sheets.map((s) => s.name)).toEqual(expect.arrayContaining(['glass.css', 'index.css']))
    for (const sheet of sheets) expect(postcss.parse(sheet.css, { from: sheet.name }).nodes.length).toBeGreaterThan(0)
  })

  it.each(sheets.map((s) => [s.name, s.css] as const))('%s keeps every Mac style behind html[data-platform=\'darwin\']', (name, css) => {
    expect(unguarded(css, name)).toEqual([])
  })

  it('leave room for the Mac’s traffic lights in the title bar only on a Mac, and not in its full screen', () => {
    const glass = postcss.parse(sheets.find((s) => s.name === 'glass.css')?.css ?? '', { from: 'glass.css' })
    const insets: Rule[] = []
    for (const sheet of sheets) {
      postcss.parse(sheet.css, { from: sheet.name }).walkDecls('padding-left', (decl) => {
        if (decl.value === TRAFFIC_LIGHT_INSET && decl.parent?.type === 'rule') insets.push(decl.parent as Rule)
      })
    }
    // One rule sets the 78px inset, on the title bar; only a Mac's page can match it, and not one marked as in full screen.
    expect(insets.map((rule) => rule.selector)).toEqual(["html[data-platform='darwin']:not([data-fullscreen='true']) .titlebar"])
    expect(darwinOnly(insets[0])).toBe(true)
    // No other rule sets a left padding on the title bar: in full screen the header's own (pl-5) applies again, with no value copied.
    const others: string[] = []
    for (const sheet of sheets) {
      postcss.parse(sheet.css, { from: sheet.name }).walkRules((rule) => {
        const padsLeft = rule.nodes.some((node) => node.type === 'decl' && LEFT_PADDING.test(node.prop))
        const onTitleBar = rule.selectors.some((selector) => selector.trim().endsWith('.titlebar'))
        if (padsLeft && onTitleBar && rule.selector !== insets[0].selector) others.push(`${sheet.name}: ${rule.selector}`)
      })
    }
    expect(others).toEqual([])
    // The title bar's own rule gives no left padding: off a Mac it is the header's own (Tailwind's pl-5, 20px).
    const base: Rule[] = []
    glass.walkRules((rule) => {
      if (rule.selectors.some((selector) => selector.trim() === '.titlebar')) base.push(rule)
    })
    expect(base).toHaveLength(1)
    const props = base[0].nodes.flatMap((node) => (node.type === 'decl' ? [node.prop] : []))
    expect(props).toContain('height')
    expect(props.filter((prop) => LEFT_PADDING.test(prop))).toEqual([])
  })
})
