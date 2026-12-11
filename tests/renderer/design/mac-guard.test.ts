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
 *
 * From P9.74, mac.css holds the Mac's own look (block 9I), and everything in it is a Mac style:
 * every rule's every selector must be darwin-first, no rule nests in another, no declaration sits
 * outside a rule, and the only at-rules are conditions (@media, @supports, @container,
 * @starting-style). So off a Mac the sheet contributes nothing, which is what keeps Windows as it
 * was: the only other change P9.74 makes is index.css's one @import line.
 */
import postcss, { type AtRule, type ChildNode, type Container, type Document, type Root, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'
import { contrast, oklch, over, parseColour, scaleAlpha, type Rgba } from '@shared/theme/colour'
import { PALETTE_IDS, tokensFor, type ModeTokens } from '@shared/theme/palettes'
import { GLASS_ALPHA } from '@shared/theme/variables'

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

/** The at-rules mac.css may use: conditions, which only narrow when a darwin rule applies. */
const MAC_AT_RULES = new Set(['media', 'supports', 'container', 'starting-style'])

/**
 * Everything in a sheet of the Mac's own (mac.css) that Windows or Linux could pick up, each as `file:line what`. An
 * @import, @font-face, @keyframes, @property or @layer reaches every platform whatever the selectors, so none is allowed.
 */
function strays(css: string, file: string): string[] {
  const problems: string[] = []
  const at = (node: { source?: { start?: { line: number } } }): string => `${file}:${node.source?.start?.line ?? 0}`
  postcss.parse(css, { from: file }).walk((node) => {
    if (node.type === 'atrule' && !MAC_AT_RULES.has(node.name)) problems.push(`${at(node)} @${node.name} isn’t allowed in a Mac sheet`)
    if (node.type === 'decl' && node.parent?.type !== 'rule') problems.push(`${at(node)} “${node.prop}” is outside any rule`)
    if (node.type !== 'rule') return
    if (node.parent?.type === 'rule') problems.push(`${at(node)} the rule “${node.selector}” is nested in another rule`)
    else if (!darwinOnly(node)) problems.push(`${at(node)} the rule “${node.selector}” isn’t behind html[data-platform='darwin']`)
  })
  return problems
}

/** What a page off a Mac can match in `css`: the sheet with every darwin-only rule, every comment and every at-rule left empty taken out. */
function offMac(css: string): string {
  const root = postcss.parse(css)
  root.walkComments((comment) => {
    comment.remove()
  })
  root.walkRules((rule) => {
    if (darwinOnly(rule)) rule.remove()
  })
  for (let emptied = true; emptied; ) {
    emptied = false
    root.walkAtRules((atRule) => {
      if (atRule.nodes && atRule.nodes.length === 0) {
        atRule.remove()
        emptied = true
      }
    })
  }
  return root.toString().trim()
}

const sheets = Object.entries(RAW)
  .map(([path, css]) => ({ name: path.slice(path.lastIndexOf('/') + 1), css }))
  .sort((a, b) => a.name.localeCompare(b.name))
const sheet = (name: string): string => sheets.find((s) => s.name === name)?.css ?? ''
const parsed = (name: string): Root => postcss.parse(sheet(name), { from: name })

/** The declarations of the rule in `root` whose selector is exactly `selector` (the selectors' own spacing ignored). */
function declsOf(root: Root, selector: string): Record<string, string> {
  const found: Record<string, string> = {}
  root.walkRules((rule) => {
    if (rule.selectors.join(', ') !== selector) return
    rule.each((node) => {
      if (node.type === 'decl') found[node.prop] = node.value.replace(/\s+/g, ' ').trim()
    })
  })
  return found
}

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

describe('the check of a Mac sheet, on made-up styles (P9.74)', () => {
  it.each([
    ["html[data-platform='darwin'] { dynamic-range-limit: standard; }"],
    ['html[data-platform="darwin"] .btn > span, :where(html[data-platform=\'darwin\']) .x { text-box: trim-both cap alphabetic; }'],
    ["@media (resolution >= 2dppx) { html[data-platform='darwin'] { --hairline-width: 0.5px; } }"],
    ["@media (prefers-reduced-motion: no-preference) { @starting-style { html[data-platform='darwin'] .x { opacity: 0; } } }"],
    ["@container scroll-state(stuck: top) { html[data-platform='darwin'] .glass-header::before { content: ''; } }"],
    ["@supports (corner-shape: squircle) { html[data-platform='darwin'] .glass { corner-shape: squircle; } }"]
  ])('passes %s', (css) => {
    expect(strays(css, 'made-up.css')).toEqual([])
    expect(offMac(css)).toBe('')
  })

  it.each([
    ['.app-backdrop { background: red; }', /“\.app-backdrop” isn’t behind/],
    ["html .app-backdrop { background: red; }", /isn’t behind/],
    ["body html[data-platform='darwin'] .x { color: red; }", /isn’t behind/],
    ["html[data-platform='win32'] .x { color: red; }", /isn’t behind/],
    // One selector of the list without it is enough to fail.
    ["html[data-platform='darwin'] .x, .y { color: red; }", /isn’t behind/],
    ['@media (prefers-contrast: more) { .glass { background: white; } }', /“\.glass” isn’t behind/],
    ["@starting-style { [role='tooltip'] { opacity: 0; } }", /isn’t behind/],
    ["html[data-platform='darwin'] { .x { color: red; } }", /nested in another rule/],
    ["@import './glass.css';", /@import isn’t allowed/],
    ["@layer components { html[data-platform='darwin'] .x { color: red; } }", /@layer isn’t allowed/],
    ["@keyframes rise { from { opacity: 0; } }", /@keyframes isn’t allowed/],
    ["@font-face { font-family: 'X'; }", /@font-face isn’t allowed/],
    ["@property --spring { syntax: '*'; inherits: true; }", /@property isn’t allowed/],
    ['@media (resolution >= 2dppx) { --hairline-width: 0.5px; }', /outside any rule/]
  ])('fails %s', (css, why) => {
    const problems = strays(css, 'made-up.css')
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

describe('mac.css, the Mac’s own look (block 9I)', () => {
  it('keeps every rule behind html[data-platform=\'darwin\'], so off a Mac it adds nothing', () => {
    expect(postcss.parse(sheet('mac.css')).nodes.some((node) => node.type === 'rule')).toBe(true)
    expect(strays(sheet('mac.css'), 'mac.css')).toEqual([])
    expect(offMac(sheet('mac.css'))).toBe('')
  })

  it('is imported by index.css straight after glass.css, and by nothing else', () => {
    const imports = (name: string): string[] => parsed(name).nodes.flatMap((node) => (node.type === 'atrule' && node.name === 'import' ? [node.params] : []))
    expect(imports('index.css')).toEqual(["'./fonts.css'", "'./glass.css'", "'./mac.css'", "'./print.css'"])
    for (const { name } of sheets) if (name !== 'index.css') expect(imports(name)).toEqual([])
  })
})

/** OKLab to sRGB (Björn Ottosson's matrices, which CSS Color 4 uses; a colour outside sRGB is clipped, as Chromium paints it). */
function fromOklab([L, a, b]: readonly number[]): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  const [r, g, bl] = linear.map((v) => {
    const c = Math.min(1, Math.max(0, v))
    return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
  })
  return [r, g, bl, 1]
}

/** A colour whose chroma is below this has no hue to speak of; blending, the other end's hue is used (CSS Color 4's missing hue). */
const GREY = 1e-4

/** The point `t` of the way from `x` to `y`, blended as `linear-gradient(… in oklch …)` blends: the shorter way round the hue circle. */
function mixOklch(x: Rgba, y: Rgba, t: number): Rgba {
  const [L1, C1, h1] = oklch(x)
  const [L2, C2, h2] = oklch(y)
  const from = C1 < GREY ? h2 : h1
  const to = C2 < GREY ? h1 : h2
  const turn = ((to - from + 540) % 360) - 180
  const h = ((from + turn * t) * Math.PI) / 180
  const C = C1 + (C2 - C1) * t
  return fromOklab([L1 + (L2 - L1) * t, C * Math.cos(h), C * Math.sin(h)])
}

type Reading = 'text' | 'textMuted' | 'textFaint' | 'success' | 'warning' | 'danger' | 'info'
const TONES = ['success', 'warning', 'danger', 'info'] as const

/**
 * The lowest contrast each kind of text has, at one glass level, on every layer laid over `field` (each point of the
 * colour field, and each with either glow over it at full strength), as the palette checks lay them
 * (tests/shared/design/palette-checks.ts): text tiers on a panel, a card on it, a well and an accent tint; status words
 * on a panel, a card and their own soft tint.
 */
function lowest(t: ModeTokens, k: number, field: readonly Rgba[]): Record<Reading, number> {
  const bases = [...field, ...field.map((b) => over(t.glowA, b)), ...field.map((b) => over(t.glowB, b))]
  const surface = bases.map((b) => over(scaleAlpha(t.surface, k), b))
  const raised = surface.map((b) => over(scaleAlpha(t.surfaceRaised, k), b))
  const both = [...surface, ...raised]
  const all = [...both, ...both.map((b) => over(t.surfaceSunken, b)), ...both.map((b) => over(t.accentSoft, b))]
  const min = (fg: string, bgs: readonly Rgba[]): number => Math.min(...bgs.map((bg) => contrast(fg, bg)))
  const out = { text: min(t.text, all), textMuted: min(t.textMuted, all), textFaint: min(t.textFaint, all) } as Record<Reading, number>
  for (const tone of TONES) out[tone] = min(t[tone], [...both, ...both.map((b) => over(t[`${tone}Soft`], b))])
  return out
}

/** The floors the palette checks hold every palette to (WCAG AA: 4.5 for text, 3 for the faint tier). */
const FLOOR: Record<Reading, number> = { text: 4.5, textMuted: 4.5, textFaint: 3, success: 4.5, warning: 4.5, danger: 4.5, info: 4.5 }

describe('P9.74: an HDR limit, smoother colour washes and better line endings', () => {
  const mac = parsed('mac.css')
  const glass = parsed('glass.css')

  it('draws an HDR picture no brighter than the page’s white, on a Mac', () => {
    const found: string[] = []
    for (const { name, css } of sheets) {
      postcss.parse(css).walkDecls('dynamic-range-limit', (decl) => {
        found.push(`${name}: ${(decl.parent as Rule).selector} → ${decl.value}`)
      })
    }
    expect(found).toEqual(["mac.css: html[data-platform='darwin'] → standard"])
  })

  it.each(['.app-backdrop', '.app-backdrop.backdrop-contained'])('blends %s in OKLCH and its glows in OKLab, from glass.css’s own stops', (selector) => {
    const base = declsOf(glass, selector).background
    const wash = declsOf(mac, `html[data-platform='darwin'] ${selector}`).background
    expect(base).toMatch(/^radial-gradient\(/)
    // Each gradient names its colour space, and is otherwise glass.css's, word for word.
    expect(wash.match(/radial-gradient\([^,]* in oklab,/g)).toHaveLength(2)
    expect(wash.match(/linear-gradient\(145deg in oklch,/g)).toHaveLength(1)
    expect(wash.replace(/ in ok(?:lab|lch),/g, ',')).toBe(base)
  })

  it('keeps every kind of text readable over the OKLCH colour field, nowhere worse than over its three stops', () => {
    // Only the field's blend changes: a glow fades to transparent with its colour held in any space (premultiplied), so the
    // glows over each point are as before. Every palette, Day and Night, at each glass level that lets the field show.
    const worst: string[] = []
    for (const id of PALETTE_IDS) {
      for (const mode of ['day', 'night'] as const) {
        const t = tokensFor(id, mode)
        const [from, via, to] = [t.backdropFrom, t.backdropVia, t.backdropTo].map((c) => parseColour(c))
        const field: Rgba[] = []
        for (let i = 0; i <= 40; i++) field.push(mixOklch(from, via, i / 40), mixOklch(via, to, i / 40))
        for (const [level, k] of Object.entries(GLASS_ALPHA)) {
          const atStops = lowest(t, k, [from, via, to])
          const onField = lowest(t, k, field)
          for (const reading of Object.keys(FLOOR) as Reading[]) {
            const at = `${id} ${mode} ${level} ${reading}`
            if (onField[reading] < FLOOR[reading]) worst.push(`${at}: ${onField[reading].toFixed(2)} is under ${FLOOR[reading]}`)
            if (onField[reading] < atStops[reading] - 1e-3) worst.push(`${at}: ${onField[reading].toFixed(3)} on the field, ${atStops[reading].toFixed(3)} at its stops`)
          }
        }
      }
    }
    expect(worst).toEqual([])
  })

  it('wraps body text so no paragraph ends on a lone word, headings still balanced', () => {
    expect(declsOf(mac, "html[data-platform='darwin'] body")).toEqual({ 'text-wrap': 'pretty' })
    expect(declsOf(parsed('index.css'), 'h1, h2, h3, h4')['text-wrap']).toBe('balance')
  })

  it('trims a button’s own label span to its capitals and baseline, but never one that truncates', () => {
    expect(declsOf(mac, "html[data-platform='darwin'] .btn > span:not(.truncate)")).toEqual({ 'text-box': 'trim-both cap alphabetic' })
    const trims: string[] = []
    mac.walkDecls(/^text-box/, (decl) => {
      trims.push((decl.parent as Rule).selector)
    })
    expect(trims).toEqual(["html[data-platform='darwin'] .btn > span:not(.truncate)"])
  })
})

/** The design system's own sources, as written: what the Mac sheet's selectors hang on. */
const SOURCES = import.meta.glob<string>(
  ['/src/renderer/src/components/ui/Dialog.tsx', '/src/renderer/src/components/ui/GlassButton.tsx', '/src/renderer/src/components/ui/GlassBadge.tsx', '/src/renderer/src/components/ui/tones.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true
  }
)
const source = (file: string): string => Object.entries(SOURCES).find(([path]) => path.endsWith(`/${file}`))?.[1] ?? ''

describe('P9.74a: half-point hairlines and squircle corners', () => {
  const glass = parsed('glass.css')

  it('sets --hairline-width only behind the darwin rule: half a point at 2x and up, then 1px under Increase Contrast', () => {
    const sets: string[] = []
    for (const { name, css } of sheets) {
      postcss.parse(css).walkDecls('--hairline-width', (decl) => {
        const rule = decl.parent as Rule
        sets.push(`${name}: ${darwinOnly(rule) ? 'darwin' : 'NOT DARWIN'} @media ${atRulesAround(decl).map((a) => a.params).join(' / ')} → ${decl.value}`)
      })
    }
    // In this order: at equal specificity the later wins, so Increase Contrast keeps 1px on a Retina screen too.
    expect(sets).toEqual(['mac.css: darwin @media (resolution >= 2dppx) → 0.5px', 'mac.css: darwin @media (prefers-contrast: more) → 1px'])
  })

  it('draws each glass layer’s edge at var(--hairline-width, 1px), which off a Mac is the 1px it was', () => {
    const reads: Record<string, string> = {}
    for (const { name, css } of sheets) {
      postcss.parse(css).walkDecls((decl) => {
        if (!decl.value.includes('--hairline-width')) return
        expect(decl.value.match(/var\([^)]*--hairline-width[^)]*\)/g)).toEqual(['var(--hairline-width, 1px)'])
        reads[`${name}: ${(decl.parent as Rule).selectors.join(', ')} ${decl.prop}`] = decl.value.replace('var(--hairline-width, 1px)', '1px')
      })
    }
    // With the variable unset, each reads its fallback: the border glass.css had before, word for word.
    expect(reads).toEqual({
      'glass.css: .glass, .glass-panel border': '1px solid var(--hairline)',
      'glass.css: .glass-raised border': '1px solid var(--hairline-strong)',
      'glass.css: .glass-sunken border': '1px solid var(--hairline)'
    })
    // A field's and a button's edge show where the control is, so they keep a whole point.
    expect(declsOf(glass, '.field-control').border).toBe('1px solid var(--hairline-strong)')
    expect(declsOf(glass, '.btn-secondary').border).toBe('1px solid var(--hairline-strong)')
  })

  it('gives panels, cards, buttons and dialogs squircle corners on a Mac, and nothing round', () => {
    const shapes: string[] = []
    for (const { name, css } of sheets) {
      postcss.parse(css).walkDecls(/^corner-/, (decl) => {
        shapes.push(`${name}: ${(decl.parent as Rule).selector} → ${decl.prop}: ${decl.value}`)
      })
    }
    expect(shapes).toEqual(["mac.css: html[data-platform='darwin'] :is(.glass, .glass-panel, .btn, [aria-modal='true']):not(.rounded-full) → corner-shape: squircle"])
    // What the selector hangs on: every GlassButton is a .btn, and a dialog's panel says it is modal.
    expect(source('GlassButton.tsx')).toMatch(/primary: 'btn btn-primary'/)
    expect(source('Dialog.tsx')).toContain('aria-modal="true"')
  })
})

/** Tailwind's config as written, for the keyframes the Mac's springs start from. */
const TAILWIND = Object.values(import.meta.glob<string>('/tailwind.config.ts', { query: '?raw', import: 'default', eager: true }))[0] ?? ''

/** The damped spring the Mac's motion follows (damping ratio 0.8, natural frequency 8.7 over the transition, time 0 to 1). */
function spring(t: number): number {
  const zeta = 0.8
  const omega = 8.7
  const damped = omega * Math.sqrt(1 - zeta * zeta)
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(damped * t) + ((zeta * omega) / damped) * Math.sin(damped * t))
}

/** A linear() easing's points as [time 0 to 1, progress]; a point with no position is the first (0) or the last (1). */
function linearPoints(easing: string): [number, number][] {
  const inner = /^linear\(([\s\S]*)\)$/.exec(easing.trim())?.[1] ?? ''
  const parts = inner.split(',').map((part) => part.trim().split(/\s+/))
  return parts.map(([value, at], i) => [at === undefined ? (i === 0 ? 0 : 1) : Number(at.replace('%', '')) / 100, Number(value)])
}

describe('P9.74b: spring motion for dialogs and a header that frosts only when content scrolls under', () => {
  const mac = parsed('mac.css')
  const MOVING = "html[data-platform='darwin']:not([data-motion='reduce'])"
  const springRule = declsOf(mac, MOVING)

  it('samples the spring closely enough: each point on the curve, and the straight lines between them within 1%', () => {
    const points = linearPoints(springRule['--spring'])
    expect(points[0]).toEqual([0, 0])
    expect(points[points.length - 1]).toEqual([1, 1])
    for (const [t, y] of points) expect(Math.abs(y - spring(t))).toBeLessThan(1e-3)
    let worst = 0
    for (let i = 0; i <= 1000; i++) {
      const t = i / 1000
      const k = points.findIndex(([at]) => at >= t)
      const [[t0, y0], [t1, y1]] = k <= 0 ? [points[0], points[0]] : [points[k - 1], points[k]]
      const y = t1 === t0 ? y1 : y0 + ((y1 - y0) * (t - t0)) / (t1 - t0)
      worst = Math.max(worst, Math.abs(y - spring(t)))
    }
    expect(worst).toBeLessThan(0.01)
    // Gentle: it overshoots, by under 2%, then settles.
    const peak = Math.max(...points.map(([, y]) => y))
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThan(1.02)
  })

  it('moves a dialog, a toast and a tooltip on the spring, from where Tailwind’s keyframes start them', () => {
    expect(declsOf(mac, `${MOVING} :is(.animate-dialog-in, .animate-toast-in, [role='tooltip'].animate-fade-in)`)).toEqual({
      animation: 'none',
      transition: 'opacity 160ms ease-out allow-discrete, translate 420ms var(--spring) allow-discrete, scale 420ms var(--spring) allow-discrete'
    })
    const starts: Record<string, Record<string, string>> = {}
    mac.walkAtRules('starting-style', (atRule) => {
      atRule.walkRules((rule) => {
        starts[rule.selector] = Object.fromEntries(rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : [])))
      })
    })
    const from = (name: string): RegExpExecArray | null => new RegExp(`'${name}': \\{ from: \\{ opacity: '0', transform: 'translateY\\((\\d+)px\\) scale\\(([\\d.]+)\\)' \\}`).exec(TAILWIND)
    const dialog = from('dialog-in')
    const toast = from('toast-in')
    expect(dialog && toast).toBeTruthy()
    expect(starts).toEqual({
      [`${MOVING} .animate-dialog-in`]: { opacity: '0', translate: `0 ${dialog?.[1]}px`, scale: dialog?.[2] },
      [`${MOVING} .animate-toast-in`]: { opacity: '0', translate: `0 ${toast?.[1]}px`, scale: toast?.[2] },
      [`${MOVING} [role='tooltip'].animate-fade-in`]: { opacity: '0', scale: '0.96' }
    })
    // Only translate, scale and opacity move: the tooltip keeps its own centring transform.
    mac.walkDecls('transform', (decl) => {
      throw new Error(`mac.css sets transform in “${(decl.parent as Rule).selector}”`)
    })
  })

  it('frosts a sticky header only once rows are under it, with glass.css’s own fill and blur', () => {
    const CLEAR = "html[data-platform='darwin']:not([data-motion='reduce'], [data-transparency='reduce']) .glass-header"
    expect(declsOf(mac, CLEAR)).toEqual({ 'container-type': 'scroll-state', 'background-color': 'transparent', '-webkit-backdrop-filter': 'none', 'backdrop-filter': 'none' })
    const frosts: Rule[] = []
    mac.walkRules(`${CLEAR}::before`, (rule) => {
      frosts.push(rule)
    })
    expect(frosts).toHaveLength(1)
    expect(atRulesAround(frosts[0]).map((a) => `@${a.name} ${a.params}`)[0]).toBe('@container scroll-state(stuck: top)')
    const base = declsOf(parsed('glass.css'), '.glass-header')
    expect(declsOf(mac, `${CLEAR}::before`)).toEqual({
      content: "''",
      position: 'absolute',
      inset: '0',
      'z-index': '-1',
      'background-color': base['background-color'],
      '-webkit-backdrop-filter': base['-webkit-backdrop-filter'],
      'backdrop-filter': base['backdrop-filter']
    })
  })

  it('does none of it under reduced motion, the computer’s or the app’s', () => {
    const moving: string[] = []
    mac.walkRules((rule) => {
      // What moves or changes as the page scrolls: the springs, their starting points, and the header's scroll state.
      const motion = /--spring|transition|animation|translate|scale|container-type/.test(rule.toString())
      const inStart = atRulesAround(rule).some((a) => a.name === 'starting-style' || a.name === 'container')
      if (!motion && !inStart) return
      const media = atRulesAround(rule).filter((a) => a.name === 'media').map((a) => a.params)
      // On a Mac whose app setting isn't Reduce motion (the :not list may name more), and when the computer asks for none either.
      const ok = media.some((params) => params.includes('(prefers-reduced-motion: no-preference)')) && /^html\[data-platform='darwin'\]:not\(\[data-motion='reduce'\][,)]/.test(rule.selector)
      moving.push(`${ok ? 'off under reduced motion' : 'RUNS UNDER REDUCED MOTION'}: ${rule.selector}`)
    })
    // Seven from P9.74b, and the cross-fade between screens (P9.74v).
    expect(moving.length).toBe(8)
    expect(moving.filter((line) => !line.startsWith('off under reduced motion'))).toEqual([])
  })
})

/** sRGB to OKLab, the space color-mix(in oklab, …) blends in. */
function toOklab(colour: Rgba): [number, number, number] {
  const [L, C, h] = oklch(colour)
  return [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)]
}

describe('P9.74c: Increase Contrast on the Mac', () => {
  const mac = parsed('mac.css')
  const CONTRAST = '(prefers-contrast: more)'
  /** The declarations of the darwin rule `selector` inside @media (prefers-contrast: more). */
  const whenMore = (selector: string): Record<string, string> => {
    const found: Record<string, string> = {}
    mac.walkRules((rule) => {
      if (rule.selectors.join(', ') !== selector || !atRulesAround(rule).some((a) => a.name === 'media' && a.params === CONTRAST)) return
      for (const node of rule.nodes) if (node.type === 'decl') found[node.prop] = node.value
    })
    return found
  }
  const D = "html[data-platform='darwin']"

  it('lays the glass in the solid surfaces Reduce transparency uses, with no blur and no sheen, a tone’s tint kept', () => {
    const none = { '-webkit-backdrop-filter': 'none', 'backdrop-filter': 'none' }
    expect(whenMore(`${D} :is(.glass, .glass-panel)`)).toEqual({ 'background-color': 'rgb(var(--solid-surface))', 'background-image': 'linear-gradient(var(--tint), var(--tint))', ...none })
    expect(whenMore(`${D} :is(.glass-panel, .glass, .glass-raised) .glass`)).toEqual({ 'background-color': 'rgb(var(--solid-raised))' })
    expect(whenMore(`${D} .glass-raised`)).toEqual({ 'background-color': 'rgb(var(--solid-raised))', 'background-image': 'none', ...none })
    expect(whenMore(`${D} .glass-header`)).toEqual({ 'background-color': 'rgb(var(--solid-raised))', ...none })
    // The header that frosts on scrolling stays out of it.
    const header: string[] = []
    mac.walkRules(/\.glass-header/, (rule) => {
      header.push(atRulesAround(rule).filter((a) => a.name === 'media').map((a) => a.params).join(' / '))
    })
    expect(header).toEqual([
      '(prefers-reduced-motion: no-preference) and (not (prefers-contrast: more))',
      '(prefers-reduced-motion: no-preference) and (not (prefers-contrast: more))',
      CONTRAST
    ])
  })

  it('draws every edge in the stronger hairline, at a whole point', () => {
    const strong = declsOf(parsed('index.css'), ':root, [data-theme-scope]')['--hairline-strong']
    expect(strong).toBe('rgb(var(--border-strong) / var(--border-strong-alpha))')
    expect(whenMore(`${D}, ${D} [data-theme-scope]`)).toEqual({ '--hairline': strong })
    expect(whenMore(D)).toEqual({ '--hairline-width': '1px' })
  })

  it('moves each status word towards the text colour: more contrast than before on every surface, and at least AA', () => {
    const MIX = /^color-mix\(in oklab, rgb\(var\(--(\w+)\)\) (\d+)%, rgb\(var\(--text\)\)\)$/
    const shares: Record<string, number> = {}
    for (const tone of TONES) {
      const m = MIX.exec(whenMore(`${D} .text-${tone}`).color ?? '')
      expect(m?.[1]).toBe(tone)
      shares[tone] = Number(m?.[2]) / 100
    }
    const problems: string[] = []
    let gain = Infinity
    for (const id of PALETTE_IDS) {
      for (const mode of ['day', 'night'] as const) {
        const t = tokensFor(id, mode)
        const text = toOklab(parseColour(t.text))
        const solids = [t.solid.surface, t.solid.surfaceRaised, t.solid.surfaceSunken].map((c) => parseColour(c))
        for (const tone of TONES) {
          const own = toOklab(parseColour(t[tone]))
          const k = shares[tone]
          const mixed = fromOklab(own.map((v, i) => v * k + text[i] * (1 - k)))
          // Darker in Day, lighter in Night: towards the text, away from the surface.
          if (mode === 'day' ? contrast(mixed, '#000000') >= contrast(t[tone], '#000000') : contrast(mixed, '#ffffff') >= contrast(t[tone], '#ffffff')) {
            problems.push(`${id} ${mode} ${tone}: not ${mode === 'day' ? 'darker' : 'lighter'}`)
          }
          for (const bg of [...solids, ...solids.map((s) => over(t[`${tone}Soft`], s))]) {
            const now = contrast(mixed, bg)
            gain = Math.min(gain, now - contrast(t[tone], bg))
            if (now < 4.5) problems.push(`${id} ${mode} ${tone}: ${now.toFixed(2)} on ${bg.map((v) => Math.round(v)).join(' ')}`)
          }
        }
        // The other text, on the now opaque glass.
        for (const [name, colour] of [['text', t.text], ['textMuted', t.textMuted]] as const) {
          for (const bg of solids) if (contrast(colour, bg) < 4.5) problems.push(`${id} ${mode} ${name}: ${contrast(colour, bg).toFixed(2)}`)
        }
      }
    }
    expect(problems).toEqual([])
    expect(gain).toBeGreaterThan(0.5)
  })
})

describe('P9.74f: status shapes under Differentiate Without Colour', () => {
  const mac = parsed('mac.css')
  const ON = "html[data-platform='darwin'][data-differentiate='true']"
  const WARNING = `${ON} .text-warning:not(.rounded-full)`
  const DANGER = `${ON} .text-danger:not(.rounded-full)`
  const chipDot = (tone: string): string => `${ON} .bg-${tone}-soft.rounded-full > .bg-${tone}.rounded-full:first-child`

  it('reads data-differentiate only in mac.css, on html beside the darwin mark, only when it is true, and in every mode', () => {
    const reads: string[] = []
    for (const { name, css } of sheets) {
      postcss.parse(css).walkRules((rule) => {
        for (const selector of rule.selectors) {
          if (!/data-differentiate/.test(selector)) continue
          const where = atRulesAround(rule).map((a) => `@${a.name} ${a.params}`)
          reads.push(`${name}: ${selector.startsWith(`${ON} `) ? 'on html' : selector}${where.length ? ` inside ${where.join(' / ')}` : ''}`)
        }
      })
    }
    // The two underlines, the four dots and the four glyphs; none inside an at-rule, so they hold under Increase Contrast and in Day and Night alike.
    expect(reads).toEqual(Array<string>(10).fill('mac.css: on html'))
  })

  it('underlines a warning word and double-underlines a danger word, but not a chip’s label', () => {
    const line = (style: string): Record<string, string> => ({
      'text-decoration-line': 'underline',
      'text-decoration-style': style,
      'text-decoration-thickness': 'from-font',
      'text-underline-offset': '0.15em'
    })
    expect(declsOf(mac, WARNING)).toEqual(line('solid'))
    expect(declsOf(mac, DANGER)).toEqual(line('double'))
    // Nothing else in mac.css draws a line under text.
    const lines = new Set<string>()
    mac.walkDecls(/^text-(?:decoration|underline)/, (decl) => {
      lines.add((decl.parent as Rule).selector)
    })
    expect([...lines]).toEqual([WARNING, DANGER])
  })

  it('turns a status chip’s dot into its tone’s glyph, a different one for each tone', () => {
    expect(declsOf(mac, TONES.map(chipDot).join(', '))).toEqual({ width: 'auto', height: 'auto', 'background-color': 'transparent', 'font-weight': '700' })
    const glyphs = Object.fromEntries(TONES.map((tone) => [tone, declsOf(mac, `${chipDot(tone)}::before`)]))
    expect(glyphs).toEqual({ success: { content: "'\\2713'" }, warning: { content: "'!'" }, danger: { content: "'\\2715'" }, info: { content: "'i'" } })
    // What the selectors hang on: a status chip is GlassBadge, a round pill in its tone's soft tint and text colour, and its
    // dot is a round mark in the tone, its first child; DOT_TONE is used nowhere else.
    const badge = source('GlassBadge.tsx')
    expect(badge).toMatch(/'inline-flex [^']*\brounded-full border\b[^']*'/)
    expect(badge).toMatch(/SOFT_TONE\[tone\],/)
    expect(badge).toMatch(/\{\.\.\.rest\}\s*>\s*\{dot && <span className=\{cx\('shrink-0 rounded-full', [^\n]*DOT_TONE\[tone\]\)\} aria-hidden \/>\}/)
    const tones = source('tones.ts')
    const block = (name: string): string => new RegExp(`export const ${name}[^{]*\\{([^}]*)\\}`).exec(tones)?.[1] ?? ''
    for (const tone of TONES) {
      expect(block('SOFT_TONE')).toContain(`${tone}: 'bg-${tone}-soft text-${tone} border-${tone}/25'`)
      expect(block('DOT_TONE')).toContain(`${tone}: 'bg-${tone}'`)
    }
  })

  it('sets no colour of its own: each shape is drawn in its word’s colour (currentColor)', () => {
    const colours: string[] = []
    mac.walkRules(/data-differentiate/, (rule) => {
      rule.walkDecls(/colou?r|^fill$|^stroke$|^background$/, (decl) => {
        colours.push(`${decl.prop}: ${decl.value}`)
      })
    })
    // The dot gives up its fill; nothing else names a colour.
    expect(colours).toEqual(['background-color: transparent'])
  })

  it('keeps every shape at AA or better wherever its word is drawn: on glass at every level, on the solid surfaces, and under Increase Contrast', () => {
    const MIX = /^color-mix\(in oklab, rgb\(var\(--(\w+)\)\) (\d+)%, rgb\(var\(--text\)\)\)$/
    const shares: Record<string, number> = {}
    mac.walkRules((rule) => {
      if (!atRulesAround(rule).some((a) => a.name === 'media' && a.params === '(prefers-contrast: more)')) return
      rule.walkDecls('color', (decl) => {
        const m = MIX.exec(decl.value)
        if (m) shares[m[1]] = Number(m[2]) / 100
      })
    })
    expect(Object.keys(shares).sort()).toEqual([...TONES].sort())
    const problems: string[] = []
    let lowestSeen = Infinity
    const check = (at: string, ratio: number): void => {
      lowestSeen = Math.min(lowestSeen, ratio)
      if (ratio < 4.5) problems.push(`${at}: ${ratio.toFixed(2)}`)
    }
    for (const id of PALETTE_IDS) {
      for (const mode of ['day', 'night'] as const) {
        const t = tokensFor(id, mode)
        const [from, via, to] = [t.backdropFrom, t.backdropVia, t.backdropTo].map((c) => parseColour(c))
        const field: Rgba[] = [from, via, to]
        for (let i = 1; i < 40; i++) field.push(mixOklch(from, via, i / 40), mixOklch(via, to, i / 40))
        // On glass: the word on a panel, a card and its own soft tint over each (the chip), at every glass level.
        for (const [level, k] of Object.entries(GLASS_ALPHA)) {
          const seen = lowest(t, k, field)
          for (const tone of TONES) check(`${id} ${mode} ${level} ${tone}`, seen[tone])
        }
        // On the solid surfaces (Reduce transparency), and under Increase Contrast, whose words are mixed towards the text.
        const text = toOklab(parseColour(t.text))
        const solids = [t.solid.surface, t.solid.surfaceRaised, t.solid.surfaceSunken].map((c) => parseColour(c))
        for (const tone of TONES) {
          const own = toOklab(parseColour(t[tone]))
          const mixed = fromOklab(own.map((v, i) => v * shares[tone] + text[i] * (1 - shares[tone])))
          for (const bg of [...solids, ...solids.map((s) => over(t[`${tone}Soft`], s))]) {
            check(`${id} ${mode} solid ${tone}`, contrast(t[tone], bg))
            check(`${id} ${mode} increase-contrast ${tone}`, contrast(mixed, bg))
          }
        }
      }
    }
    expect(problems).toEqual([])
    expect(lowestSeen).toBeGreaterThanOrEqual(4.5)
  })
})

describe('P9.74v: the cross-fade between screens on the Mac', () => {
  const mac = parsed('mac.css')
  const ROUTER = import.meta.glob<string>('/src/renderer/src/stores/router.ts', { query: '?raw', import: 'default', eager: true })
  const SCREEN = "html[data-platform='darwin']:not([data-motion='reduce']):active-view-transition-type(route)"
  const crossFades = (): Rule[] => {
    const found: Rule[] = []
    mac.walkRules((rule) => {
      if (/view-transition/.test(rule.selector)) found.push(rule)
    })
    return found
  }

  it('times the router’s transition, typed route, at 180 ms on a Mac, off under reduced motion', () => {
    const rules = crossFades()
    expect(rules.map((rule) => rule.selectors)).toEqual([[`${SCREEN}::view-transition-old(root)`, `${SCREEN}::view-transition-new(root)`]])
    expect(rules[0].nodes.flatMap((node) => (node.type === 'decl' ? [`${node.prop}: ${node.value}`] : []))).toEqual(['animation-duration: 180ms'])
    expect(atRulesAround(rules[0]).map((a) => `@${a.name} ${a.params}`)).toEqual(['@media (prefers-reduced-motion: no-preference)'])
    expect(darwinOnly(rules[0])).toBe(true)
    // The type is the one the router starts its transitions with (P9.74j).
    expect(Object.values(ROUTER)[0]).toContain("types: ['route']")
  })

  it('leaves the theme’s 240 ms cross-fade in index.css as it was', () => {
    const index = parsed('index.css')
    const theme: Record<string, string>[] = []
    index.walkRules((rule) => {
      if (rule.selector.includes('view-transition')) theme.push(Object.fromEntries(rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : []))))
    })
    expect(theme).toEqual([{ 'animation-duration': '240ms', 'animation-timing-function': 'cubic-bezier(0.2, 0.8, 0.2, 1)' }])
  })

  it('adds nothing a page off a Mac can match', () => {
    expect(offMac(RAW['/src/renderer/src/styles/mac.css'] ?? '')).toBe('')
    expect(strays(RAW['/src/renderer/src/styles/mac.css'] ?? '', 'mac.css')).toEqual([])
  })
})
