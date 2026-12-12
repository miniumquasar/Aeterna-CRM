# 03 — UI Specification (Design System)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** branch `docs/spec-driven-baseline`, code as at `8a01ebf` (the branch head `50457fa` adds only the numbered documents under `docs/`), when the last recorded pass was **19, on `17f12eb`**; later passes are in `docs/PASSES.md`. Sections that follow later code: §2.4 after P3.94n, §6 after P3.94q, §7.3's `StatTile` row after P3.94g, and GAP-UI-16 and GAP-UI-17 as at the head of `fix/screens-from-pass-40` (P3.94s, 22 Nov 2026) · **Owner:** the *design* domain (`docs/DOMAINS.md`, "design — theme, design system, shell")

> **How this document relates to the others.** This is the third of the numbered specification set (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It was written by reading the code: every statement of current behaviour cites the file it comes from. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and who owns what) remain the detailed references.** The palette study (`docs/design/PALETTES.md`, `palettes.json`, `validate.py`, `validation.txt`) remains the source of the colour values and their rationale; this document records how the code applies them. Where this document and the code disagree, the code describes what happens today and this document describes what is required.

## Status markers used throughout

| Marker | Meaning |
|---|---|
| **Current** | The code does this today. A path (and line where useful) says where. |
| **Target** | Required for production but not built, or not yet proven. |
| **GAP-UI-nn** | The code falls short of a production standard, is inconsistent with itself, or disagrees with a shipped document. Each is listed again in §10. |

All paths below are relative to the repository root. `ui/` means `src/renderer/src/components/ui/`.

---

## 1. Scope, users and principles

### 1.1 Who the interface is for

| Persona | Source | What the design system must serve |
|---|---|---|
| Partners, managers and staff at small UK accounting practices | `src/shared/domain/roles.ts` (roles), `ROLE_LABELS` shown in the sidebar footer (`components/layout/Sidebar.tsx`) | Full working days in one window: dense tables, long review sessions, Day and Night, modest office PCs and remote-desktop sessions (Lite effects) |
| Bitopi Services Limited, the vendor who issues licences | `tools/licence-generator/`; licence UI in `components/licence/` | Licence status, key entry and read-only explanations are part of the shell (banner, `WriteButton`, `ReadOnlyNote`) |

The vendor's legal name is not recorded in the code (`src/shared/product.ts` says `Bitopi`); see `docs/01_PRD.md` GAP-01.

### 1.2 Design principles (from the palette study, applied by the code)

| Principle | Where it comes from | How the code enforces it |
|---|---|---|
| The accent means action and selection only | `PALETTES.md` §2.1 | Semantic hues are re-tuned per palette away from the accent (`palettes.json`); `validate.py` checks accent vs each semantic colour ΔE2000 ≥ 10 |
| Calm across a ten-hour day; nothing moves unless the user does something | `PALETTES.md` §2.2 | Static glows (`styles/glass.css` `.app-backdrop`); one orchestrated moment: stat tiles count up once per session (`lib/design/countUp.ts`) |
| Ink that photocopies | `PALETTES.md` §2.3 | Print always uses Day tokens with opaque surfaces and `accentActive` as ink (`src/shared/theme/variables.ts` `printVariables`, `src/renderer/src/theme/apply.ts`) |
| No traffic-light overload | `PALETTES.md` §2.4 | Status is a dot plus a word in a soft pill (`ui/GlassBadge.tsx`); negatives in brackets, not red (`ui/Amount.tsx`); `GlassTable` exposes no per-row colour prop (`ui/GlassTable.tsx`) |
| Measured, not eyeballed | `PALETTES.md` §2.5 | `docs/design/validate.py` (`PALETTES.md` line 7 says 920 checks; the summary table in `validation.txt` totals 1,024, i.e. 64 per palette and mode — the two figures disagree and the count is unverified), `tests/shared/design/palettes.test.ts`, `tests/shared/design/combinations.test.ts` |
| Screens use the design system and nothing else for surfaces and controls | `ui/index.ts` header; `docs/ARCHITECTURE.md` "The design system" | Convention and review; not lint-enforced (see GAP-UI-11) |

### 1.3 Files that make up the design system

| Layer | Files |
|---|---|
| Theme data (shared by main and renderer) | `src/shared/theme/palettes.ts`, `appearance.ts`, `variables.ts`, `colour.ts` |
| Theme application (renderer) | `src/renderer/src/theme/ThemeProvider.tsx`, `apply.ts`, `ThemeScope.tsx`, `context.ts`, `motion.ts`, `storage.ts`; *(10 Dec 2026, P9.67c)* `full-screen.ts` (a Mac's full screen marked on `<html>`, §2.1 step 4) |
| Theme persistence and window colours (main) | `src/main/ipc/appearance.ts` (`appearance.get`, `appearance.set`, event `appearance.osChanged`), `src/main/preferences/appearance.ts`, `src/main/app/window.ts` |
| Styles | `src/renderer/src/styles/index.css` (fallback tokens, effects, density, base), `glass.css` (surfaces, buttons, fields, forced colours), `fonts.css`, `print.css` |
| Tailwind | `tailwind.config.ts` |
| Fonts | `src/renderer/src/assets/fonts/` (`InterVariable-latin.woff2`, `SourceSerif4Variable-latin.woff2`, both OFL texts, `SOURCES.txt`) |
| Components | `ui/` (exported from `ui/index.ts`), `components/layout/`, `components/licence/`, `components/session/`, `components/system/`, `components/notifications/`, `components/recovery/` |
| Review surface | `src/renderer/src/screens/system/DesignGallery.tsx` (route `design`, `devOnly: true`, `src/renderer/src/navigation/routes.ts:133`) |
| Tests | `tests/shared/design/palettes.test.ts`, `combinations.test.ts`, `theme.test.ts`, `palette-checks.ts`; `tests/renderer/design/components.test.tsx`, `shell.test.tsx`; `tests/renderer/ui.test.tsx` |

---

## 2. Colour

### 2.1 How a theme reaches the screen

1. **Data.** `src/shared/theme/palettes.ts` holds `PALETTE_STUDY`: eight palettes, each with `day` and `night` sets of the study's 35 tokens, "exactly as docs/design/palettes.json gives them" (file header). A test checks the two agree (`tests/shared/design/palettes.test.ts`). At the time of writing all 824 colour values in `palettes.ts` match `palettes.json` in order.
2. **Derived values.** `modeTokens()` (`palettes.ts:809`) adds `scheme` (`light` | `dark`), `window` (= `backdropVia`), `solid` (opaque surfaces from `solidSurfaces()`, source-over flattened over `backdropVia`), `backdrop`, `glow`, the alphas, and aliases `textSubtle` (= `textFaint`), `onAccent` (= `accentFg`), `accentText` (= `focus`).
3. **CSS variables.** `themeVariables(tokens, { effects, reduceTransparency })` (`variables.ts`) writes every colour as `R G B` channels (so Tailwind opacity modifiers work) plus a `-alpha` variable for translucent tokens, applying the glass level (§3.3).
4. **Application.** `applyTheme()` (`src/renderer/src/theme/apply.ts`) sets the variables and these data attributes on `<html>`: `data-mode` (`day` | `night`), `data-palette`, `data-scheme` (`light` | `dark`), `data-effects`, `data-density`, `data-motion` (`full` | `reduce`), `data-transparency` (`full` | `reduce`), `data-theme="on"`; and sets `color-scheme`. It also writes a `<style id="aeterna-print-theme" media="print">` carrying the Day print variables marked `!important`. *(10 Dec 2026, P9.67c, OD-132)* Two attributes on `<html>` are not `applyTheme`'s. `data-platform` is the main process's own platform (`win32`, `darwin`, `linux`), set once by `main.tsx` from `appInfo().platform`. `data-fullscreen="true"` is there only on a Mac and only while the window is in macOS full screen: `markFullScreen()` (`theme/full-screen.ts`), which `main.tsx` calls on the next line, listens for `window.fullScreenChanged` (04_TRD §5.5, §9.8) when `data-platform` is `darwin`, sets the attribute when the event says on and removes it when it says off; the main process sends the state again after every load, so a reloaded page is marked too. On Windows and Linux it listens for nothing, so the attribute never appears (`tests/renderer/design/full-screen.test.tsx`). A style may read either attribute only as §11's Mac rule says. *(12 Dec 2026, pass 359, C3-RC3-RC-3)* `data-presenting` is set on `<html>` on a Mac only, while presenting mode is on (session-only, never saved; `lib/presenting.ts`, P9.74k; the title bar's toggle or ⇧⌘P, P9.74l, or the offer a toast makes when a second display is plugged in). `styles/mac.css` then blurs, on screen only, whatever carries `data-private`, unless it sits inside (or itself carries) `data-presenting-show`. Marked `data-private` on a Mac: the bell's span in the title bar and its open panel's subtitle and list (P9.74l, P9.74z), every Go to… result but a screen's (P9.74m), and every GlassTable body row (P9.74m). Marked `data-presenting-show`: the client file's `display: contents` wrapper (P9.74n). A dialog opened from the client file draws outside that wrapper, so its private rows are blurred too (P9.74n's known limit; P9.74za and P9.74zb wait for room in the entry chunk's budget). It hides; it does not protect. Off a Mac none of these attributes is set. *(11 Dec 2026, pass 359, C1-RC1-R1)* `applyTheme` also sets `data-differentiate="true"`, on a Mac only, while the Mac's Accessibility setting Differentiate Without Colour is on (appearance.get's `mac` block, P9.74d and P9.74e, kept current at each sign-in by P9.74w); `styles/mac.css`'s status shapes key off it (P9.74f). Off a Mac it is never set or removed (`tests/renderer/design/mac-contrast.test.tsx`).
5. **Tailwind** reads only those variables (§2.4).
6. **First paint.** `index.html` starts with `data-mode="night" data-palette="burgundy"`; `styles/index.css` `:root` holds Burgundy Night Balanced values as a fallback; `<html>` stays transparent until `data-theme` is set, so the window's own background (set by main from the saved theme, `src/main/app/window.ts`, `windowColours()`) shows and nothing flashes. The renderer caches preferences in `localStorage` key `aeterna.appearance` (`theme/storage.ts`); the database copy wins once read.
7. **Scoped themes.** `<ThemeScope palette mode effects>` (`theme/ThemeScope.tsx`) sets another palette's variables on a wrapper with `data-theme-scope`, `data-mode`, `data-scheme`, `data-palette`, for the Settings → Appearance previews and the design gallery. Rule in its header: never use `dark:` classes inside a scope.
8. **The Display P3 status colours, on a Mac only (Current, P9.68a, 11 Dec 2026).** `wideColours(root)` (`apply.ts`) is true only when `<html>` carries `data-platform='darwin'` (set by `main.tsx` from `appInfo().platform`). Then `applyTheme()` also sets `--success-p3`, `--warning-p3`, `--danger-p3` and `--info-p3` (`wideVariables()`, §2.2) on `<html>`, and every `ThemeScope` sets its own palette's (or `initial`), so a preview never inherits the page's. `main.tsx`'s first `applyTheme()` runs before `data-platform` is set, so it carries none; `ThemeProvider`'s layout effect applies the theme again before React's first paint, with them. Off a Mac the inline style on `<html>` and on a scope is exactly `themeVariables()`'s properties and `color-scheme` (`tests/renderer/design/wide-gamut.test.tsx`).

### 2.2 The token set and its CSS variables

Every token below exists for every palette in both modes. "TW" is the Tailwind colour name (§2.4).

| Study token | Meaning (`palettes.ts` `StudyTokens`) | CSS variable(s) (`variables.ts`) | TW |
|---|---|---|---|
| `backdropFrom`, `backdropVia`, `backdropTo` | The 145° backdrop gradient: top left, middle, bottom right | `--backdrop-1`, `--backdrop-2`, `--backdrop-3`; `--window` (= `backdropVia`) | `window` |
| `glowA`, `glowB` | Two blurred ambient glows: top left, bottom centre | `--glow-1`, `--glow-1-alpha`, `--glow-2`, `--glow-2-alpha` | — |
| `surface` | L1 glass (panels) | `--surface`, `--surface-alpha` (scaled by effects level) | — (TW `surface` is the opaque `--solid-surface`) |
| `surfaceRaised` | L2 glass on L1 (cards) | `--surface-raised`, `--surface-raised-alpha` | — (TW `surface-raised` is `--solid-raised`) |
| `surfaceSunken` | Wells: inputs, tracks | `--surface-sunken`, `--surface-sunken-alpha` | — (TW `surface-sunken` is `--solid-sunken`) |
| `border` | Hairline on every glass layer | `--border`, `--border-alpha` (becomes `borderStrong` under Reduce transparency) | `line` |
| `borderStrong` | Inputs; Reduce transparency | `--border-strong`, `--border-strong-alpha` | `line-strong` |
| `highlight` | 1px inner highlight on a surface's top edge | `--highlight`, `--highlight-alpha` | `highlight` |
| `shadow` | Colour and strength of depth shadows | `--shadow`, `--shadow-alpha` | `shadow` |
| `text` | Body text (≥ 7:1 target) | `--text` | `fg` |
| `textMuted` | Secondary text (≥ 4.5:1) | `--text-muted` | `fg-muted` |
| `textFaint` | Non-essential text only (≥ 3:1) | `--text-subtle`, `--text-faint` | `fg-subtle`, `fg-faint` |
| `accent` | Brand fill: primary actions, selection | `--accent` | `accent` |
| `accentHover`, `accentActive` | Hover and pressed steps | `--accent-hover`, `--accent-active` | `accent-hover`, `accent-active` |
| `accentFg` | Text on the accent | `--on-accent`, `--accent-fg` | `accent-fg` |
| `accentSoft` | Selection tint | `--accent-soft`, `--accent-soft-alpha` | `accent-soft` (translucent) |
| `accent2` | Quiet second highlight (≥ 3:1 as a graphic) | `--accent-2` | `accent2` |
| `accentGradientFrom`, `accentGradientTo` | Primary button and swatch gradient ends | `--accent-gradient-from`, `--accent-gradient-to` | `accent-from`, `accent-to` |
| `focus` | Focus ring; also the accent as text on glass (≥ 4.5:1) | `--focus`, `--accent-text` | `focus`, `accent-text` |
| `success`, `warning`, `danger`, `info` | Semantic colours, readable as text (≥ 4.5:1) | `--success` … `--info` | `success` … `info` |
| `successSoft` … `infoSoft` | Their pill tints | `--success-soft`, `--success-soft-alpha` … | `success-soft` … (translucent) |
| `chart[0..7]` | Eight categorical colours | `--chart-1` … `--chart-8` | `chart-1` … `chart-8` |
| `chartSequential[0..4]` | Five steps of the accent hue | `--chart-seq-1` … `--chart-seq-5` | `seq-1` … `seq-5` |
| `chartDiverging[0..4]` | Cool pole, inner cool, grey midpoint, inner warm, warm pole | `--chart-div-1` … `--chart-div-5` | `div-1` … `div-5` |
| (derived) `solid.surface`, `solid.surfaceRaised`, `solid.surfaceSunken`, `solid.selected` | Glass layers made opaque | `--solid-surface`, `--solid-raised`, `--solid-sunken`, `--solid-selected` | `surface`, `surface-raised`, `surface-sunken`, `surface-selected` |

**Rule (current, `docs/BUILDING.md` "Domain-specific hooks", design; the `variables.ts` header itself does not state it):** the CSS variable names in `variables.ts` are a stable contract. `ModeTokens` may be extended only if every use is updated.

**The wide-gamut layer (Current, P9.68, 11 Dec 2026).** `src/shared/theme/wide-gamut.ts` holds `WIDE_P3`, a frozen table from a status tone's sRGB `#rrggbb` to a `color(display-p3 r g b)` (28 colours over the eight palettes), and `wideVariables(tokens)`, which gives `--success-p3`, `--warning-p3`, `--danger-p3` and `--info-p3`: the table's colour, or `initial` where the tone doesn't lift (so `var()` falls back to the sRGB colour and a preview never inherits another palette's value). Only the four status tones are covered; the accent, the focus ring, the charts and every tint stay sRGB. `variables.ts` (`themeVariables`, `printVariables`) doesn't read it, so its output is the same on every platform; the renderer adds the four variables on a Mac only (P9.68a), and the styles use them only on a wide-gamut Mac display (P9.68b, P9.68c).

### 2.3 Variables built from the tokens

Declared on `:root` and on every `[data-theme-scope]` so previews take their own palette (`styles/index.css`, `styles/glass.css`).

| Variable | Value | Source |
|---|---|---|
| `--elev-1` | `0 1px 2px` shadow at 0.4 × `--shadow-alpha` | `index.css` |
| `--elev-2` | `0 12px 32px -12px` shadow | `index.css` |
| `--elev-3` | `0 32px 64px -24px` shadow (Full only, via `--glass-depth`) | `index.css` |
| `--elev-pop` | `0 24px 64px -20px` shadow at 2 × alpha, capped at 1 | `index.css` |
| `--glass-depth` | Balanced: `elev-1, elev-2`; Full: `elev-1, elev-2, elev-3`; Lite and Reduce transparency: `elev-2` | `index.css` |
| `--inner-highlight` | `inset 0 1px 0 0` in `--highlight` | `index.css` |
| `--hairline`, `--hairline-strong` | `--border` / `--border-strong` at their own alpha | `index.css` |
| `--scrim` | `--shadow` at 0.3 (Day), 0.5 (`[data-scheme='dark']`) | `index.css` |
| `--sheen`, `--sheen-colour` | Specular gradient strength: 0, or Full 0.1 (light) / 0.06 (dark); colour white | `index.css` |
| `--glass-blur`, `--glass-blur-pop`, `--glass-saturate`, `--grain-opacity` | Per effects level (§3.3) | `index.css` |
| `--titlebar-height` | `40px` (matches `TITLE_BAR_HEIGHT = 40`, `src/main/app/window.ts:29`) | `index.css` |
| `--row-h`, `--pad-sm`, `--pad-md`, `--pad-lg`, `--gap-section` | Per density (§3.6) | `index.css` |
| `--hover-lift`, `--hover-shade`, `--press-shade` | Light: `0px`, 0.08, 0.14. Dark: `-1px`, 0, 0.12 | `glass.css` |
| `--danger-fill`, `--danger-ink`, `--danger-edge` | Light: solid danger, white ink, no edge. Dark: danger-soft fill, danger ink, danger edge at 0.45 | `glass.css` |
| `--danger-fill` (light), `--danger-ink-p3` | On a wide-gamut Mac only (P9.68c, 11 Dec 2026): light's `--danger-fill` becomes `var(--danger-p3, rgb(var(--danger)))` and `--danger-ink-p3` is `initial` (the label stays white); dark's `--danger-ink-p3` is `var(--danger-p3, rgb(var(--danger)))`. Declared on html and on any scope, so a preview takes its own | `index.css` |
| `--grain-blend` | Light `soft-light`, dark `overlay` | `glass.css` |
| `--segment-on`, `--header-fill`, `--track-off` | Chosen segment, frosted table header, switch-off track, per scheme | `glass.css` |
| `--tint` | Tone tint inside `.glass` (`.tint-*` classes) | `glass.css` |
| `--spec-x`, `--spec-y` | Pointer position for the specular layer | `lib/design/specular.ts` |

### 2.4 Tailwind mapping

**Current (`tailwind.config.ts`):** `theme.colors` is **replaced, not extended**. There is no `bg-red-500` or any default palette. The only literal colours are `transparent`, `current`, `inherit`, `white` (`#ffffff`) and `black` (`#000000`).

| TW name | Reads | Notes |
|---|---|---|
| `window` | `--window` | |
| `surface`, `surface-raised`, `surface-sunken`, `surface-selected` | `--solid-*` | Opaque, for sticky bars and the skip link. Glass itself is the `.glass`, `.glass-raised`, `.glass-sunken` classes |
| `line`, `line-strong` | `--border`, `--border-strong` | The channel only: the token's own alpha is **not** applied, so always give an opacity (`border-line/20`) or use `.hairline` / `.hairline-strong`. On a `divide-*` list the class also rules its items: each divider draws at the class's token (preflight would otherwise draw it in `currentColor`), unless the list names its own `divide-line/NN` or an item its own border colour (`glass.css`, P3.94n) |
| `highlight`, `shadow` | `--highlight`, `--shadow` | Channel only |
| `fg`, `fg-muted`, `fg-subtle`, `fg-faint` | Text levels | |
| `accent`, `accent-hover`, `accent-active`, `accent-fg`, `accent-text`, `accent-from`, `accent-to` | Accent family | `accent-fg` reads `--on-accent` |
| `accent-soft`, `success-soft`, `warning-soft`, `danger-soft`, `info-soft` | `translucent()` helper | Token alpha × any opacity modifier: `bg-success-soft/50` = `alpha × 0.5` |
| `accent2`, `success`, `warning`, `danger`, `info`, `focus` | Channels | |
| `chart-1…8`, `seq-1…5`, `div-1…5` | Chart variables | |

**Display P3 status colours (Current, P9.68b, 11 Dec 2026).** After `@tailwind utilities`, `styles/index.css` has one `@media screen and (color-gamut: p3)` block in which `.text-success`, `.text-warning`, `.text-danger` and `.text-info` read `var(--<tone>-p3, rgb(var(--<tone>) / var(--tw-text-opacity, 1)))`, and `.bg-success` … `.bg-info` the same for `background-color` with `--tw-bg-opacity`, each under `:where(html[data-platform='darwin'])`. It must come after the utilities: Tailwind moves `glass.css`'s layered rules to the components position, and an override there would lose to the utility at equal specificity. Opacity-modified classes (`text-danger/80`), the `-soft` tints and `TONE_VAR` (`ui/tones.ts`, ProgressRing's stroke) stay sRGB. The custom properties inherit, so a `ThemeScope` preview uses its own. `tests/renderer/design/p3-guard.test.ts` holds every rule in `styles/*.css` that uses a P3 value to the media query, the darwin gate and its place after the utilities; the smoke's step *Mac wide colour (renderer only)* shows the probes unchanged by the darwin attribute on an sRGB display.

**The danger button and an invalid field (Current, P9.68c, 11 Dec 2026).** In the same block, so a danger button or an invalid field's border never shows a different red from the danger text beside it: `.btn-danger`'s label reads `var(--danger-ink-p3, rgb(var(--danger-ink)))` (white in Day, the P3 danger in Night), Day's solid fill reads the P3 danger through `--danger-fill`, and an invalid `.field-control` (`aria-invalid` or `data-invalid`) draws its border as `color-mix(in display-p3, var(--danger-p3, rgb(var(--danger))) 85%, transparent)`. The danger edge (0.45), the tint borders (0.32 or less), the focus-within ring and the soft tints stay sRGB, and the forced-colors rule still wins. `glass.css` isn't touched: `p3-guard.test.ts` holds its danger rules byte for byte. White on each Day P3 danger fill is at least 4.5:1 (`tests/shared/design/wide-gamut.test.ts`).

**Strength of rules and dividers.** *Current* (GAP-UI-17): list dividers draw at 10 % of the border colour (35 uses of `divide-line/10`) and at 40 % or 60 % (2 of `divide-line/40`, 13 of `divide-line/60`); table, figure and heading rules at 60 % (9 of `border-line/60`); and two control borders at 30 to 50 % (the setup wizard's step marker, `border-line/30`, `screens/setup/SetupWizard.tsx:163`; the Calendar day cell's `hover:border-line/50`, `screens/calendar/CalendarScreen.tsx:188`): 27 uses on 26 lines in 14 files at 30 % or more (pass 39 counted 16 lines, pass 40 16 uses on 15 lines in 10 files), beside `.hairline` rules at the token's own 8 to 10 %. *Target* (OD-61): every rule and divider draws at the hairline (`.hairline`, which reaches a list's dividers, or the token itself through `[color:var(--hairline)]`), a table's header and totals rules included, at the plain hairline and not the strong one, which `docs/design/PALETTES.md` keeps for inputs and Reduce transparency (`:177`); a 1 px fill drawn as a separator is a rule. Box borders, fills and control borders keep `line` with an opacity as they are. `.hairline-strong` is defined in `glass.css` but reaches the built CSS only once a file uses the class (Tailwind keeps only the classes it finds). Tasks: P3.37a to P3.37h.

`darkMode: ['selector', '[data-scheme="dark"]']`. No `dark:` utility class is used in the renderer at baseline (the only occurrence of `dark:` is the warning in `theme/ThemeScope.tsx`'s header); the scheme-dependent behaviour is carried by the variables in §2.3 instead.

### 2.5 The eight palettes

`PALETTE_IDS = ['burgundy', 'sapphire', 'emerald', 'graphite', 'indigo', 'onyx', 'aubergine', 'petrol']`; `DEFAULT_PALETTE = 'burgundy'` (`palettes.ts:17–20`). An unknown id falls back to Burgundy (`paletteFor()`).

| Id | Name (Settings → Appearance) | Tagline | Swatches (deep, accent, sheen) | Day accent | Night accent | Semantic hue moved away from the accent (`PALETTES.md` §6a) |
|---|---|---|---|---|---|---|
| `burgundy` (default) | Burgundy & Slate | Traditional, law-firm | `#6a0f29` `#be123c` `#e7b8a1` | `#8f1237` | `#d3395d` | danger → vermilion |
| `sapphire` | Sapphire | Calm and trusted | `#1e3a8a` `#2563eb` `#60a5fa` | `#2563eb` | `#336cea` | info → teal |
| `emerald` | Emerald & Gold | Classic accounting, premium | `#065f46` `#10b981` `#d5b04d` | `#047857` | `#06855b` | success → leaf green |
| `graphite` | Graphite & Copper | Understated, modern | `#44403c` `#c2410c` `#f3c08b` | `#c2410c` | `#c45000` | danger → carmine, warning → ochre |
| `indigo` | Indigo | Clean, single hue | `#3730a3` `#6366f1` `#a5b4fc` | `#4f46e5` | `#6063eb` | info → cyan |
| `onyx` | Onyx & Champagne | Black-tie, quietly opulent | `#15130f` `#cdb17a` `#d9dbe0` | `#856112` | `#d4b169` | warning → amber |
| `aubergine` | Aubergine & Rose Gold | Boutique, private client | `#3b1438` `#8e3a7f` `#e3aa98` | `#7a3165` | `#b25196` | none critical |
| `petrol` | Petrol & Pearl | Heritage, deep and composed | `#0e3640` `#2a7f90` `#e8e1d8` | `#086174` | `#017f95` | info → indigo-blue |

The tables below are every token of every palette in both modes, generated from `docs/design/palettes.json` (identical to `PALETTE_STUDY` in `src/shared/theme/palettes.ts`). Chart arrays are listed in index order: `chart` slots 1–8; `chartSequential` light to dark (Day maps low values to index 0, Night to index 4); `chartDiverging` cool pole, inner cool, grey midpoint, inner warm, warm pole. Translucent values are the **Balanced** level; §3.3 gives the scaling for Full and Lite.

#### 2.5.1 Burgundy & Slate (`burgundy`) — default

*Traditional, law-firm.* Swatches (deep, accent, sheen): `#6a0f29` `#be123c` `#e7b8a1`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#f3dfe8` | `#2b0a16` |
| `backdropVia` | `#eceff7` | `#110a11` |
| `backdropTo` | `#d9deec` | `#090a10` |
| `glowA` | `rgba(234, 156, 184, 0.3)` | `rgba(150, 22, 60, 0.38)` |
| `glowB` | `rgba(146, 162, 204, 0.24)` | `rgba(58, 80, 116, 0.26)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(60, 18, 36, 0.5)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(255, 226, 238, 0.05)` |
| `surfaceSunken` | `rgba(34, 36, 70, 0.055)` | `rgba(6, 2, 6, 0.32)` |
| `border` | `rgba(46, 26, 52, 0.08)` | `rgba(255, 200, 222, 0.1)` |
| `borderStrong` | `rgba(46, 26, 52, 0.16)` | `rgba(255, 200, 222, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(255, 236, 244, 0.12)` |
| `shadow` | `rgba(70, 24, 48, 0.12)` | `rgba(6, 0, 4, 0.55)` |
| `text` | `#120f1a` | `#fbeef4` |
| `textMuted` | `#5e525d` | `#c2acbf` |
| `textFaint` | `#727382` | `#99879e` |
| `accent` | `#8f1237` | `#d3395d` |
| `accentHover` | `#7d042d` | `#d9345d` |
| `accentActive` | `#690224` | `#be214c` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(143, 18, 55, 0.08)` | `rgba(211, 57, 93, 0.2)` |
| `accent2` | `#6f7f99` | `#9ba9c2` |
| `accentGradientFrom` | `#6f0f2c` | `#9a1438` |
| `accentGradientTo` | `#b54959` | `#d3395d` |
| `focus` | `#b63154` | `#ed748f` |
| `success` | `#016933` | `#65ba7e` |
| `successSoft` | `rgba(1, 105, 51, 0.12)` | `rgba(101, 186, 126, 0.14)` |
| `warning` | `#7d5302` | `#daa34f` |
| `warningSoft` | `rgba(125, 83, 2, 0.12)` | `rgba(218, 163, 79, 0.14)` |
| `danger` | `#b01c00` | `#ff8f79` |
| `dangerSoft` | `rgba(176, 28, 0, 0.12)` | `rgba(255, 143, 121, 0.14)` |
| `info` | `#2d5f8b` | `#7bafe0` |
| `infoSoft` | `rgba(45, 95, 139, 0.12)` | `rgba(123, 175, 224, 0.14)` |
| `chart` | `#a5033c` `#4685c2` `#46671b` `#8a4385` `#099272` `#8b6202` `#767ac9` `#c8643a` | `#e34a6a` `#5796d5` `#63853b` `#bb70b4` `#0d8b6d` `#bc891b` `#7074c3` `#c35e35` |
| `chartSequential` | `#d18e98` `#c06373` `#a93752` `#831737` `#5b0020` | `#ffd0d6` `#f9a2af` `#e6798c` `#ca556d` `#a63a52` |
| `chartDiverging` | `#4c81b7` `#8db6e0` `#dcdee3` `#f699a0` `#cc5665` | `#6298cf` `#456a91` `#46484c` `#a34e57` `#e66e7b` |

#### 2.5.2 Sapphire (`sapphire`)

*Calm and trusted.* Swatches (deep, accent, sheen): `#1e3a8a` `#2563eb` `#60a5fa`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#d2e3f9` | `#131e42` |
| `backdropVia` | `#ebf1fa` | `#0b1429` |
| `backdropTo` | `#d3dceb` | `#080f1e` |
| `glowA` | `rgba(96, 165, 250, 0.24)` | `rgba(37, 99, 235, 0.2)` |
| `glowB` | `rgba(30, 58, 138, 0.08)` | `rgba(96, 165, 250, 0.08)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(18, 34, 84, 0.5)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(220, 232, 255, 0.05)` |
| `surfaceSunken` | `rgba(20, 40, 90, 0.055)` | `rgba(2, 6, 18, 0.32)` |
| `border` | `rgba(20, 40, 90, 0.08)` | `rgba(190, 210, 255, 0.1)` |
| `borderStrong` | `rgba(20, 40, 90, 0.16)` | `rgba(190, 210, 255, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(235, 242, 255, 0.12)` |
| `shadow` | `rgba(20, 40, 90, 0.12)` | `rgba(0, 4, 16, 0.55)` |
| `text` | `#0c1424` | `#eef3ff` |
| `textMuted` | `#4e5869` | `#acbad0` |
| `textFaint` | `#6b7788` | `#8394ab` |
| `accent` | `#2563eb` | `#336cea` |
| `accentHover` | `#1754db` | `#316df3` |
| `accentActive` | `#0745cc` | `#2259d5` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(37, 99, 235, 0.08)` | `rgba(51, 108, 234, 0.2)` |
| `accent2` | `#2b83bd` | `#83b4f6` |
| `accentGradientFrom` | `#1e3a8a` | `#1d4ed8` |
| `accentGradientTo` | `#2563eb` | `#336cea` |
| `focus` | `#1c5ad6` | `#61a4f7` |
| `success` | `#02683f` | `#67c893` |
| `successSoft` | `rgba(2, 104, 63, 0.12)` | `rgba(103, 200, 147, 0.14)` |
| `warning` | `#7e5107` | `#e7a64c` |
| `warningSoft` | `rgba(126, 81, 7, 0.12)` | `rgba(231, 166, 76, 0.14)` |
| `danger` | `#b00c1e` | `#ff958d` |
| `dangerSoft` | `rgba(176, 12, 30, 0.12)` | `rgba(255, 149, 141, 0.14)` |
| `info` | `#01646d` | `#58c5d0` |
| `infoSoft` | `rgba(1, 100, 109, 0.12)` | `rgba(88, 197, 208, 0.14)` |
| `chart` | `#316de2` `#8e5f03` `#069171` `#a6501a` `#7858ab` `#758830` `#2388bd` `#c46076` | `#4683fa` `#ac761a` `#0bac87` `#cc621f` `#946cd2` `#768831` `#2f90c6` `#c66177` |
| `chartSequential` | `#819fd6` `#557fcd` `#2c5dbd` `#144098` `#04266c` | `#cddffe` `#9dbffd` `#6e9ef9` `#4b7fe2` `#3362bc` |
| `chartDiverging` | `#4e7bd0` `#8db1f4` `#dbdee3` `#e7a27b` `#bc652f` | `#6998f0` `#4b6daa` `#45484c` `#9d5e39` `#dc834e` |

#### 2.5.3 Emerald & Gold (`emerald`)

*Classic accounting, premium.* Swatches (deep, accent, sheen): `#065f46` `#10b981` `#d5b04d`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#cdefe5` | `#092823` |
| `backdropVia` | `#eef5f2` | `#071816` |
| `backdropTo` | `#d0dfe1` | `#08131a` |
| `glowA` | `rgba(16, 185, 129, 0.14)` | `rgba(16, 185, 129, 0.08)` |
| `glowB` | `rgba(213, 176, 77, 0.2)` | `rgba(213, 176, 77, 0.1)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(8, 42, 36, 0.5)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(220, 255, 240, 0.05)` |
| `surfaceSunken` | `rgba(10, 50, 40, 0.055)` | `rgba(0, 8, 6, 0.32)` |
| `border` | `rgba(10, 50, 40, 0.08)` | `rgba(190, 255, 230, 0.1)` |
| `borderStrong` | `rgba(10, 50, 40, 0.16)` | `rgba(190, 255, 230, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(230, 255, 245, 0.12)` |
| `shadow` | `rgba(10, 50, 40, 0.12)` | `rgba(0, 8, 6, 0.55)` |
| `text` | `#0b1a16` | `#ecf7f2` |
| `textMuted` | `#4a5d56` | `#a7bfb6` |
| `textFaint` | `#6a7b79` | `#7e998f` |
| `accent` | `#047857` | `#06855b` |
| `accentHover` | `#03694c` | `#0f865c` |
| `accentActive` | `#065b41` | `#06714d` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(4, 120, 87, 0.08)` | `rgba(6, 133, 91, 0.2)` |
| `accent2` | `#9d7a0a` | `#d5b04d` |
| `accentGradientFrom` | `#065f46` | `#065f46` |
| `accentGradientTo` | `#06855b` | `#06855b` |
| `focus` | `#0b734f` | `#4fb584` |
| `success` | `#36680b` | `#90c770` |
| `successSoft` | `rgba(54, 104, 11, 0.12)` | `rgba(144, 199, 112, 0.14)` |
| `warning` | `#864f07` | `#f1a657` |
| `warningSoft` | `rgba(134, 79, 7, 0.12)` | `rgba(241, 166, 87, 0.14)` |
| `danger` | `#b31120` | `#ff9991` |
| `dangerSoft` | `rgba(179, 17, 32, 0.12)` | `rgba(255, 153, 145, 0.14)` |
| `info` | `#216090` | `#80bef4` |
| `infoSoft` | `rgba(33, 96, 144, 0.12)` | `rgba(128, 190, 244, 0.14)` |
| `chart` | `#0b865c` `#8a3e01` `#a66db3` `#7a892f` `#5383c9` `#a07d0f` `#786bba` `#c8626c` | `#2c9b6f` `#cc651a` `#a66db3` `#7b8930` `#5483ca` `#a17d11` `#8577c8` `#c9626d` |
| `chartSequential` | `#75ac90` `#3a936c` `#04754f` `#045539` `#003823` | `#bcebd2` `#86d0ac` `#4fb488` `#069767` `#0b7550` |
| `chartDiverging` | `#0c8c92` `#72bec1` `#d9e0dd` `#eea08d` `#c4624a` | `#37a9af` `#29787c` `#444947` `#a35c4a` `#e47f66` |

#### 2.5.4 Graphite & Copper (`graphite`)

*Understated, modern.* Swatches (deep, accent, sheen): `#44403c` `#c2410c` `#f3c08b`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#e8e7e6` | `#262423` |
| `backdropVia` | `#f3f2f1` | `#161415` |
| `backdropTo` | `#dddfe4` | `#111013` |
| `glowA` | `rgba(194, 65, 12, 0.08)` | `rgba(194, 65, 12, 0.12)` |
| `glowB` | `rgba(120, 120, 135, 0.1)` | `rgba(160, 160, 175, 0.06)` |
| `surface` | `rgba(255, 255, 255, 0.62)` | `rgba(44, 41, 40, 0.52)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.72)` | `rgba(255, 245, 235, 0.05)` |
| `surfaceSunken` | `rgba(40, 36, 34, 0.055)` | `rgba(0, 0, 0, 0.3)` |
| `border` | `rgba(40, 36, 34, 0.08)` | `rgba(255, 240, 225, 0.1)` |
| `borderStrong` | `rgba(40, 36, 34, 0.16)` | `rgba(255, 240, 225, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(255, 248, 240, 0.12)` |
| `shadow` | `rgba(40, 30, 24, 0.12)` | `rgba(0, 0, 0, 0.55)` |
| `text` | `#1a1816` | `#f4f1ee` |
| `textMuted` | `#5d5956` | `#bfb7b2` |
| `textFaint` | `#7c7774` | `#9a9189` |
| `accent` | `#c2410c` | `#c45000` |
| `accentHover` | `#af3702` | `#c65207` |
| `accentActive` | `#9a2f02` | `#a84504` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(194, 65, 12, 0.08)` | `rgba(196, 80, 0, 0.2)` |
| `accent2` | `#ad733e` | `#f0bf8c` |
| `accentGradientFrom` | `#8a3410` | `#9a3412` |
| `accentGradientTo` | `#c2410c` | `#c45000` |
| `focus` | `#ac4709` | `#e88d58` |
| `success` | `#1f6a37` | `#80ca90` |
| `successSoft` | `rgba(31, 106, 55, 0.12)` | `rgba(128, 202, 144, 0.14)` |
| `warning` | `#745a03` | `#dab658` |
| `warningSoft` | `rgba(116, 90, 3, 0.12)` | `rgba(218, 182, 88, 0.14)` |
| `danger` | `#b5122b` | `#fea09c` |
| `dangerSoft` | `rgba(181, 18, 43, 0.12)` | `rgba(254, 160, 156, 0.14)` |
| `info` | `#23628a` | `#82c0ed` |
| `infoSoft` | `rgba(35, 98, 138, 0.12)` | `rgba(130, 192, 237, 0.14)` |
| `chart` | `#c75204` `#3e89c3` `#546801` `#81377c` `#008769` `#a57d0d` `#8579c6` `#c56866` | `#de6728` `#4e98d3` `#748d1c` `#bd6eb6` `#009675` `#b08405` `#8679c6` `#c66866` |
| `chartSequential` | `#ce967d` `#bc6d49` `#a4450c` `#792f02` `#4f1c00` | `#ffd3c0` `#f5ac8b` `#e3875d` `#c96736` `#a74d1d` |
| `chartDiverging` | `#4784b6` `#8ab8e0` `#e2ddd8` `#f0a27f` `#c66433` | `#63a1d5` `#477397` `#4b4743` `#a55e3c` `#e78151` |

#### 2.5.5 Indigo (`indigo`)

*Clean, single hue.* Swatches (deep, accent, sheen): `#3730a3` `#6366f1` `#a5b4fc`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#d8defb` | `#1d1e46` |
| `backdropVia` | `#eff1fb` | `#111022` |
| `backdropTo` | `#d5d9ea` | `#0e0d24` |
| `glowA` | `rgba(99, 102, 241, 0.16)` | `rgba(99, 102, 241, 0.18)` |
| `glowB` | `rgba(165, 180, 252, 0.22)` | `rgba(165, 180, 252, 0.07)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(28, 28, 76, 0.48)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(230, 232, 255, 0.05)` |
| `surfaceSunken` | `rgba(30, 30, 90, 0.055)` | `rgba(4, 4, 16, 0.32)` |
| `border` | `rgba(30, 30, 90, 0.08)` | `rgba(205, 210, 255, 0.1)` |
| `borderStrong` | `rgba(30, 30, 90, 0.16)` | `rgba(205, 210, 255, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(238, 240, 255, 0.12)` |
| `shadow` | `rgba(30, 30, 90, 0.12)` | `rgba(2, 2, 12, 0.55)` |
| `text` | `#10112a` | `#eff0ff` |
| `textMuted` | `#525567` | `#b3b7cf` |
| `textFaint` | `#707387` | `#8c90af` |
| `accent` | `#4f46e5` | `#6063eb` |
| `accentHover` | `#4535d5` | `#6263f3` |
| `accentActive` | `#3c22c6` | `#5150d6` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(79, 70, 229, 0.08)` | `rgba(96, 99, 235, 0.2)` |
| `accent2` | `#6a76c5` | `#a5b4fc` |
| `accentGradientFrom` | `#3730a3` | `#4338ca` |
| `accentGradientTo` | `#6164ec` | `#6063eb` |
| `focus` | `#504fd6` | `#8d99f9` |
| `success` | `#066642` | `#6cc598` |
| `successSoft` | `rgba(6, 102, 66, 0.12)` | `rgba(108, 197, 152, 0.14)` |
| `warning` | `#7a5105` | `#e1a955` |
| `warningSoft` | `rgba(122, 81, 5, 0.12)` | `rgba(225, 169, 85, 0.14)` |
| `danger` | `#af0820` | `#fe9791` |
| `dangerSoft` | `rgba(175, 8, 32, 0.12)` | `rgba(254, 151, 145, 0.14)` |
| `info` | `#03617b` | `#64c0e2` |
| `infoSoft` | `rgba(3, 97, 123, 0.12)` | `rgba(100, 192, 226, 0.14)` |
| `chart` | `#4c48c6` `#a77511` `#0986c4` `#8d2f4c` `#6f8814` `#7b4592` `#0a9069` `#843c02` | `#7478fa` `#a97716` `#1a98db` `#cd6882` `#718a17` `#a26bba` `#3ea981` `#c56628` |
| `chartSequential` | `#919ad5` `#6e77cc` `#5054bc` `#373897` `#221f6c` | `#d5dcff` `#aeb9ff` `#8b97f9` `#6e76e2` `#545abd` |
| `chartDiverging` | `#6a73cf` `#a0abf4` `#dcdee3` `#d6a771` `#aa6f17` | `#8691f1` `#5f68ab` `#46474c` `#8f642d` `#ca8c3d` |

#### 2.5.6 Onyx & Champagne (`onyx`)

*Black-tie, quietly opulent.* Swatches (deep, accent, sheen): `#15130f` `#cdb17a` `#d9dbe0`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#f2eee6` | `#1c1915` |
| `backdropVia` | `#f5f4f1` | `#0e0d0c` |
| `backdropTo` | `#e2e1e0` | `#09090a` |
| `glowA` | `rgba(212, 183, 122, 0.18)` | `rgba(212, 183, 122, 0.1)` |
| `glowB` | `rgba(150, 156, 170, 0.12)` | `rgba(150, 160, 180, 0.07)` |
| `surface` | `rgba(255, 255, 255, 0.62)` | `rgba(36, 33, 29, 0.55)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.72)` | `rgba(255, 248, 230, 0.05)` |
| `surfaceSunken` | `rgba(40, 34, 24, 0.05)` | `rgba(0, 0, 0, 0.32)` |
| `border` | `rgba(40, 34, 24, 0.08)` | `rgba(255, 240, 210, 0.1)` |
| `borderStrong` | `rgba(40, 34, 24, 0.16)` | `rgba(255, 240, 210, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(255, 246, 225, 0.12)` |
| `shadow` | `rgba(40, 30, 16, 0.12)` | `rgba(0, 0, 0, 0.6)` |
| `text` | `#16130f` | `#f6f1e7` |
| `textMuted` | `#605a52` | `#cfc7b9` |
| `textFaint` | `#7f7971` | `#a89e8e` |
| `accent` | `#856112` | `#d4b169` |
| `accentHover` | `#775401` | `#debb72` |
| `accentActive` | `#674904` | `#c7a45d` |
| `accentFg` | `#ffffff` | `#17140f` |
| `accentSoft` | `rgba(133, 97, 18, 0.08)` | `rgba(212, 177, 105, 0.2)` |
| `accent2` | `#7a828e` | `#c8ccd4` |
| `accentGradientFrom` | `#644600` | `#b4924a` |
| `accentGradientTo` | `#946f26` | `#eecb82` |
| `focus` | `#866100` | `#ba9950` |
| `success` | `#216b38` | `#78c188` |
| `successSoft` | `rgba(33, 107, 56, 0.12)` | `rgba(120, 193, 136, 0.14)` |
| `warning` | `#904d07` | `#f19e5a` |
| `warningSoft` | `rgba(144, 77, 7, 0.12)` | `rgba(241, 158, 90, 0.14)` |
| `danger` | `#b61726` | `#fe928b` |
| `dangerSoft` | `rgba(182, 23, 38, 0.12)` | `rgba(254, 146, 139, 0.14)` |
| `info` | `#2c628d` | `#7eb6e6` |
| `infoSoft` | `rgba(44, 98, 141, 0.12)` | `rgba(126, 182, 230, 0.14)` |
| `chart` | `#8a6705` `#5387c8` `#973141` `#8676d2` `#834700` `#009675` `#7a417d` `#6a8f41` | `#b08507` `#5a8fd1` `#c55b67` `#8f7fdb` `#b9690f` `#029775` `#ba71be` `#638839` |
| `chartSequential` | `#b8a179` `#9f7f43` `#835f04` `#5f4403` `#3d2a01` | `#efdcba` `#d6b984` `#bd9852` `#a07823` `#7f5c03` |
| `chartDiverging` | `#4f84ba` `#90b9e3` `#e0ded8` `#d9ae7c` `#ac762e` | `#649ad1` `#466c93` `#494843` `#896232` `#c38b45` |

#### 2.5.7 Aubergine & Rose Gold (`aubergine`)

*Boutique, private client.* Swatches (deep, accent, sheen): `#3b1438` `#8e3a7f` `#e3aa98`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#f0e0ee` | `#2a0f2d` |
| `backdropVia` | `#f3eff5` | `#150a18` |
| `backdropTo` | `#e1dbe9` | `#0c0a12` |
| `glowA` | `rgba(190, 110, 180, 0.2)` | `rgba(150, 50, 140, 0.24)` |
| `glowB` | `rgba(226, 160, 140, 0.18)` | `rgba(226, 160, 140, 0.08)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(50, 20, 52, 0.5)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(255, 230, 250, 0.05)` |
| `surfaceSunken` | `rgba(50, 20, 50, 0.055)` | `rgba(6, 2, 8, 0.32)` |
| `border` | `rgba(50, 20, 50, 0.08)` | `rgba(255, 210, 245, 0.1)` |
| `borderStrong` | `rgba(50, 20, 50, 0.16)` | `rgba(255, 210, 245, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(255, 236, 250, 0.12)` |
| `shadow` | `rgba(60, 20, 56, 0.12)` | `rgba(6, 0, 8, 0.55)` |
| `text` | `#1a0f1c` | `#f8eef8` |
| `textMuted` | `#5f525e` | `#c2adbf` |
| `textFaint` | `#7c707e` | `#9e879b` |
| `accent` | `#7a3165` | `#b25196` |
| `accentHover` | `#6c2458` | `#b74f9a` |
| `accentActive` | `#5e164c` | `#9e3f84` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(122, 49, 101, 0.08)` | `rgba(178, 81, 150, 0.2)` |
| `accent2` | `#ad6c56` | `#e3aa98` |
| `accentGradientFrom` | `#5b1349` | `#913278` |
| `accentGradientTo` | `#a85b90` | `#b25196` |
| `focus` | `#9e3f84` | `#d181b7` |
| `success` | `#06673a` | `#6abb88` |
| `successSoft` | `rgba(6, 103, 58, 0.12)` | `rgba(106, 187, 136, 0.14)` |
| `warning` | `#7b5207` | `#dba34f` |
| `warningSoft` | `rgba(123, 82, 7, 0.12)` | `rgba(219, 163, 79, 0.14)` |
| `danger` | `#b00c1e` | `#fe8f87` |
| `dangerSoft` | `rgba(176, 12, 30, 0.12)` | `rgba(254, 143, 135, 0.14)` |
| `info` | `#1f5f87` | `#74b3de` |
| `infoSoft` | `rgba(31, 95, 135, 0.12)` | `rgba(116, 179, 222, 0.14)` |
| `chart` | `#8a257a` `#038366` `#9e7b02` `#6d7ac8` `#bc694c` `#2987be` `#5b7014` `#c56072` | `#c25caf` `#068c6d` `#ac8501` `#6976c4` `#b76547` `#2382ba` `#6c850d` `#d16b7d` |
| `chartSequential` | `#c38fb1` `#af6798` `#973f7e` `#74235e` `#4f0d3f` | `#fcceeb` `#e9a6d2` `#d37fb8` `#b75c9c` `#95427d` |
| `chartDiverging` | `#058a8f` `#70bbbf` `#e0dce2` `#e79f8d` `#bc634d` | `#2da3a9` `#217175` `#49464b` `#985747` `#d77b64` |

#### 2.5.8 Petrol & Pearl (`petrol`)

*Heritage, deep and composed.* Swatches (deep, accent, sheen): `#0e3640` `#2a7f90` `#e8e1d8`.

| Token | Day | Night |
|---|---|---|
| `backdropFrom` | `#d5e8eb` | `#0a252d` |
| `backdropVia` | `#eef3f4` | `#08161c` |
| `backdropTo` | `#dce2e7` | `#091117` |
| `glowA` | `rgba(40, 140, 160, 0.14)` | `rgba(40, 140, 160, 0.1)` |
| `glowB` | `rgba(200, 190, 200, 0.14)` | `rgba(232, 225, 218, 0.05)` |
| `surface` | `rgba(255, 255, 255, 0.6)` | `rgba(10, 40, 50, 0.5)` |
| `surfaceRaised` | `rgba(255, 255, 255, 0.7)` | `rgba(225, 250, 255, 0.05)` |
| `surfaceSunken` | `rgba(10, 40, 50, 0.055)` | `rgba(0, 6, 8, 0.32)` |
| `border` | `rgba(10, 40, 50, 0.08)` | `rgba(200, 240, 250, 0.1)` |
| `borderStrong` | `rgba(10, 40, 50, 0.16)` | `rgba(200, 240, 250, 0.2)` |
| `highlight` | `rgba(255, 255, 255, 0.88)` | `rgba(235, 250, 255, 0.12)` |
| `shadow` | `rgba(10, 40, 50, 0.12)` | `rgba(0, 6, 8, 0.55)` |
| `text` | `#0b171b` | `#edf6f7` |
| `textMuted` | `#485b60` | `#a1bcc0` |
| `textFaint` | `#667a80` | `#78969c` |
| `accent` | `#086174` | `#017f95` |
| `accentHover` | `#035464` | `#058198` |
| `accentActive` | `#034655` | `#036c7f` |
| `accentFg` | `#ffffff` | `#ffffff` |
| `accentSoft` | `rgba(8, 97, 116, 0.08)` | `rgba(1, 127, 149, 0.2)` |
| `accent2` | `#827c90` | `#e7e0d8` |
| `accentGradientFrom` | `#034351` | `#046070` |
| `accentGradientTo` | `#337e92` | `#017f95` |
| `focus` | `#0a6f82` | `#41aebf` |
| `success` | `#23692a` | `#7ec580` |
| `successSoft` | `rgba(35, 105, 42, 0.12)` | `rgba(126, 197, 128, 0.14)` |
| `warning` | `#7e5404` | `#e0a854` |
| `warningSoft` | `rgba(126, 84, 4, 0.12)` | `rgba(224, 168, 84, 0.14)` |
| `danger` | `#b31419` | `#ff9387` |
| `dangerSoft` | `rgba(179, 20, 25, 0.12)` | `rgba(255, 147, 135, 0.14)` |
| `info` | `#465a96` | `#9ab3f6` |
| `infoSoft` | `rgba(70, 90, 150, 0.12)` | `rgba(154, 179, 246, 0.14)` |
| `chart` | `#108db2` `#a95043` `#966ecb` `#846603` `#0c9562` `#944b05` `#647fcb` `#708b38` | `#0a8bb0` `#c16557` `#a37bda` `#9e7a01` `#2cab75` `#c96f24` `#627dc9` `#6e8936` |
| `chartSequential` | `#77a8b5` `#408d9f` `#007083` `#02515f` `#01343e` | `#bde6f1` `#88c9da` `#53acc0` `#198ea4` `#036e80` |
| `chartDiverging` | `#128aa1` `#76bccd` `#d8dfe1` `#eba195` `#c06457` | `#3ba5bc` `#2b7484` `#43494a` `#9d5b50` `#dd7e6f` |

### 2.6 Opaque surfaces (Reduce transparency and print)

Computed at runtime by `solidSurfaces()` (`palettes.ts:799`) with the same source-over formula as the validator; the validator's output (`docs/design/validation.txt`, "REDUCE TRANSPARENCY") is:

| Palette | Mode | `surface` | `raised` | `sunken` | `selected` |
|---|---|---|---|---|---|
| burgundy | day | `#f7f9fc` | `#fdfdfe` | `#ecedf2` | `#efe6ec` |
| burgundy | night | `#260e1a` | `#311925` | `#1c0a14` | `#491728` |
| sapphire | day | `#f7f9fd` | `#fdfdfe` | `#ebeef4` | `#e6edfc` |
| sapphire | night | `#0e1b3e` | `#192548` | `#0a1430` | `#162b61` |
| emerald | day | `#f8fbfa` | `#fdfefd` | `#ebf0ee` | `#e5f1ed` |
| emerald | night | `#08211d` | `#122c28` | `#051916` | `#073529` |
| graphite | day | `#fafafa` | `#fefefe` | `#efeeee` | `#f6ebe7` |
| graphite | night | `#211f1f` | `#2d2a29` | `#171616` | `#422919` |
| indigo | day | `#f9f9fd` | `#fdfdff` | `#ededf4` | `#ebebfb` |
| indigo | night | `#161636` | `#212040` | `#10102a` | `#25255a` |
| onyx | day | `#fbfbfa` | `#fefefe` | `#f1f0ee` | `#f2efe7` |
| onyx | night | `#1a1815` | `#262320` | `#12100f` | `#3f3726` |
| aubergine | day | `#faf9fb` | `#fefdfe` | `#efecf0` | `#f0e9ef` |
| aubergine | night | `#240f26` | `#2e1a31` | `#1a0b1c` | `#401c3c` |
| petrol | day | `#f8fafb` | `#fdfefe` | `#ebeff0` | `#e5eef0` |
| petrol | night | `#091f27` | `#142a32` | `#06171d` | `#07323d` |

The Burgundy Night row equals the fallback values in `styles/index.css` (`--solid-surface: 38 14 26` = `#260e1a`, etc.).

### 2.7 Semantic colours

| Rule | Status | Source |
|---|---|---|
| Four semantic tones (`success`, `warning`, `danger`, `info`) plus `neutral` and `accent` form the shared `Tone` type | Current | `ui/tones.ts` |
| Each semantic colour is readable as text (≥ 4.5:1) on the surface, a raised card and its own soft tint, so pills use it for the label | Current | `tones.ts` header; `validate.py`; `combinations.test.ts` |
| The accent as text is **not** readable enough on its own tint: accent pills keep the label in `fg` and use `accent-text` (the focus colour) for the dot, icon or bar | Current | `tones.ts` `SOFT_TONE.accent`, `DOT_TONE.accent` |
| Class sets: `SOFT_TONE` (badges, banners, tiles), `TEXT_TONE`, `DOT_TONE`, `ICON_TILE_TONE`, `TONE_VAR` (SVG strokes) | Current | `ui/tones.ts` |
| Surface tints: `.tint-accent`, `.tint-success`, `.tint-warning`, `.tint-danger`, `.tint-info` lay the soft tint over glass with a hairline in the tone at 0.3 (danger 0.32) | Current | `styles/glass.css` |
| Danger button: solid danger with white ink in Day; soft tint with danger ink and a danger edge in Night (no red holds white text at 4.5:1 on lit glass in Night) | Current | `ui/GlassButton.tsx` header; `glass.css` `--danger-*`; `combinations.test.ts` "the danger button" |
| On a wide-gamut Mac the danger button's Day fill and Night label, and an invalid field's border, take the P3 danger, the same red as danger text (§2.4) | Current (P9.68c) | `styles/index.css`; `p3-guard.test.ts` |
| A status never doubles as a chart series colour; a series that *means* good or bad wears the status token | Current | `PALETTES.md` §6c; `screens/forecast/charts/Charts.tsx` header; `screens/home/DeadlinesChart.tsx` (overdue = `tokens.danger`) |
| Status text (`text-<tone>`) and solid status fills (`bg-<tone>`) take the Display P3 colour on a Mac's wide-gamut display only; tints and opacity-modified classes stay sRGB (§2.4) | Current (P9.68b) | `styles/index.css`; `tests/renderer/design/p3-guard.test.ts` |
| On a Mac's wide-gamut display (the M4 Max's Liquid Retina XDR panel, which is Display P3 (OD-132); a Pro Display XDR only in a P3 reference mode, unconfirmed until P9.69 checks it, and in an sRGB reference mode `color-gamut: p3` may not match and the sRGB colours are used; *(11 Dec 2026, P9.68f)* likewise any P3 display, such as the Studio Display (P3) and the Studio Display XDR (P3, with Adobe RGB modes, in which Chromium still answers P3 though the P3 values won't measure as the table's), sold since 3 March 2026), a status tone that sRGB's edge holds back is drawn in Display P3: at least 95% of sRGB's largest chroma at its luminance and OKLCH hue lifts it to the same share of Display P3's largest chroma there, never more than 1.25 × its chroma, luminance and hue held. 29 of the 64 status tokens lift (28 colours): danger in 14 of 16 modes (not Onyx Day or Petrol Day), warning in every Day mode, success in five Day modes (Burgundy, Sapphire, Emerald, Indigo, Aubergine) and info in two (Sapphire, Indigo Day); no Night success, warning or info lifts. The values ship as a checked table, not a solver, and the test recomputes each. (11 Dec 2026, pass 352, C2-RC2-R3 and C2-RC2-R4) Was: "(the M4 Max's Liquid Retina XDR panel, the Pro Display XDR)" and "danger in 14 of 16 modes (not Onyx or Petrol Day)" | Current (P9.68) | `src/shared/theme/wide-gamut.ts`; `tests/shared/design/wide-gamut.test.ts` |

### 2.8 Chart colours

| Rule | Status | Source |
|---|---|---|
| Categorical: `chart[0..7]`, slot 1 the accent family, slot 2 the partner hue, slots 3–8 ordered for colour-vision deficiencies; same order in Day and Night | Current | `PALETTES.md` §6b; `palettes.json` |
| Sequential: `chartSequential`, one hue; ordered buckets (aged debt, heat tables) use it | Current | `screens/forecast/charts/scale.ts` `heatFill(step, ramp, mode)` |
| Text inside a heat cell: whichever of `tokens.text` and `tokens.window` has the higher contrast with the fill (one is dark and one light in each mode), at least 4.5:1 on every sequential step of every palette in both modes; no literal colour | Current (P3.44) | `screens/forecast/charts/scale.ts` `inkOn(fill, [text, window])`; `tests/renderer/analytics/scale.test.ts` |
| Diverging: `chartDiverging`, grey midpoint, never red against green | Current (tokens) / not used by any chart at baseline | `palettes.json`; no consumer found in `src/renderer/src` |
| Charts take colours from `useTheme().tokens` (hex), not CSS variables, because recharts needs strings | Current | `theme/context.ts` (`tokens`), `Charts.tsx` `useChartInk()`, `DeadlinesChart.tsx` |
| Every chart has its figures as a table too | Current | `Charts.tsx` `FiguresToggle`, `FiguresTable`; `DeadlinesChart.tsx` table twin |
| Chart animation off under reduced motion | Current | `isAnimationActive={!reduced}` in both chart implementations |
| Avatars take a categorical colour from a hash of the name (`chart-1…8`, 34% → 16% gradient) | Current | `ui/Avatar.tsx` |

**GAP-UI-01 — two chart implementations.** Both use **recharts 2.15.4** (`package.json`); there is no hand-drawn SVG chart kit. The shared kit (`ColumnChart`, `StackedBars`, `FiguresToggle`, `FiguresTable`, `HeatTable` in `src/renderer/src/screens/forecast/charts/Charts.tsx`, with `scale.ts`) is used by Forecast and Reports, but it lives under one screen's folder. Home has its own implementation (`src/renderer/src/screens/home/DeadlinesChart.tsx`) with its own tooltip, legend, table toggle and a hard-coded gridline (`mode === 'night' ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)'`, line 44), where the kit uses `tokens.border`. **Required:** one chart kit in `components/` (e.g. `components/charts/`), used by Home, Forecast and Reports, taking every colour from tokens.

**GAP-UI-12 — print textures not built.** `PALETTES.md` §8.9 calls for 45°/135° texture fills on chart series in print so packs read on a mono laser. Neither `styles/print.css` nor either chart implementation has them. **Required:** pattern fills (or equivalent non-colour encoding) for multi-series charts under `@media print`.

### 2.9 Contrast validation

`docs/design/validate.py` (thresholds at lines 59–63) runs every check at four glass levels (`EFFECTS = full 0.85, balanced 1.0, lite 1.15, solid`), compositing translucent layers over the darkest and lightest backdrop colours and both glows. Last result: **ALL CHECKS PASS** (`validation.txt`).

| Pair | Required | Worst across 16 themes (`PALETTES.md` §3) |
|---|---|---|
| `text` on surface, raised, sunken and selected | 7:1 target, 4.5:1 floor | 7.75 (Onyx Night) |
| `textMuted` | 4.5:1 | 5.20 |
| `textFaint` (non-essential text only) | 3:1 | 3.30 |
| `accentFg` on accent, hover, active, both gradient ends | 4.5:1 | 4.60 |
| `accent` as a UI graphic | 3:1 | 3.01 |
| `focus` (held to 4.5 because it doubles as accent text) | 4.5:1 | 4.80 |
| `accent2` as a graphic | 3:1 | 3.31 |
| Semantic colours as text, including on their own tint | 4.5:1 | 4.65 |
| Each chart colour on surface and raised card | 3:1 | 3.15 |
| Adjacent chart pairs, ΔE2000, normal + protan + deutan + tritan | 15 | 15.8 |
| Accent vs each semantic colour, ΔE2000 | 10 | 11.3 |

**Display P3 status colours (P9.68).** Each P3 value has the relative luminance of its sRGB token (within 1e-4), so every ratio above is unchanged by construction. `tests/shared/design/wide-gamut.test.ts` computes them anyway: each of the 28 P3 colours as text on the surface, a raised card and its own soft tint at every glass level, and white on the Day danger fill, all at least 4.5:1.

Component-level pairs beyond the study (neutral pills, accent pills and selected rows, the chosen segment, frosted table headers, dialogs and toasts, the danger button, off and on switches and tick boxes) are checked in every palette, mode and glass level by `tests/shared/design/combinations.test.ts`.

**Targets for production:** WCAG 2.2 AA, i.e. 4.5:1 for text and 3:1 for non-text UI and graphics, are the floors above; body text is held to 7:1. Disabled controls are exempt under WCAG and are not checked (§7.2).

---

## 3. Modes and appearance preferences

### 3.1 Preferences

`AppearancePrefs` (`src/shared/theme/appearance.ts`):

| Field | Values | Default (`DEFAULT_APPEARANCE`) | Label and tagline shown |
|---|---|---|---|
| `mode` | `day`, `night`, `auto` | `auto` | Day "Bright and crisp"; Night "Easy on the eyes"; Auto "Follows Windows". *(10 Dec 2026, P9.66, OD-132)* On a Mac, Auto reads "Follows macOS": `modeTaglines(platform)` gives a Mac its own table and every other platform `MODE_TAGLINES` itself, which is unchanged (§3.2) |
| `palette` | the 8 ids | `burgundy` | Name and tagline from the palette |
| `effects` | `full`, `balanced`, `lite` | `balanced` | See §3.3 |
| `density` | `comfortable`, `compact` | `comfortable` | Comfortable "Roomy rows that are easy to scan"; Compact "More rows on screen, for big ledgers and time sheets" |
| `reduceMotion` | boolean | `false` | |
| `reduceTransparency` | boolean | `false` | |

**Persistence (current).** Saved per **operating-system user** in the `settings` table, group `appearance`, key = OS user name (`src/main/preferences/appearance.ts`, `osUserKey()`), so the choice also applies on the sign-in and unlock screens. `appearance.set` validates each field and refuses with a sentence (`src/main/ipc/appearance.ts`). `normaliseAppearance()` keeps valid fields and replaces anything unknown with the default. The renderer applies a change at once, saves it, and on failure puts the old value back and shows `toast.error('The appearance couldn’t be saved', …)` (`theme/ThemeProvider.tsx`; tested in `tests/renderer/design/shell.test.tsx`).

Changed in Settings → Appearance (`screens/settings/AppearanceSection.tsx`) and, for mode only, by the sidebar footer's `ModeSwitch` (sun, moon, half circle; `components/layout/ModeSwitch.tsx`, an icon-only `Segmented` labelled "Theme mode").

**The mode switch's words** *(10 Dec 2026, P9.66a, OD-132)*. Its three choices are named "Day", "Night" and "Auto (follows Windows)", with the hints "Day: bright and crisp", "Night: easy on the eyes" and "Auto: follows Windows"; on a Mac the third is "Auto (follows macOS)" with the hint "Auto: follows macOS", and Day and Night are the same. The switch is also on the sign-in screen (`screens/auth/AuthLayout.tsx`) and in the set-up wizard (`screens/setup/SetupWizardView.tsx`), so all three places follow. `ModeSwitch.tsx` holds the two lists as constants (`OPTIONS_WIN`, unchanged from before, and `OPTIONS_MAC`) and chooses between them in the component's body with `isMac()`, at each draw: `main.tsx` sets the platform after the module has loaded, so a choice made at module scope would show a Mac the Windows words (§8.1's *Keyboard* row has the rule). `tests/renderer/design/mac-words.test.tsx` writes the Windows names and hints out in full and draws the switch under win32, linux and no platform set, and under darwin.

### 3.2 Day, Night and Auto

`resolveMode(mode, osPrefersDark)` (`appearance.ts`): `auto` resolves to `night` when the OS prefers dark, otherwise `day`; `day` and `night` resolve to themselves.

The OS signal is, in order of precedence: the last `appearance.osChanged` event (main emits it from `nativeTheme.on('updated')`, job `appearance.osTheme`, `src/main/ipc/appearance.ts`), else the renderer's `(prefers-color-scheme: dark)` media query (`ThemeProvider.tsx`). The same OS change also recolours the window background and the native window controls (`applyWindowTheme(windowColours(...))`), from the saved appearance, or, while the database can't be read (closed after the last sign-out, 07 §53.6), from the copy that `appearance.get`, `appearance.set` or the last change read; the job never touches a closed database and logs nothing for a read that fails. When the database cannot answer (unlock page, a refused read) the renderer uses the cached copy or the defaults with `mode: 'auto'` (`theme/storage.ts` `fallbackAppearance()`).

**On a Mac, Auto follows macOS** *(10 Dec 2026, P9.66, OD-132)*. The signal and `resolveMode` are the same on every platform; only the words that name the operating system differ. In Settings → Appearance a Mac reads "Follows macOS (now Day)" or "(now Night)" under Auto and "Saved for you on this Mac, and used on the sign-in screen too. Changes show at once." as the section's first line; Windows and Linux read, as before, "Follows Windows (now …)" and "Saved for you on this PC, and used on the sign-in screen too. Changes show at once." The words come from `modeTaglines(platform)` and `osAppearanceWords(platform)` (`src/shared/theme/appearance.ts`), which hold the Windows sentences unchanged and give them to every platform but `darwin`. `AppearanceSection` picks them in its body with `isMac()` (`lib/platform.ts`, §8.1), so the platform is read when the section draws and never at import. `tests/renderer/design/mac-words.test.tsx` writes the Windows sentences out in full and draws the section under win32, linux and no platform set, and under darwin. The Effects cards' "PCs" (§3.3) are not changed by this task.

### 3.3 Effects levels

| Level | Glass alpha (`GLASS_ALPHA`, `variables.ts`) | `--glass-blur` / `--glass-blur-pop` | `--glass-saturate` | Grain (`--grain-opacity`) | Sheen | `--glass-depth` | Pointer specular |
|---|---|---|---|---|---|---|---|
| **Full** | `surface` and `surfaceRaised` alpha × 0.85 | 28px / 36px | 170% | 0.035 | 120° gradient, 0.1 light / 0.06 dark | 3 layers | Yes, on primary panels (§5.5) |
| **Balanced** (default) | × 1.00 (the study's values) | 20px / 28px | 150% | 0.02 | none | 2 layers | No |
| **Lite** | × 1.15, never above 0.96 | 10px / 10px | 120% | off (`.app-grain` hidden) | none | 1 layer (`elev-2`) | No |

Sources: `styles/index.css` (effects blocks), `styles/glass.css` (`.app-grain` hidden under Lite and Reduce transparency; dialog scrim blur off under Lite and Reduce transparency), `variables.ts` (`scaleAlpha`). Only `surface` and `surfaceRaised` are scaled; other translucent tokens keep their alpha.

**GAP-UI-13 — documentation disagrees with the code.** `docs/ARCHITECTURE.md` ("Theme") says "Lite turns off blur". The code keeps a 10px blur at Lite (`index.css`, `html[data-effects='lite']`) and turns off grain; blur is off only under Reduce transparency. `PALETTES.md` §7 matches the code. **Required:** correct `ARCHITECTURE.md` when it is folded in.

### 3.4 Reduce motion

| Behaviour | Status | Source |
|---|---|---|
| On when the app setting is on **or** `prefers-reduced-motion: reduce` | Current | `ThemeProvider.tsx` |
| `html[data-motion='reduce']` and the media query both force every animation and transition to 0.01ms, one iteration, and `scroll-behavior: auto` | Current | `styles/index.css` (end) |
| framer-motion follows it: `<MotionConfig reducedMotion={reducedMotion ? 'always' : 'never'}>` | Current | `ThemeProvider.tsx` |
| No theme cross-fade; no splash; no stat count-up; no chart animation; no pointer specular; Tabs scroll without smoothing | Current | `theme/apply.ts` `morph()`; `layout/Splash.tsx`; `lib/design/countUp.ts` (`useCountUp`, through `useReducedMotion()`); chart files; `lib/design/specular.ts` via `useFullEffects()`; `lib/design/tabs.ts` (`useTabs`' `scrollStrip`) |
| `useReducedMotion()` works outside a provider by reading `<html data-motion>` | Current | `theme/motion.ts` |

`ui/Skeleton.tsx` says it shimmers "still under reduced motion"; in practice the global rule above stops the shimmer. Minor wording inconsistency, listed in §10.

**What Settings → Appearance says when the computer already asks** *(10 Dec 2026, P9.66, OD-132)*. When `prefers-reduced-motion: reduce` matches and the app's own switch is off, the switch's line names the operating system's setting: on a Mac, "macOS already has Reduce motion on, so the app keeps still whatever this says." (the setting's name in macOS's Accessibility settings is from Apple's conventions, not checked here: Electron names only `prefersReducedMotion`; *(10 Dec 2026, pass 350, R2)*); on Windows and Linux, as before, "Windows already asks for less movement, so the app keeps still whatever this says." Otherwise the line is "No count-ups, cross-fades or sliding: changes simply appear." on every platform. Source: `osAppearanceWords(platform).stillNote`, `screens/settings/AppearanceSection.tsx`; `tests/renderer/design/mac-words.test.tsx`.

### 3.5 Reduce transparency

On when the app setting is on **or** `prefers-reduced-transparency: reduce` (`ThemeProvider.tsx`). Then: `--surface` and `--surface-raised` become the opaque `solid` colours with alpha 1, `--border` takes `borderStrong` (`variables.ts`); blur 0, saturate 100%, grain 0, sheen 0, `--glass-depth: elev-2` (`index.css`); `.glass-raised`, `.glass-header` and the dialog scrim become opaque or unblurred (`glass.css`); the specular layer cannot show (`glass.css` requires `data-transparency='full'`).

**What Settings → Appearance says** *(10 Dec 2026, P9.66, OD-132)*. The switch's line is "Solid surfaces instead of glass, with stronger edges. Easier on older Macs too." on a Mac and "… Easier on older PCs too." on Windows and Linux, as before. When `prefers-reduced-transparency: reduce` matches and the app's own switch is off, it is "macOS already has Reduce transparency on, so surfaces are solid whatever this says." on a Mac and, as before, "Windows already has transparency effects off, so surfaces are solid whatever this says." elsewhere. Source: `osAppearanceWords(platform).solidPlain` and `.solidNote`, `screens/settings/AppearanceSection.tsx`; `tests/renderer/design/mac-words.test.tsx`.

### 3.6 Density

| Variable | Comfortable (default) | Compact (`html[data-density='compact']`) |
|---|---|---|
| `--row-h` (table rows, TW `h-row`) | 44px | 32px |
| `--pad-sm` / `--pad-md` / `--pad-lg` (TW `p-pad-*`) | 12 / 20 / 28px | 8 / 14 / 20px |
| `--gap-section` (PageHeader bottom margin) | 24px | 16px |

`GlassPanel` padding and `StatTile` padding follow these; `GlassTable` rows use `h-row` unless `dense`, which fixes rows at `h-8` (32px) and tighter cell padding whatever the setting (`ui/GlassTable.tsx`).

### 3.7 Forced colours and print

- **Forced colours (Windows high contrast), current:** `@media (forced-colors: active)` hides the backdrop, grain and specular layers; glass, fields and secondary buttons become `Canvas` / `CanvasText` with a 1px `CanvasText` border and no shadow or blur; primary and danger buttons and `.is-selected` become `Highlight` / `HighlightText` (`styles/glass.css`, end).
- **`prefers-contrast: more`:** handled on a Mac only (P9.74c): under `@media (prefers-contrast: more)` and `html[data-platform='darwin']`, `styles/mac.css` makes `--hairline` the strong hairline at 1px, the glass panels and cards opaque (`--solid-surface`, `--solid-raised`) with no blur, and the status words a mix of their tone with the text colour. Not handled on Windows. **Target (Windows):** raise `textFaint` and hairline alphas, or map to `borderStrong`, under `prefers-contrast: more`. *(11 Dec 2026, pass 359, C1-RC1-R1)* Was: "not handled. **Target:** raise `textFaint` and hairline alphas, or map to `borderStrong`, under `prefers-contrast: more`."
- **Print, current:** Day tokens of the chosen palette, opaque surfaces, `accentActive` as `--accent`, `--accent-text` and `--focus` (`variables.ts` `printVariables()`); `styles/print.css` drops the backdrop, grain, specular, title bar, sidebar, tooltips, toasts and anything `data-print="hide"`, flattens glass, lets `[data-print-flow]` content run over pages, repeats table headers, keeps small cards and rows whole, and uses 14 mm × 12 mm page padding with `@page { margin: 0 }`. Card and page-header actions carry `data-print="hide"`. *(12 Dec 2026, pass 359, C3-RC3-RC-3)* The documents the main process prints to PDF have their own @page rules, untouched by `print.css`; printed from a Mac (platform `darwin`) each numbers its pages, 'Page n of N' in `@bottom-center` in its own footer grey: the invoice and the practice report (P9.74q), the recovery sheet and the vault sheet (P9.74r). The practice report printed from a Mac also puts its footer's text, the product, the licence line and the date at the left and its title at the right, in `@bottom-left` and `@bottom-right` and hides its fixed footer, which printToPDF draws over the tables (P9.74zc). Off a Mac each document is printed as before (`tests/main/print/mac-page-numbers.test.ts`).

### 3.8 Changing palette or mode

A change of palette or resolved mode runs inside `document.startViewTransition` (cross-fade 240ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`), skipped under reduced motion or where view transitions are absent (`theme/apply.ts` `morph()`, `styles/index.css` `::view-transition-*`).

---

## 4. Typography

### 4.1 Typefaces

| Family (CSS name) | File and version | Axes | Licence | Used for | TW |
|---|---|---|---|---|---|
| `InterVariable` | `InterVariable-latin.woff2`, Inter 4.1 from `inter-ui` 4.1.1, subset with every OpenType feature kept (109,336 bytes) | `opsz` 14–32, `wght` 100–900 | SIL OFL 1.1 (`Inter-OFL.txt`) | Every piece of UI and every figure | `font-sans`, `font-display` (same stack) |
| `Source Serif 4` | `SourceSerif4Variable-latin.woff2`, from `@fontsource-variable/source-serif-4` 5.3.1 (122,360 bytes) | `wght` 200–900, `opsz` 8–60 | SIL OFL 1.1, Reserved Font Name "Source" (`SourceSerif4-OFL.txt`) | Page titles, client file headers, empty-state headlines only | `font-serif` |
| System mono | not bundled | — | — | Recovery key boxes, invite codes (10 uses) | `font-mono`: `"Cascadia Mono", Consolas, "SF Mono", Menlo, monospace` |

Both bundled fonts load from the app (`styles/fonts.css`, `font-display: swap`); nothing loads from the network, and the CSP allows `font-src 'self' data:` only (`src/renderer/index.html`). `SOURCES.txt` records why Inter is self-subset: the Google Fonts build drops the `zero`, `ss02` and `cv` features the app uses. Sans fallback stack: `InterVariable, Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`; serif: `"Source Serif 4", Georgia, "Times New Roman", serif` (`tailwind.config.ts`).

The OFL texts are bundled beside the fonts and shown in full on About's Notices card, with `SOURCES.txt` as "The fonts: where they come from" (`screens/about/AboutScreenView.tsx`, `NOTICES`), as `PALETTES.md` §8.5 requires (current, checked for P4.27f, 6 Dec 2026). They are not in `THIRD-PARTY-NOTICES.txt`, which lists the packages the installer ships, as the SBOM does (§9).

### 4.2 Base

`body`: `font-sans`, 14px, line-height 1.5, `antialiased`, `font-optical-sizing: auto`, `text-rendering: optimizeLegibility`; `h1`–`h4` use `text-wrap: balance` (`styles/index.css`). `html lang="en-GB"` (`index.html`).

### 4.3 Type scale as used

`tailwind.config.ts` names one `fontSize` per role (P3.35); each name carries the role's size, and its line height and tracking where the role fixes them. Weight and family are not part of the name: they stay with `font-medium`/`font-semibold` and `font-sans`/`font-serif` (§4.4). Tailwind's own `text-xs`…`text-2xl` are kept beside the names. Screens still write the sizes as Tailwind defaults and arbitrary pixel values; the presenters written in `06_Plan.md` Phases 3G and 3H use the names.

| Role | Name (`text-…`) | Size / line height, tracking | Weight, family | Where |
|---|---|---|---|---|
| Page title (the screen's one `h1`) | `page-title` | 30px / 1.15, −0.015em | 600, **serif** | `ui/PageHeader.tsx` |
| Unlock and setup page title (the full-window screens shown before the shell) | `unlock-title` | 26px / 32px, −0.01em | 600, serif | `components/recovery/UnlockAppView.tsx:101`, `screens/setup/SetupWizard.tsx:89` |
| Empty-state and load-problem headline | `headline` (md), `headline-sm` (sm) | 22px / 32px; 17px / 24px; −0.01em | 600, serif | `ui/EmptyState.tsx`, `ui/LoadProblem.tsx` |
| Stat figure | `stat` | 30px / 1.1, −0.02em | 600, sans | `ui/StatTile.tsx` |
| Hero figures | `hero` (About version), `hero-lg` (licence valid-until), `hero-sm` (valid-until when `compact`, days left) | 40px; 44px / 1.1; 28px / 36px | 600, display, `tabular-nums` | `screens/about/AboutScreen.tsx:87`, `licence/LicenceSummary.tsx:51`, `:79` (days left when `compact` stays `text-xl`) |
| Dialog title | `dialog-title` | 18px / 28px, −0.01em | 600 | `ui/GlassModal.tsx`, `ui/Confirm.tsx` |
| Card title | `card-title` | 15px / 24px, −0.005em | 600 | `ui/GlassPanel.tsx` (`GlassCard`) |
| Body, inputs, md buttons | `body` (= `text-sm`) | 14px / 20px | 400; buttons 500 | throughout |
| Secondary text, labels, sm buttons, tabs | `secondary` | 13px (line height inherited; `leading-5` where set) | label 500 | `ui/Field.tsx`, `ui/Tabs.tsx`, `ui/GlassButton.tsx` |
| Sidebar items | `nav` | 13.5px | 500 | `components/layout/Sidebar.tsx` |
| Hints, errors, badges (md), toasts' second line | `hint` (= `text-xs`) | 12px / 16px | | `ui/Field.tsx`, `ui/GlassBadge.tsx`, `ui/Toast.tsx` |
| Eyebrow (above a title) | `eyebrow` | 11px, 0.16em, uppercase | 600 | `PageHeader`, `GlassCard`, sidebar group headings |
| Table column header | `column` | 11px, 0.08em, uppercase | 600, `fg-muted` | `ui/GlassTable.tsx` |
| Small badges, key caps | `caption` | 11px | 500 | `GlassBadge size="sm"`, `ui/Kbd.tsx` |
| Product name in title bar | `wordmark` | 12.5px, 0.18em | 600 | `components/layout/TitleBar.tsx` |

The 5, 8, 10 and 11.5px sizes (the `BrandMark` monogram, chart and gallery labels) fill no role above and have no name.

Weights in use: 400, 500 (`font-medium`, 207 uses), 600 (`font-semibold`, 154 uses). `font-bold` is not used.

**GAP-UI-04 — no type-scale tokens.** Names in place (P3.35); screens not yet moved onto them. At baseline the renderer uses `text-sm`, `text-xs`, `text-base`, `text-lg`, `text-xl`, `text-2xl` and seventeen arbitrary pixel sizes (`text-[13px]` 276 times, `text-[11px]` 56, `text-[15px]` 26, and 5, 8, 10, 11.5, 12, 12.5, 13.5, 17, 22, 26, 28, 30, 40 and 44px). **Required:** a named scale in `tailwind.config.ts` (`fontSize` with line heights) covering the roles above, and screens using the names.

### 4.4 Serif rule

**Rule:** Source Serif 4 (`font-serif`) only for page titles, client file headers and empty-state headlines (`tailwind.config.ts` comment; `styles/fonts.css`; `PALETTES.md` §8.5). Client file headers inherit it through `PageHeader` (`screens/clients/ClientFileScreen.tsx`).

Current uses: `PageHeader`, `EmptyState`, `LoadProblem`, the `UnlockApp` h1, the setup wizard's h1 (its page title, `text-unlock-title` like Unlock's, `screens/setup/SetupWizard.tsx:89`; Inter `text-2xl` until P3.37, GAP-UI-14), the recovery `SheetPreview` thumbnail, the `BrandMark` monogram and the design gallery.

### 4.5 Figures

| Class / component | CSS | Use | Source |
|---|---|---|---|
| `.tabular` | `font-variant-numeric: tabular-nums lining-nums` | Tables (every `GlassTable` sets it on `<table>`), money, dates, counts | `styles/index.css` |
| `.ref-figures` | `tabular-nums lining-nums slashed-zero`; `font-feature-settings: 'tnum', 'zero', 'ss02'` | Reference numbers: UTR, VAT, company, NI, PAYE, licence and recovery keys. `ss02` tells I, l and 1 apart | `styles/index.css` |
| `<Reference>` | `.ref-figures`, `whitespace-nowrap`, 0.01em tracking, `translate="no"`, optional screen-reader label | Standalone references | `ui/Reference.tsx` |
| `<Amount>` | `.tabular`; £ at 0.85em; pence in `fg-muted`; negatives in brackets | Money | `ui/Amount.tsx` |

Hero figures (`StatTile`) are proportional, as `PALETTES.md` §8.4 asks; during the count-up the animating figure is drawn `tabular`, then the final value is not (`StatTile.tsx` `CountedFigure`). Minor (§10).

---

## 5. Spacing, shape, elevation, glass and motion

### 5.1 Spacing

Tailwind's default 4px-based spacing scale is kept (only `extend.spacing` is added). Density-driven tokens: `row` (`--row-h`), `pad-sm`, `pad-md`, `pad-lg` (§3.6), and `--gap-section` used by `PageHeader`. Common component spacing: card header to body 16px (`mb-4`), card footer 20px above with a hairline and 16px top padding (`GlassCard`), dialog padding 24px (`px-6`, `pt-6`), screen content `px-8 pt-7 pb-10` (§6.1).

### 5.2 Radii

`tailwind.config.ts` names one radius per role (P3.35). Nested shapes keep the study's rule, inner radius = outer minus inset: a 12px segmented track with a 3px inset holds 9px segments.

| Token (`tailwind.config.ts`) | Value | Role | Used today |
|---|---|---|---|
| `rounded-panel` | 24px | Sidebar, main panel, `GlassPanel radius="2xl"` | Yes |
| `rounded-dialog` | 22px | Dialogs, command palette | Not yet (`rounded-[22px]`) |
| `rounded-card` | 16px | Cards, tables, stat tiles, toasts, empty states | Not yet (`rounded-2xl`) |
| `rounded-control-lg` | 14px | lg buttons, page-header icon tile | Not yet (`rounded-[14px]`) |
| `rounded-control` | 12px | md buttons, inputs, selects, segmented tracks | Not yet (`rounded-xl`) |
| `rounded-control-sm` | 10px | sm buttons | Not yet (`rounded-[10px]`) |
| `rounded-segment` | 9px | Segments, pill tabs | Not yet (`rounded-[9px]`) |
| `rounded-tick` | 5px | Tick boxes | Not yet (`rounded-[5px]`) |
| `rounded-full` (Tailwind) | 9999px | Badges, avatars, switches | Yes |

The presenters written in `06_Plan.md` Phases 3G and 3H use the names. What components use today: `rounded-2xl` (16px) for cards, tables, stat tiles, toasts and empty states; `rounded-xl` (12px) for md buttons, inputs, selects, segmented tracks; `rounded-[10px]` for sm buttons; `rounded-[14px]` for lg buttons and the page-header icon tile; `rounded-[9px]` for segments and pill tabs; `rounded-[22px]` for dialogs and the command palette; `rounded-full` for badges, avatars and switches; `rounded-[5px]` for tick boxes.

**GAP-UI-03 — shape tokens defined but bypassed.** Scale named and the unused `shadow-glass` removed (P3.35); screens not yet moved onto the names. At baseline `rounded-card`, `rounded-control` and `shadow-glass` are defined and never used; the effective radius scale (24, 22, 16, 14, 12, 10, 9, 5px, full) lives in component classes. **Required:** name the scale in `tailwind.config.ts` and use the names, keeping the study's nesting rule (inner radius = outer minus inset).

### 5.3 Shadows

| TW shadow | Value | Used |
|---|---|---|
| `shadow-raised` | `var(--inner-highlight), var(--elev-1), var(--elev-pop)` | Skip link and 2 other places |
| `shadow-focus` | `0 0 0 2px rgb(var(--focus) / 0.9)` | Focus on non-button targets (e.g. badges wrapped for a tooltip in `system/backups/BackupTable.tsx`) |

Shadow and highlight colours come from the theme: a drop or inset shadow is drawn in the `--shadow` channel (`rgb(var(--shadow) / a)`, a near-black tinted to the palette, with the component's own strength `a`), and a surface's top-edge highlight in `--highlight` (through `--inner-highlight`). The controls (P3.36), the stylesheets and brand mark (P3.36a) and the swatches in Appearance and the design gallery (P3.36b) are settled so:

| Component | Literal | Settled as |
|---|---|---|
| `Toggle` (on) | Track inset `rgb(0 0 0 / 0.18)`; knob shadow `rgb(0 0 0 / 0.3)` and edge `rgb(0 0 0 / 0.06)` | Token: `rgb(var(--shadow) / 0.18)`, `/ 0.3`, `/ 0.06` |
| `Checkbox` (ticked) | Top-edge highlight `rgb(255 255 255 / 0.2)` on the accent fill | **Exception (pure white).** It lights the accent fill, not a glass surface, so the surface highlight (`--highlight`, tinted and at 0.12 in Night) does not fit; the same white inset is on `.btn-primary`. The accent holds white text (`accentFg`, §2.9) in every palette, so white reads on it |
| `RadioCards` check badge | `bg-black/80`, `text-white`, `ring-white/80`, shadow `rgb(0 0 0 / 0.45)` | **Exception (pure black and white).** The badge sits on a preview of any palette in either mode (Appearance's theme cards), so it must not follow the active theme: a near-solid black disc stands out from light and mid-tone previews, the white ring from dark ones |
| `.btn-primary`, `.btn-danger` hover and press (`styles/glass.css`) | Shade `rgb(0 0 0 / var(--hover-shade))`, `/ var(--press-shade)` | Token: `rgb(var(--shadow) / var(--hover-shade))`, `/ var(--press-shade)` |
| `.btn-primary` top edge (`styles/glass.css`) | `rgb(255 255 255 / 0.2)`, hover `/ 0.32` | **Exception (pure white),** as `Checkbox`: it lights the accent fill, which holds white text (`accentFg`) in every palette, not a glass surface |
| `.btn-danger` top edge (`styles/glass.css`) | `rgb(255 255 255 / 0.16)`, hover `/ 0.22` | **Exception (pure white).** It lights the danger fill, which holds white text in Day; in Night the fill is the soft danger tint and the faint white edge reads as the same glass lip the primary button has |
| `.specular` (`styles/glass.css`) | Pointer sheen `rgb(255 255 255 / 0.06)` | Token: `rgb(var(--highlight) / 0.06)`, the surface highlight's tint |
| Print page and chart texture marks (`styles/print.css`) | `#ffffff` background, stroke and fill | Print token: `--paper` (`255 255 255`, set in the print sheet), `rgb(var(--paper))`. Paper is white whatever the palette, and the texture marks are drawn in the paper colour |
| `BrandMark` top edge (`components/layout/BrandMark.tsx`) | `rgb(255 255 255 / 0.28)` | **Exception (pure white),** as `.btn-primary`: it lights the accent-gradient tile, which holds the white `accentFg` Æ in every palette |
| `AppearanceSection` theme swatch (`screens/settings/AppearanceSection.tsx`) | Top edge `rgb(255 255 255 / 0.28)`; bottom shade `rgb(0 0 0 / 0.25)` | **Exception (pure white and black).** The swatch previews another palette's own deep, accent and sheen colours, outside any theme scope, so it must not follow the active theme: a tinted `--highlight` or `--shadow` would colour every card with the current palette. Plain white lights the top and plain black deepens the bottom of any gradient alike |
| `AppearanceSection` mode preview's accent bar | Top edge `rgb(255 255 255 / 0.22)` | **Exception (pure white),** as `.btn-primary`: it lights the previewed palette's accent gradient, which holds white text (`accentFg`) in every palette |
| `DesignGallery` colour chip (`screens/system/DesignGallery.tsx`) | Top edge `rgb(255 255 255 / 0.18)` | Token: `rgb(var(--highlight) / 0.18)`. The chip shows a token of the active theme on the active theme's glass, so it takes the surface highlight's tint |

### 5.4 Glass layers

From `styles/glass.css` (recipe in `PALETTES.md` §7):

| Layer | Class | Fill | Edge and depth | Blur |
|---|---|---|---|---|
| L0 field | `.app-backdrop` (fixed; `.backdrop-contained` inside previews) | 145° gradient `backdrop-1 → 2 → 3`, `glow-1` at 6% −8%, `glow-2` at 50% 112% | — | — |
| Grain | `.app-grain` (fixed, z 40) | inline SVG `feTurbulence` 0.8, 2 octaves, at `--grain-opacity`, blend `--grain-blend` | — | — |
| L1 panel | `.glass-panel`, and `.glass` at top level | `--surface` at `--surface-alpha`, plus `--tint` and the sheen gradient | 1px `--hairline`, `--inner-highlight`, `--glass-depth` | `--glass-blur`, `--glass-saturate` |
| L2 card | `.glass` inside `.glass-panel`, `.glass` or `.glass-raised` | `--surface-raised` at its alpha | `--inner-highlight`, `--elev-1`, `0 10px 28px -18px` shadow | none (the panel already blurred) |
| L3 float | `.glass-raised` (menus, popovers, dialogs, toasts, tooltips) | `--surface` at 1.3 × alpha (max 0.96) under a `--surface-raised` wash; opaque under Reduce transparency | `--hairline-strong`, `--elev-1`, `--elev-pop` | `--glass-blur-pop` |
| Scrim | `.dialog-scrim` | `--scrim` | — | 3px (off under Lite and Reduce transparency) |
| Well | `.glass-sunken` (inputs, tracks, segmented controls) | `--surface-sunken` at its alpha | `--hairline`, inset shadow | — |
| Sticky header | `.glass-header` | `--header-fill` | — | 14px (opaque under Reduce transparency) |
| Selection | `.is-selected` | `accent-soft` | 3px inset bar in `--focus` at the start | — |
| Chosen segment | `.segment-on` | `--segment-on` | inner highlight, `elev-1`, small shadow | — |

### 5.5 Motion

| Token / behaviour | Value | Source |
|---|---|---|
| Easing `ease-glass` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | `tailwind.config.ts` |
| `animate-fade-in` | 160ms ease-out | ″ |
| `animate-dialog-in` | 220ms, from 8px down and 0.98 scale | ″ |
| `animate-toast-in` | 240ms, from 10px down and 0.98 scale | ″ |
| `animate-pop-in` | 160ms, from 4px up and 0.98 scale | ″ |
| `animate-rise-in` | 260ms, from 6px down | ″ (full-screen pages, `layout/FullScreen.tsx`) |
| `animate-shimmer` | 1.6s linear, infinite | ″ (`Skeleton`, `StatTile` loading) |
| Focus ring draw-in | 120ms | `styles/index.css` |
| Button press | translate 1px down; hover lift `--hover-lift` (Night −1px); 140–160ms | `styles/glass.css` `.btn` |
| `.lift` (clickable surfaces) | translate −1px, stronger highlight and shadow, 200ms | ″ |
| Check stroke draw | 260ms | ″ `.check-draw` |
| Theme cross-fade | 240ms | `index.css`, `theme/apply.ts` |
| Stat count-up | 600ms ease-out cubic, once per tile label per session; a 750ms timer lands the real figure if frames stop | `lib/design/countUp.ts` (`useCountUp`), `ui/StatTile.tsx` |
| Pointer specular | 6% white radial, 34rem, opacity fade 420ms; Full effects, motion and transparency all on; written in an animation frame, no re-render | `lib/design/specular.ts` (`useSpecular`), `glass.css` `.specular` |
| Splash | hold 620ms + fade 280ms, once per start; skipped by any key or click; none under reduced motion | `layout/Splash.tsx` |
| Progress ring | `stroke-dashoffset` 400ms | `ui/ProgressRing.tsx` |

---

## 6. Layout

### 6.1 The window and shell

| Element | Current value | Source |
|---|---|---|
| Window | 1360 × 860 default; minimum 1024 × 680. *(10 Dec 2026, P9.67, OD-132)* On a Mac only, the window opens on the display under the pointer, in the middle of its work area (the display less the menu bar and the Dock, in points): 80% of the work area wide and 86% tall, never under 1360 × 860 nor over 1920 × 1240, and never larger than the work area. That is 1360 × 860 on the 14-inch MacBook Pro's panel at Default (work area about 1512 × 875), about 1382 × 869 on the 16-inch, 1440 × 913 on the 14-inch at More Space, and 1920 × 1240 on a Pro Display XDR at its default (3008 × 1692 points). *(11 Dec 2026, P9.67f)* The rule is for any display, read at run time: on a 27-inch 5K display (the Studio Display or Studio Display XDR Apple sells since 3 March 2026, 2560 × 1440 points at their default) it is 1920 × 1157, 1360 × 805 at its 1600 × 900 scaling, 1638 × 909 at 2048 × 1152, 1920 × 1240 at 2880 × 1620 and 3200 × 1800, and 1360 × 1240 upright; on an ultrawide or wide work area 1920 × 1157, centred; on a 13-inch panel of 1204 × 753 points (a calculation) the whole work area. The Pro Display XDR stays one display among others. Was: the sizes named only the MacBook Pro's panels and the Pro Display XDR. The minimum there is 1024 × 680, or the work area where that is smaller (OD-132 (7)): on the 14-inch panel at Larger Text (1024 × 665 points, a work area of about 1024 × 558) the window opens at the work area's size, whole on screen, and may be made no smaller. The minimum follows the display the window is on: it is looked at again when the window has moved and when a display is added, removed or changed, and only the minimum changes, never the window's size or place. *(11 Dec 2026, P9.67f)* After a display is added, removed or changed, a window larger than its display's work area is made no larger than the work area and moved inside it (macOS trims only the height), except in full screen; a drag still changes only the minimum. Was: "and only the minimum changes, never the window's size or place" with no exception. Each display is a line in the app's log when the window opens (`display: internal "Built-in Liquid Retina XDR Display" 1512x982 @2x 120Hz P3 30-bit, work area 1512x875`: the name when Electron gives one, and P3 only when Chromium's colour space names it, otherwise Chromium's own text, P9.67f; was `display: internal 1512x982 @2x 120Hz P3 30-bit, work area 1512x875`, with sRGB for any other), read from Electron's `screen` at run time, never from a table of models (OD-132 (6)). Screens in a window under 680 points tall are untested until P9.69. *(11 Dec 2026, P9.67g)* The unlock and in-use windows, which open before the main window, also open on the display under the pointer on a Mac, no larger than its work area (the unlock window's 620-point minimum is cut to 558 on the 14-inch panel at Larger Text). On Windows and Linux nothing changes: the four values stay, no place is given, and `screen` is never read (`tests/main/app/displays.test.ts` opens the window on each and holds every option) | `src/main/app/window.ts:367–370` (`createMainWindow`); on a Mac `src/main/app/displays.ts` (`windowGeometry`, `displayLine`, `followDisplays`). *(10 Dec 2026, P9.67, P9.67b)* Was: "`src/main/app/window.ts:113–116`", then `:338–341` between P9.67 and P9.67b |
| Title bar | 40px (`--titlebar-height`), the drag region; native window controls via `titleBarOverlay` on Windows and Linux (right padding from `env(titlebar-area-*)`); macOS 78px left inset. *(11 Dec 2026, P9.67d, OD-132)* The left padding is the header's own 20px (`pl-5`) on every platform; the `.titlebar` rule sets none. On a Mac the title bar leaves 78px at the left for the traffic lights, except in macOS full screen, where they are hidden: `<html>` then carries `data-fullscreen="true"` (§2.1 step 4), the 78px rule (`html[data-platform='darwin']:not([data-fullscreen='true']) .titlebar`) no longer matches, and the header's 20px applies again, so no gap is left and no value is copied. Leaving full screen brings the 78px back. On Windows and Linux the rule never matches and the attribute never appears. Held by `tests/renderer/design/mac-guard.test.ts` and the smoke's step *Mac title bar inset (renderer only)*; on the Mac itself it is P9.69's to look at (full screen, no gap at the left) | `window.ts`, `glass.css` `.titlebar`, `theme/full-screen.ts` |
| Title bar content | `BrandMark` 22px, product name, firm (licence holder) name; centred "Go to…" button (30px tall, max 26rem, named "Go to a client or a screen" with `aria-keyshortcuts`), its `Ctrl K` hint drawn over the button's right end by an `aria-hidden` sibling that takes no pointer events, so the button's visible text, which its name must contain, is "Go to…" alone (WCAG 2.5.3; P4.13b); Assistant icon button; notification bell. *(12 Dec 2026, pass 359, C3-RC3-RC-3)* On a Mac only (`useTitleBar()` gives each, `TitleBarView` draws them): while the Mac is offline, before the Assistant, a `role="status"` *Offline* badge (GlassBadge's warning tone, WifiOff icon) whose hint and screen-reader text are `OFFLINE_HOLD`, 'HMRC and Companies House checks wait until the Mac is back online.' (P9.74o; it follows `navigator.onLine` and the window's online and offline events); after the Assistant, a *Presenting mode* icon button (Presentation icon, `aria-pressed`, ⇧⌘P, `aria-keyshortcuts` 'Meta+Shift+P', tooltip 'Hide other clients while presenting ⇧⌘P'), raised with the secondary variant while on (P9.74l); and the bell wrapped in a `data-private` span, so its count is blurred while presenting (P9.74l), and its open panel's subtitle and list, drawn in a portal on `<body>`, carry `data-private` too (P9.74z). On Windows and Linux the title bar is as before (`tests/renderer/design/presenting.test.tsx`'s inline snapshot, `offline.test.tsx`, `presenting-bell.test.tsx`) | `layout/TitleBar.tsx`; on a Mac also `layout/useTitleBar.ts`, `layout/TitleBarView.tsx`, `notifications/NotificationBellView.tsx` |
| Shell | Column: title bar, then a row with 12px gap and 12px side and bottom padding (`gap-3 px-3 pb-3`) | `layout/AppShell.tsx` |
| Sidebar | `<nav aria-label="Main">`, `.glass-panel`, **244px** wide, `rounded-panel`; items 32px tall and 2px apart, 13.5px with 17px icons; group headings 16px tall (the line alone) with 4px clear above them (between groups) and 4px below (to their rows), so that a 24px circle on a heading's centre touches no row and the heading passes WCAG 2.2's target size (2.5.8) by spacing (P4.13a; they were 20px, 4px above the text and none below, which the smoke test's axe scan failed), and 4px at each end of the list, room for a whole focus ring, so that sixteen entries (OD-67) and the footer fit a 1360 × 860 window at 100% without the list scrolling, in either density (34px rows before OD-67); active item `segment-on` plus a 3px × 20px accent bar; groups fold per person; footer with the person's avatar, name, role and Sign out button, the mode switch, and a "Version …" link to About | `layout/Sidebar.tsx` |
| Main panel | `<main id="main" tabIndex={-1}>`, `.glass-panel`, `rounded-panel`, carries the pointer specular; scrolls with `scrollbar-gutter: stable`. It is one scrolling box around every screen: opening another route (from the sidebar, Go to…, a link, the menu, back or forward) shows the new screen from the top, and a change of the same route's params (a tab, a section, a filter in the address) keeps the scroll (P3.94q) | `AppShell.tsx` |
| Content column | centred, **max-width 1360px**, padding 32px sides, 28px top, 40px bottom | `AppShell.tsx` |
| Banner stack | Licence banner, database status banner, recovery prompt, 12px apart, 16px above the screen; hidden when empty | `AppShell.tsx` |
| Full-screen pages (sign-in, setup, unlock) | backdrop and grain, title bar with mark and name, content centred at **max-width 32rem** (`max-w-lg`) | `layout/FullScreen.tsx` |

### 6.2 Overlay widths

| Overlay | Width | Source |
|---|---|---|
| `GlassModal` `sm` / `md` (default) / `lg` / `xl` | 28rem / 36rem / 48rem / 64rem | `ui/GlassModal.tsx` |
| Confirm dialog | 28rem | `ui/Confirm.tsx` (`ConfirmDialog`) |
| Command palette | 38rem, placed at 12vh from the top; results max 55vh | `layout/CommandPalette.tsx` |
| Toast | 23rem (max `100vw − 2rem`), bottom right 16px; at most 5 kept | `ui/Toast.tsx` (`ToastStack`); `stores/toast.ts` keeps the five |
| Tooltip | max 20rem (`max-w-xs`) | `ui/Tooltip.tsx` |

### 6.3 Stacking order

| z | Layer | Source |
|---|---|---|
| 0 | `.app-backdrop` | `glass.css` |
| 10 | Shell row, sidebar | `AppShell.tsx`, `Sidebar.tsx` |
| 20 | Title bar | `TitleBar.tsx` |
| 40 | `.app-grain` | `glass.css` |
| 50 | Dialog layers (each its own element at the end of `<body>`); skip link when focused | `ui/Dialog.tsx` (the scrim's `z-50`), `lib/design/dialog.ts` (`useDialog` makes and appends each layer), `AppShell.tsx` |
| 70 | `ToastStack`, mounted by `layout/Toaster` (`data-inert-exempt`, outside the app root) | `ui/Toast.tsx` |
| 80 | Tooltip | `ui/Tooltip.tsx` |

### 6.4 Breakpoints

`tailwind.config.ts` does not set `screens`, so Tailwind 3.4's defaults apply: `sm` 640px, `md` 768px, `lg` 1024px, `xl` 1280px, `2xl` 1536px. Uses at baseline (a variant prefix followed by a utility, in `src/renderer/src`): `sm:` 76, `md:` 27, `lg:` 26, `xl:` 37, `2xl:` 0. `GlassTable` columns may set `hideBelow: 'md' | 'lg' | 'xl'`; `RadioCards` `columns={4|5}` add `xl:` columns.

**GAP-UI-05 — breakpoints do not describe the space screens get.** Breakpoints measure the window, but screens live in the main panel (window minus the 244px sidebar, three 12px gaps and 64px of padding). With the 1024px minimum window, `sm`, `md` and `lg` always match at 100% zoom, so `hideBelow: 'md'` and `'lg'` only take effect when the person zooms in (View → Zoom in, `src/main/release/menu-template.ts`). **Required:** container queries on the main panel (or breakpoints restated as panel widths), and a check that every screen works at 1024 × 680 at 100%, 125% and 150% zoom.

---

## 7. Components

### 7.1 Rules for every component

| Rule | Status | Source |
|---|---|---|
| Screens use `@renderer/components/ui` and nothing else for surfaces and controls | Current (convention) | `ui/index.ts`, `docs/ARCHITECTURE.md`, `docs/DOMAINS.md` |
| Props only ever gain optional additions; each prop is documented in the component file | Current | `ui/index.ts` header; `docs/DOMAINS.md` |
| Every component is shown in every state in the design gallery | Current as stated in the `ui/index.ts` header; not checked state by state for this document (unverified) | `ui/index.ts` header; `screens/system/DesignGallery.tsx` |
| No component hard-codes a colour | Mostly current: GAP-UI-02's list is settled by P3.36 to P3.36b, each literal a token or a documented pure-white/black exception (§5.3); outside that list, `NotificationBell`'s urgent count draws `text-white` on the danger fill (`Tabs`' `#000` is a mask, not a colour) | `palettes.ts` header, `docs/ARCHITECTURE.md` |
| A save button is a `WriteButton` so it explains itself while read-only | Current | `docs/BUILDING.md`, `licence/WriteButton.tsx` |
| Destructive actions confirm through `useConfirm()`, never `window.confirm` | Current | `stores/confirm.ts`, `ui/Confirm.tsx` (`ConfirmDialog`), `docs/ARCHITECTURE.md` |
| Components in `components/ui` are presentational; data fetching lives in screens or hooks | Target for shell components; see GAP-UI-15 | `CLAUDE.md` "State Separation" |

**Screen layering (OD-2, decided strict by the owner on 22 Nov 2026; GAP-UI-15).** Every screen is split into three layers:

| Layer | Holds | May import |
|---|---|---|
| Presenter `*View.tsx` | JSX only: props in, callbacks out. Under OD-2 (a) strict it holds no hooks except visual ones (`useId`, focus handling, `useReducedMotion`); no `useState`, `useEffect`, queries or stores | `components/ui`, `lib/format`, types, `@shared/domain` |
| Screen hook `use<Screen>.ts` | Queries, mutations, events, invalidation through the domain's `…_QUERIES` constant, form state, server-error-to-field mapping, shared validators, and ephemeral UI state (open/closed, hover, which tab) | `lib/api.ts`, stores, `@shared/domain` |
| Container (the screen's default export) | Calls the hook; chooses `Loading` / `LoadProblem` / `EmptyState` / the view | the hook, the view, `components/ui` |

- A screen's own zustand store lives beside the hook that owns it (`screens/<area>/…State.ts`, GAP_ANALYSIS D-01), not in `stores/`, and is never imported by a presenter or by `components/ui`; only the screen hook reads it. `stores/` keeps the app-wide stores: session, router, and the toast queue and the pending questions (`stores/toast`, `stores/confirm`), which hooks import (`toast`, `useConfirm`, `confirmAction`) and `components/layout`'s `Toaster` and `ConfirmHost` host (OD-121 (a)).
- Container exception: small connected components that exist to read one value everywhere, `WriteButton` and `ReadOnlyNote` (`components/licence/WriteButton.tsx` and `ReadOnlyNote.tsx`, both through `useReadOnly()` in `components/licence/useLicence.ts`), are containers by this definition and stay as they are.
- Design-system primitives (P3.170c to P3.170k): a `components/ui` primitive's ephemeral state and effects (its layer, focus and keys, open/closed, scrolling, timers, typed text, sort and row focus) live in its hook under `src/renderer/src/lib/design/`, one module per primitive, and the primitive calls that hook as its own container, the way a screen's container calls `use<Screen>`. A hook kept in `components/ui` would still be flagged, because the presenter rule covers `components/ui/**/*.{ts,tsx}` whole. `lib/` takes nothing from `components/` at run time (a hook takes a primitive's types with `import type`), and no module's name ends in `State`, which the rule's `**/*State` pattern refuses. A primitive re-exports what its callers already take from it, so `ui/index.ts`'s exports keep working (`ui/Dialog.tsx` re-exports `dialogOpen` from `lib/design/dialog.ts`). The modules are `dialog.ts` (`useDialog`), `tabs.ts` (`useTabs`), `tooltip.ts` (`useTooltip`), `toastCard.ts` (`useToastCard`), `moneyInput.ts` (`useMoneyInput`), `glassTable.ts` (`useGlassTable`), `countUp.ts` (`useCountUp`, with the count-up's helpers), `checkbox.ts` (`useIndeterminate`) and `specular.ts` (`useSpecular`, moved whole from `components/ui`; `ui/index.ts` exports it from there), each made by its task in P3.170c to P3.170k. With P3.170k done, no file in `components/ui` calls `useState` or `useEffect`, and `npx eslint src/renderer` reports no presenter-rule problem. The state has not left the primitives: each still runs it, through its hook, and the rule reports nothing in them because it flags only what its own files call. OD-2 (a) strict is worded for a presenter (`*View.tsx`); the owner decided on 2 Dec 2026 that a primitive may be its own container in this way (OD-120 (a), `06_Plan.md`), and the rule is an error since P3.170.
- The presenter rule (`presenter/no-restricted-imports` and `presenter/no-restricted-syntax` in `eslint.config.mjs`, added by P3.2) flags a presenter or a file in `components/ui` that imports `lib/api`, an app-wide store or a `*State` module (`EmptyState` aside) by any path, alias or relative, with or without a file suffix (the patterns `**/lib/api`, `**/lib/api.*`, `**/stores`, `**/stores/**`, `**/*State` and `**/*State.*`, since P3.170v; until then it named `lib/api` and the stores by their alias paths only), or `zustand`, `@tanstack/react-query` or `@tanstack/query-core` or a path under one of them, or calls one of React's state and effect hooks: `useState`, `useReducer`, `useSyncExternalStore`, `useEffect`, `useLayoutEffect` or `useInsertionEffect` (`useState` and `useEffect` since P3.2, the other four since P3.170w). It reads every `import` and `export … from`, `import type`, `export type` and `export *` included. It warned until P3.170 made it an error, so `npm run lint` fails on such a file. `tests/tools/presenter-rule.test.ts` tries the rule on text, under a `*View.tsx` path, a `components/ui` path and paths it leaves alone (P3.170w), with the relative paths, suffixes and subpaths since P3.170v.
- What the rule does not match (checked on 3 Dec 2026, after P3.170v). `no-restricted-imports` does not check a dynamic `import()`, so one passes whatever its path: `HomeScreenView.tsx` and `CommunicationsScreenView.tsx` load a chart and a tab that way, and no rule file loads the API, a store or a query library so. A sibling import written from inside `lib/` or `stores/` (`./api`, `./toast`) is not matched either, and no rule file sits in either folder. With OD-121 (a) built (P3.170n to P3.170v; the owner's decision of 2 Dec 2026, `06_Plan.md`), no `*View.tsx` or file in `components/ui` imports `lib/api` or a store by any path: `LoadProblem` takes `errorMessage` from `lib/errors.ts`, `ToastStack` and `ConfirmDialog` draw the toasts and the question from props, and `ui/index.ts` no longer hands out `toast`, `Toaster`, `useConfirm`, `confirmAction` or `ConfirmHost`. The state-and-effects half reads a hook by the name it is called under: it matches a call to one of its six hooks, bare or as a member (`React.useState(…)`), so one imported under another name or called through a stored reference passes the lint, as do `useTransition` and `useDeferredValue`, which it does not name. The layer table above still forbids them in a presenter, and no rule file (134 Views, 37 files in `components/ui`) has one today.

### 7.2 Universal states

Every interactive component must support the states below. "Current" columns say how each is drawn today.

| State | Required behaviour | How it is drawn today |
|---|---|---|
| Default | Token colours only | Variant classes in `glass.css` and Tailwind tokens |
| Hover | A visible change that never relies on colour alone; Night lifts rather than lightening the accent | Primary and danger buttons: Day shade (`--hover-shade` 0.08), Night −1px lift and stronger shadow; secondary `text/0.07` wash plus the lift; ghost `fg/0.07`; fields border `text/0.28`; rows `fg/0.035`; `.lift` surfaces −1px |
| Focus-visible | 2px `--focus` ring with a 2px gap, on every focusable element | Global `:focus-visible` outline (`index.css`); fields: `--focus` border and 3px ring at 0.22 (`.field-control`); tick boxes: outline on the drawn box; table rows: accent tint and 3px bar. Some controls draw their own flush `ring-2` with no gap instead (GAP-UI-16) |
| Active (pressed) | Immediate feedback | `.btn` translates 1px; primary fills `accent-active`; secondary `text/0.11`; danger `--press-shade` |
| Selected / checked | Never colour alone | `segment-on`, `tint-accent` + ring + check (RadioCards), accent fill + tick (Checkbox), knob position (Toggle), 2px underline (line Tabs), `aria-selected` / `aria-checked` set |
| Disabled | Not operable, visibly dimmed, `cursor: not-allowed` | Native `disabled`: buttons 0.5 opacity, fields 0.55, segments and tabs 0.4, radio cards 0.5 |
| Loading | Says what is loading; stops repeat actions | `GlassButton loading`: spinner, `aria-busy`, disabled, look kept, `cursor-progress`; `Loading` (`role="status"`); `StatTile loading`; `GlassTable loading`; `Skeleton` (decorative, pair with a status) |
| Error | A sentence saying what is wrong, tied to the control | `Field error` → `aria-invalid`, danger border, message with icon in an `aria-live="polite"` paragraph linked by `aria-describedby`; `Field warning` for a note that does not stop saving; `LoadProblem` (`role="alert"`, Try again); `toast.error` (assertive); `ScreenBoundary` replaces a crashed screen with a `LoadProblem` |
| Read-only (licence) | Still reachable, explains why, offers the way out | `WriteButton`: `aria-disabled="true"`, `data-read-only`, 0.5 opacity, stays in the Tab order, tooltip with the reason, a press shows `toast.info` with "Open Licence"; `ReadOnlyNote` above forms |
| Read-only (field) | Distinguishable from editable | **Not styled:** `readOnly` passes through to `<input>` but `.field-control` has no `[readonly]` style. **Target:** a read-only field style (no hover border, muted fill) |

### 7.3 Inventory: `components/ui` (exported from `ui/index.ts`)

| Component | Purpose | Props that matter (defaults) | States and accessibility |
|---|---|---|---|
| `GlassPanel` | Base surface of every panel, card and section | `as` (div, section, article, aside, header, footer, nav, li, form); `tone` (`default`, `raised`, `sunken`, `accent`, `success`, `warning`, `danger`, `info`); `padding` (`none`, `sm`, `md`*, `lg`, density-driven); `radius` (`md` 12, `lg` 16, `xl`* 16, `2xl` 24); `interactive` (lift + pointer); `specular` | `interactive` needs a role and key handler or a button inside (doc comment) |
| `GlassCard` | Panel with header (eyebrow, title, subtitle, actions) and footer | `title`, `subtitle`, `eyebrow`, `actions` (`data-print="hide"`), `footer`, `headingLevel` (2, 3*, 4), `as` default `section` | Heading level chosen by caller |
| `GlassButton` | The app's button | `variant` (`primary`, `secondary`*, `ghost`, `danger`); `size` (`sm` 32px, `md`* 36px, `lg` 44px); `icon` (lucide), `iconPosition`, `iconOnly`, `loading`, `fullWidth`; `type` defaults to `button` | All states in §7.2; `iconOnly` requires `aria-label` (doc comment, not enforced) |
| `GlassBadge` | Status or count pill | `tone` (`neutral`*, `accent`, `success`, `warning`, `danger`, `info`), `size` (`sm` 20px, `md`* 24px), `icon`, `dot` | Text always says what the tone means |
| `Dialog` | Primitive under modals, confirm and command palette | `open`, `onClose`, `labelledBy` or `label`, `describedBy`, `role` (`dialog`*, `alertdialog`), `initialFocus`, `closeOnBackdrop`*, `closeOnEscape`*, `placement` (`center`*, `top`) | Own layer at the end of `<body>`; everything else `inert`; Tab wraps; Escape and backdrop close (top dialog only); first focus: `initialFocus` → `[data-autofocus]` (not `="false"`) → first control that is not the close button → panel, except that a read-only note (`ReadOnlyNote`, `[data-read-only-note]`) holding that first control keeps it from a marked field below (P4.12aa), and a `[data-autofocus]` control that arrives while it is the top dialog (a next step, or content once loaded) takes focus then (P4.12a); focus returns on close; `dialogOpen()` lets shell shortcuts stand aside |
| `GlassModal` | Titled dialog with body and footer | `title` (names it), `description` (describes it), `size` (`sm`, `md`*, `lg`, `xl`), `footer` (main action last), `onSubmit` (wraps in a `noValidate` form), `closeOnBackdrop`, `hideCloseButton`, `role` | Close × is `GlassButton` ghost `aria-label="Close"` |
| `ConfirmDialog` | Asking before going ahead: draws one question from props. Taken from `ui/Confirm.tsx`, not the index, which exports only its `ConfirmOptions` type (P3.170u); a hook asks with `useConfirm()` or `confirmAction()` from `stores/confirm`, and `layout/ConfirmHost` shows the question (§7.4) | `options` (`ConfirmOptions`: `title`, `body`, `confirmLabel` (named for the action), `cancelLabel` ("Cancel"), `tone` (`default`, `danger`)), `onAnswer(value)` | `alertdialog`; danger puts first focus on Cancel; answers `false` on Cancel, Escape or outside click; the store's queue asks one at a time |
| `ToastStack` | Transient messages: draws the toasts it is given. Taken from `ui/Toast.tsx`, not the index, which exports only its `ToastOptions` and `ToastTone` types (P3.170t); a hook adds one with `toast.success/info/warning/error(message, { description, durationMs, action })` from `stores/toast` (`toast.dismiss(id)` takes it away), and `layout/Toaster` shows them (§7.4) | `items` (`ToastItem[]`), `onDismiss(id)` | 5s (errors 9s), `0` = until dismissed; pauses on hover or focus; errors in an `aria-live="assertive"` list, others `polite`; stays live while a dialog is open (`data-inert-exempt`) |
| `GlassTable` | Data table on glass | `caption` (required; `showCaption`), `columns` (`id`, `header`, `cell`, `sortValue`, `align`, `width`, `hideBelow`), `rows`, `rowKey`, `onRowClick` + `rowLabel`, `sort`/`onSortChange` or `initialSort`, `selectedKeys`/`onSelectionChange`, `highlightKey`, `empty`, `loading`, `stickyHeader`*, `maxHeight`, `dense` | Sort cycles asc → desc → none, `aria-sort`; UK collation, nulls last; roving `tabIndex` on rows, ↑ ↓ Home End, Enter opens, Space ticks; header tick box is indeterminate for some; the `highlightKey` row (the record a link points at) takes the selection's accent tint and bar with `aria-current="true"` and is scrolled to the middle of the view as it is first drawn, not again on a re-render or re-sort (P5.35a); empty fallback "Nothing to show here yet." |
| `Field` + `useFieldControl` | Label, hint, error, warning around a control | `label`, `hint`, `error`, `warning`, `required`, `optional` (shows "(optional)"), `labelHidden`, `id` | Wires `id`, `aria-describedby`, `aria-invalid`, `required` into the control |
| `TextInput` | Text box | `invalid`, `leading`, `trailing`, `size` (`sm` 32px, `md`* 36px); all input attributes | `.field-control` states |
| `TextArea` | Multi-line text | `invalid`, `rows` (4) | Vertical resize |
| `Select` | Native drop-down | `value`, `onChange(value)`, `options` (`value`, `label`, `disabled`), `placeholder` (empty first choice, disabled when `required`), `invalid`, `size` | Native keyboard and screen-reader behaviour; options themed via `select option` rule |
| `DateInput` | Civil date `YYYY-MM-DD` | `value` / `onChange` (null when cleared or invalid), `min`, `max`, `invalid` | System date picker over the whole icon area (`index.css`) |
| `MoneyInput` | Pounds in, whole pence out | `value` (pence or null), `onChange`, `allowNegative`, `label` (names the amount in errors), `onValidityChange`, `invalid` | `inputMode="decimal"`, `£` leading, tabular; shows typed text while editing or wrong, tidies to `1,250.00` on blur; `onChange` not called until valid |
| `Checkbox` | Tick box | `checked`, `onChange`, `label` or `aria-label`, `description`, `indeterminate`, `disabled` | Native input underneath; tick draws in |
| `Toggle` | Setting that applies at once | `checked`, `onChange`, `label` (always given), `description`, `labelHidden`, `disabled` | `role="switch"`, `aria-checked`, labelled and described; 46 × 26px |
| `Segmented` | Mutually exclusive choices in a row | `value`, `onChange`, `options` (`label`, `icon`, `hint`, `disabled`), `label` (group name), `iconOnly`, `size` (`sm` 28px, `md`* 32px), `fullWidth`, `tooltipSide` | `role="radiogroup"`/`radio`, roving `tabIndex`, arrows, Home, End; icon-only choices get a tooltip and `aria-label` |
| `RadioCards` | Choices as cards (themes, modes) | `value`, `onChange`, `options` (`label`, `description`, `preview`, `disabled`), `label` or `labelledBy`, `columns` (2, 3*, 4, 5), `choiceAttribute` | As `Segmented`, plus ↑ ↓ |
| `Tabs` | Tab list with one panel | `tabs` (`id`, `label`, `icon`, `badge`, `disabled`), `value`, `onChange`, `label`, `variant` (`line`*, `pill`), `idBase`, `panelClassName` | `tablist`/`tab`/`tabpanel` wired with ids; ← → Home End; overflowing strip scrolls, fades the cut-off end and shows chevron buttons (`tabIndex=-1`) |
| `SearchInput` | Search box | `value`, `onChange`, `label` (accessible name), `placeholder`, `onSubmit` (Enter), `shortcut` (key hint), `size` | `role="searchbox"`; Escape clears; clear button "Clear the search" |
| `PageHeader` | Top of every screen | `title` (the one `h1`), `subtitle`, `eyebrow`, `icon`, `actions` (main one last, `data-print="hide"`), `children` (tabs, filters) | Serif title |
| `StatTile` | One real figure with label | `label`, `value` (pre-formatted), `hint`, `icon`, `tone`, `trend` (`direction`, `label`, `good`), `onClick` (becomes a button), `loading`, `countUp`* | Count-up hidden from screen readers, which hear the figure; loading placeholder `role="status"` "Loading {label}". A tile spans three rows of its parent grid as a subgrid (label, figure, hint; `ui/StatTile.tsx:81`, P3.94g), so a row of tiles lines up when a label or hint wraps, and a tile sits only in a grid of tiles |
| `EmptyState` | Nothing yet, always with the next step | `title`, `body`, `icon` (Inbox), `action`, `size` (`sm`, `md`*), `tone` (`accent`*) | Serif headline (`h2`) |
| `Loading` | Something is on its way | `label` ("Loading…"), `size`, `inline` | `role="status"`, `aria-live="polite"` |
| `LoadProblem` | Could not load, with Try again | `title` ("This couldn’t be loaded"), `error` or `message`, `onRetry`, `retrying`, `size` | `role="alert"` |
| `Tooltip` | Short hint on hover and focus | `content`, `children` (one focusable element), `side` (`bottom`*), `delayMs` (350; focus shows at once), `describe`* (adds `aria-describedby`), `disabled` | `role="tooltip"`; Escape hides; see GAP-UI-10 |
| `Avatar` | Initials or picture | `name`, `size` (`xs` 24, `sm` 28, `md`* 36, `lg` 48px), `src`, `decorative` | `role="img"` named, or hidden when decorative |
| `ProgressRing` | Progress or score | `value`, `max` (100), `label`, `size` (44), `thickness` (4), `showValue`, `tone` (`accent`*) | `role="progressbar"` with min, max, now |
| `Kbd` | Key or combination | `keys` or `children` | `<kbd>` |
| `VisuallyHidden` | Screen-reader-only text | span attributes | `sr-only` |
| `Amount` | Money | `pence`, `whole`, `symbol`*, `negative` (`brackets`*, `minus`), `fallback` ("—") | Screen readers hear "minus £12.50"; visual text `aria-hidden` |
| `Reference` | Reference numbers | `children`, `label` | `translate="no"`, optional screen-reader label |
| `Skeleton` | Shape of what is loading | `lines` (1), `width` ("60%"), `height` (12) | `aria-hidden`; pair with a status |
| `useSpecular` | Pointer highlight hook | `(ref, enabled)` | Full effects only |
| `Tone` (type) | Shared tone names | — | `ui/tones.ts` |

\* = default.

### 7.4 Inventory: other component folders

| Folder / component | Purpose | Props that matter | Notes |
|---|---|---|---|
| `licence/WriteButton` | Every save button | All `GlassButton` props | §7.2 read-only state; while licence status is loading it behaves as a plain button (main refuses a save anyway) |
| `licence/ReadOnlyNote` | Calm line above a form while read-only | `what` ("add clients") | `info` tint, Lock icon, button to the Licence screen ("Enter a licence key" for partners and managers, else "See the licence"); renders nothing when writable |
| `licence/LicenceBanner` | Shell banner: trial, reminder (30 days), grace (3 days), read-only | none | Hidden on the Licence screen and while more than 30 days remain; trial banner hideable for the session (`sessionStorage` `aeterna.licence.trialBannerHidden`) |
| `licence/LicenceSummary`, `LicenceNotices` | Validity date, days left, holder; current notices | `status`, `firmName`, `compact`; `machineCode` | Uses `ProgressRing`, `GlassBadge` |
| `licence/KeyEntry` | Paste, check and enter a licence key | `onEntered`, `firstFocus` (marks the box for the surrounding step's first focus), `development` | Refusals are sentences under the box; `.ref-figures` text area |
| `licence/KeyHistory` | Keys entered on this PC | `keys`, `canEnterKeys` | `GlassTable` with `Reference` |
| `licence/useLicence` | `useLicenceStatus()`, `useReadOnly()`, `useCanEnterKeys()` | — | Hooks |
| `session/PasswordField` | Password box with Show/Hide, Caps Lock note, strength guide | `label`, `value`, `onChange`, `autoComplete` (`current-password`, `new-password`), `hint`, `error`, `strength`, `initiallyShown`, `inputRef` | Strength bar uses danger → warning → info → success |
| `session/IdleWarning` | Idle sign-out countdown; hosts `ReauthHost` | none | `GlassModal` with `ProgressRing`; Escape or "Stay signed in" keeps the session |
| `session/ReauthDialog` (`ReauthHost`), `session/reauth` | Password re-entry before protected actions | `requestReauth`, `ensureRecentReauth`, `withReauth` (`action`) | |
| `screens/import/HeldEmailsTab` Address cell (the masked-value cell) | A held value shown masked until **Show** | `row.masked`, the hook's reveal | The masked form in `Reference` (`HeldEmailsTab.tsx:126-151`); **Show** goes through `withReauth`; the value once shown, "Can’t be opened" when gone; never copied to the clipboard by the app |
| `system/Banner` | The shell's banner style for any domain | `tone` (`accent`, `success`, `warning`, `danger`, `info`), `icon`, `title`, `body`, `actions`, `label` (region name), `onDismiss`, `dismissLabel`, `urgent` (`role="alert"`) | `GlassPanel as="section"` with tone tint |
| `system/DatabaseStatusBanner` | Database health, start-up notices, backup warnings | none | Urgent for locked or not saving; notices dismissible per start (`sessionStorage`) |
| `system/format` | `formatBytes()` | — | 1 KB = 1,024 bytes |
| `system/backups/BackupTable`, `BackupProgress` | Backups list and running job | `rows`, `canRestore`, `busy`, `automaticTime`, handlers; `activity` | Status as `GlassBadge dot` |
| `notifications/*` | Bell, items, grouping | — | Severity as a bar plus a word prefix ("Urgent: ", "Soon: "), `kit.ts` |
| `recovery/*` | Unlock, recovery key input, sheet, restore | — | Key input `font-mono` + `.ref-figures` |
| `in-use/*` (`InUse`, `InUseView`, `useInUse`) | The start-up page at `#/in-use` while another PC holds the data folder (02_AppFlow §3.1; 07 §15.5, §58.4) | `InUseView`: `view` (the address as read, `src/shared/in-use.ts`), `pending`, `canTakeOver`, `onTryAgain`, `onTakeOver`, `onQuit` | Three layers (§7.1, OD-2): the hook follows the address and asks `useConfirm()` before **Take over**; the view holds no state or effects. States: *fresh* (the PC, the person and since when; **Try again**, **Quit**), *checking* (a network folder's lock not yet seen to move: "Checking whether *PC-NAME* (Jane) is still using the folder…", since when, an inline `Loading` "…for up to 75 seconds…", **Try again** and **Quit**, no **Take over**, P6.3d), *stale* and *unreadable* (**Take over** in `danger`, after the question). While a choice is answered every button is off and its own shows `loading`; an address it can't read shows a `LoadProblem` |
| `screens/setup/DataPlaceChoice`, `useNetworkFolder` | First-run question 2, "Where will the practice’s data live?" (02_AppFlow §5.0; 07 §56.1), behind `networkFolders` | `DataPlaceChoice`: `thisPcFolder`, `working`, `refusal`, `restarting`, `choose`, `onThisPc`, `onBack` | Two layers (§7.1): the view is visual only, built like `FirstRunChoice` (`glass-sunken` cards in a raised `GlassPanel`); the hook holds `data.location`, `data.chooseNetworkFolder` and both `useConfirm()` questions, and `opening`, the first-run question's **From the practice's network folder** (`FirstRunChoice`'s `networkFolder` prop, P9.57: the same `loading`, `role="alert"` refusal with **Choose another folder** and inline `Loading` restart, every button of the question off meanwhile). While a call runs every button is off and **Choose the folder…** shows `loading`; a refusal is a `role="alert"` line in the network card with **Choose another folder**; `restarting` is an inline `Loading` with the folder's path in `font-mono` + `.ref-figures`. Ways 3 and 4 are absent, never shown off |
| `screens/settings/DataFolderBlock`, `useDataFolderBlock` | Settings → Backups → *The data folder* (02_AppFlow §12, §13.5; 07 §58.4, OD-105), partners only, behind `networkFolders` (`BackupsSection`'s prop, defaulting to the switch; off until P9.59) | `DataFolderBlock`: the hook's state other than `hidden`: `loading`, `error` (`error`, `retry`, `retrying`) or `ready` (`root`, `kind`, `readOnly`, `readOnlyReason`, `openFolder`, `openingFolder`, `moveOpen`, `openMove`, `closeMove`) | Two layers (§7.1): the view is visual only, drawn like Backups' *Where backups go* block (a `hairline border-t` section, a `glass-sunken` card with a `GlassBadge dot` and the path in `font-mono`, `translate="no"`); the hook holds `data.location`, `system.openDataFolder` (its failure a `toast.error`), the role and the read-only state. Badge: *This PC* (`neutral`) or *Shared network folder, one PC at a time* (`info`). **Move the practice…** (`sm`) opens a `GlassModal` "Move the practice" with three numbered steps (back up here, start in the new place, restore there) and **Close**, calling no channel; **Open the folder** is `ghost` with `loading`. Read-only: both buttons off, the read-only sentence under the path. States: `Loading` "Reading where the data is…", `LoadProblem` "The data folder couldn’t be read" with Try again |
| `layout/Toaster` | Mounted once, in `App`: the toasts on show | none | A container (§7.1; OD-121 (a), P3.170o): reads `useToasts()` from `stores/toast` and hands them and `toast.dismiss` to `ToastStack` |
| `layout/ConfirmHost` | Mounted once, in `App`: the question on show | none | A container (§7.1; OD-121 (a), P3.170p): reads `usePendingConfirm()` from `stores/confirm`, draws it with `ConfirmDialog` keyed by the question, and answers with `answerConfirm` |
| `layout/*` | `AppShell`, `Sidebar`, `TitleBar`, `CommandPalette` (Ctrl+K), `ModeSwitch`, `FullScreen`, `ScreenBoundary`, `Splash`, `BrandMark` | — | §6 |
| `stores/toast` | Not a component: the app-wide toast queue and the `toast` API that hooks import (§7.1) | `toast.success/info/warning/error(message, options)` returns the toast's id; `toast.dismiss(id)`; `useToasts()` | At most five kept, the oldest going first; hands on `ToastStack`'s types (`ToastTone`, `ToastOptions`, `ToastItem`) from `ui/Toast.tsx` (P3.170t) |
| `stores/confirm` | Not a component: the app-wide queue of questions and the API that asks them, which hooks import (§7.1) | `confirmAction(options)` and `useConfirm()` resolve `true` or `false`; `usePendingConfirm()`, `answerConfirm(pending, answer)` | Asked one at a time, in the order they came; takes `ConfirmOptions` from `ui/Confirm.tsx` (P3.170u) |

### 7.5 Tables outside `GlassTable`

Seven files render their own `<table>`: the chart kit's `FiguresTable` and `HeatTable` (`screens/forecast/charts/Charts.tsx`), `ForecastScreen.tsx`, `ReportsScreen.tsx`, `home/DeadlinesChart.tsx`, `calendar/CalendarScreen.tsx`, `security/AuditLogTab.tsx`, `companies-house/UpdateFromCompaniesHouseDialogView.tsx`. This document does not verify that each has a caption, header scopes, tabular figures and density behaviour, except the last: since P3.130 and P3.130a, Update the client from Companies House draws its comparison in its presenter, with a screen-reader caption, `scope="col"` on each heading, `tabular` on the `<table>` and `h-row` rows with GlassTable's vertical cell padding (a tick box only on the fields that differ keeps it a plain table). **Target:** each either uses `GlassTable` or meets the same checklist (listed with GAP-UI-07).

---

## 8. Accessibility

### 8.1 What the code enforces today

| Area | Current behaviour | Source |
|---|---|---|
| Language | `lang="en-GB"` | `src/renderer/index.html` |
| Skip link | "Skip to the screen", visible on focus, moves focus to `<main id="main">` | `layout/AppShell.tsx` |
| Focus ring | 2px `--focus` outline, 2px offset, draws in over 120ms; focus colour ≥ 4.5:1 on every layer | `styles/index.css`; `validate.py` |
| Keyboard | Ctrl+K opens Go to…; Alt+← / Alt+→ and mouse side buttons go back and forward (not while a dialog is open); roving focus with arrows, Home, End in `Segmented`, `RadioCards`, `Tabs`, `GlassTable`; Enter opens a row, Space ticks it; Escape closes dialogs, hides tooltips, clears search. *(10 Dec 2026, P9.65, OD-132)* On a Mac the shortcut key is ⌘: ⌘K opens Go to…, and a chord with Ctrl matches no shortcut at all, so Ctrl+K, Ctrl+N and Ctrl+/ stay the Mac's own keys (in a text field Ctrl+K deletes to the end of the line and Ctrl+N moves down a line; from Apple's conventions, not checked here) and never fire Go to… or the bare `n` and `/` shortcuts. *(10 Dec 2026, pass 350, R2)* Was: "so Ctrl+K, Ctrl+N and Ctrl+/ stay the Mac's own text and VoiceOver keys"; no source here names Ctrl+/ as a VoiceOver key. *(10 Dec 2026, P9.65c, pass 350)* The View menu's Go to… item has `accelerator: 'CmdOrCtrl+K'` with `registerAccelerator: false` (`src/main/release/menu-template.ts`), which Electron honours only on Windows and Linux (`electron.d.ts`: `@platform linux,win32`), so on a Mac the menu holds ⌘K as its key equivalent. There the page's ⌘K binding is off and the menu's `menu.openGoTo` toggles Go to…, so only the menu acts whichever sees the key first, and a second ⌘K closes it; off a Mac the binding and the open-only event are unchanged (`useAppShell.ts`; `tests/renderer/design/shell.test.tsx`). P9.69 checks it on the owner's Mac. On Windows and Linux nothing changes: Ctrl+K (the Meta key counts too, as before). `useHotkey` asks `isMac()` at each key press; `lib/platform.ts` reads `<html data-platform>`, which `main.tsx` sets after the imports have run, so its functions are called in a component's or a hook's body or in a handler, never at module scope. *(10 Dec 2026, P9.65a)* On a Mac ⌘[ and ⌘] also go back and forward, as in Apple's own apps (from Apple's conventions, not checked here; *(10 Dec 2026, pass 350, R2)* Was: "as in Finder and Safari"): not while typing in a field (they would leave a form mid-entry) and not while a dialog is open. Off a Mac they are not bound: Ctrl+[ and Ctrl+] do nothing, and Alt+← / Alt+→ and the mouse's side buttons are unchanged everywhere. The keys match `event.key` `[` and `]`, so a layout that needs ⌥ for them can't press them (which layouts do is from Apple's conventions, not checked here; *(10 Dec 2026, pass 350, R2)* Was: "(German, French, Nordic)"); ⌥← / ⌥→ work on every layout | `AppShell.tsx`, `layout/useAppShell.ts`, component files; `tests/renderer/design/components.test.tsx`; since P9.65 `lib/hooks.ts`, `lib/platform.ts`, `tests/renderer/design/hotkeys.test.tsx`; `tests/renderer/design/shell.test.tsx` (P9.65a) |
| Dialogs | Modal, `aria-modal`, labelled and described, inert background, focus trap with wrap, focus return, stack-safe Escape; confirm is an `alertdialog` with safe default focus for danger | `ui/Dialog.tsx` (the portal: `aria-modal`, the label and description); `lib/design/dialog.ts` (`syncInert`, the dialog stack and `useDialog`: the inert background, first focus and its return, Tab wrapping, Escape for the top dialog only); `ui/Confirm.tsx` |
| First focus | Nothing takes focus by itself (`autoFocus` is refused by jsx-a11y's `no-autofocus`). A surface that opens for one task puts focus on its control marked `data-autofocus`: a dialog when it opens (unless, while the app is read-only, its read-only note comes first: the note's button keeps the focus, as it had before the mark; OD-127, open), or when the marked control arrives later; a card, setup step or revealed form that replaces what the person was using, when it mounts (`focusMarked` as its ref). Shared fields pass the mark on with `firstFocus`. The log dialog's body, the invoice editor's first line, the receipt's amount and the time dialog's description are not marked, so each dialog opens on its first control (OD-126, open) | `lib/focus.ts` (`MARKED`, `focusMarked`); `lib/design/dialog.ts` |
| Live regions | Toasts: errors assertive, others polite, exempt from dialog inertness; `Loading` polite; `LoadProblem` and urgent banners `role="alert"`; field messages polite | `ui/Toast.tsx`, `ui/Loading.tsx`, `ui/LoadProblem.tsx`, `system/Banner.tsx`, `ui/Field.tsx` |
| Names and roles | Labelled fields via `Field`; `role="switch"`, `radiogroup`, `tablist`, `searchbox`, `progressbar`, `img`, `tooltip`; table `caption` required; `aria-sort`; `aria-current="page"` in the sidebar; `aria-keyshortcuts` on Go to…. *(10 Dec 2026, P9.65b, OD-132)* On a Mac Go to…'s `aria-keyshortcuts` is `Meta+K` and the hint over its right end (§6.1, *Title bar content*: "its `Ctrl K` hint") shows ⌘ K, the key that opens it there; on Windows and Linux they are `Control+K` and Ctrl K, and the title bar's markup is the same as before. `useTitleBar()` gives both (`goToKeys`, `goToAria`, from `lib/platform.ts`), and `TitleBarView` takes them as props, so the presenter reads no platform itself | component files; `layout/useTitleBar.ts`, `layout/TitleBarView.tsx`, `tests/renderer/design/shell.test.tsx` (P9.65b) |
| Screen-reader text | Money spoken in words ("minus £12.50"); count-up hidden, final figure read; reference label prefix | `ui/Amount.tsx`, `ui/StatTile.tsx`, `ui/Reference.tsx` |
| Colour never alone | Status = dot + word; trends carry an icon and label; negatives in brackets; danger series also named in legends | `ui/GlassBadge.tsx`, `ui/StatTile.tsx`, `ui/Amount.tsx`, charts |
| Motion and transparency | §3.4, §3.5 | |
| High contrast | §3.7 | |
| Contrast | §2.9 | `validate.py`, tests |
| Automated scan | Every route, in Day and in Night, scanned with axe for WCAG 2.0, 2.1 and 2.2 A and AA in the smoke test; a serious or critical violation fails it (P4.13), and so does anything axe can't decide but contrast (P4.13d). The design gallery, in Day and in Night and with its sample dialog open, scanned with axe in jsdom by its test, for names, roles, ARIA and structure (jsdom lays nothing out); a serious or critical violation, or anything undecided but contrast, fails it (P4.13c) | `e2e/smoke.mjs`; `tests/renderer/design/gallery.test.tsx`; 04_TRD §12.3 |

### 8.2 Required for production and not met

| Id | Requirement | Current |
|---|---|---|
| GAP-UI-08 | Every focusable element shows a focus indicator | `Tabs` gives the `tabpanel` `tabIndex={0}` with `outline-none` (`ui/Tabs.tsx`), so keyboard focus on the panel is invisible |
| GAP-UI-09 | Pointer targets at least 24 × 24 CSS px (WCAG 2.2, 2.5.8) | `SearchInput` clear button is a 14px icon with 2px padding (about 18px); the toast dismiss button is a 15px icon with 4px padding (about 23px) |
| GAP-UI-10 | Hover content can be hovered and stays until dismissed (WCAG 1.4.13) | `Tooltip` is `pointer-events: none` and hides when the pointer leaves its trigger |
| GAP-UI-11 | Automated accessibility checks in CI | Since P4.12, `eslint-plugin-jsx-a11y`'s recommended rules run on `src/renderer/**` as errors (`eslint.config.mjs`; P4.11 brought them in as 70 warnings, which P4.12 cleared). Since P4.13, the smoke test (`npm run smoke`, run by CI's `checks` job) scans every route in Day and in Night with axe-core (`@axe-core/playwright`) for WCAG 2.0, 2.1 and 2.2 at A and AA, and fails on a serious or critical violation; each scan's violations and incomplete results go to `test-results/smoke/axe.json` (04_TRD §12.3). Contrast over glass is an incomplete result there, held instead by §2.9's validator and tests; since P4.13d any other incomplete result fails the run, as a violation does. Since P4.13c, the design gallery (a development-only route the built app doesn't have) is scanned by its test (`tests/renderer/design/gallery.test.tsx`) with axe-core in jsdom, with the same tags, in Day and in Night and again with its sample dialog open, and fails on a serious or critical violation or on anything undecided but contrast; jsdom lays nothing out, so it checks names, roles, ARIA and structure, not target size or contrast. Not scanned: the client-file tabs and settings sections beyond each route's first, the Companies House watch screen's Changes and Not found tabs (the screen's own state, not route params), the app's dialogs, and the first-run, sign-in and invitation pages. **Required:** a11y lint on `src/renderer/**`, and an automated scan of the design gallery and main screens in Day and Night. Met since P4.13c |
| (target) | `prefers-contrast: more` handled | Handled on a Mac only (P9.74c); not on Windows, still a target (§3.7). *(11 Dec 2026, pass 359, C1-RC1-R1)* Was: "Not handled (§3.7)" |
| (target) | `iconOnly` buttons always named | Documented, not enforced; covered by GAP-UI-11's lint |

---

## 9. Content rules

| Rule | Status | Source |
|---|---|---|
| **Money** in the UI is `<Amount pence={n} />`: tabular, £ at 0.85em, pence muted, negatives in brackets `(£12.50)`, `—` for none; `whole` for pounds only, `symbol={false}` under a "£" heading | Current component; **partly applied**, see GAP-UI-06 | `ui/Amount.tsx`; `docs/BUILDING.md` |
| Money in text strings uses `formatMoney` / `formatPence` (`£1,234.56`, negatives `-£12.50`); `formatMoney` is `formatPence` re-exported under another name | Current | `src/shared/domain/money.ts:113` (`formatPence`), `src/renderer/src/lib/format.ts:8` (`export { formatPence as formatMoney }`) |
| Money is held as whole pence; typed amounts go through `MoneyInput` and `parsePounds` | Current | `ui/MoneyInput.tsx`, `lib/design/moneyInput.ts` (`useMoneyInput` calls `parsePounds`), `src/shared/domain/money.ts` |
| **References** (UTR, VAT, company, NI, PAYE, Accounts Office, charity, licence numbers) use `<Reference>` or the `ref-figures` class; never translated; one line | Current (38 files use `<Reference>`, including the design gallery; 32 places outside `ui/Reference.tsx` and the stylesheet use `ref-figures` directly) | `ui/Reference.tsx`, `styles/index.css` |
| References that fail a check are saved as typed and shown with a warning, never refused | Current | `ui/Field.tsx` `warning`; `docs/ARCHITECTURE.md` copy rules |
| **Statuses** are `<GlassBadge tone dot>Word</GlassBadge>`; **never colour a whole row**; danger is for overdue, lapsed and at-risk items | Current; no row tone exists in `GlassTable` | `ui/GlassBadge.tsx`; `docs/BUILDING.md`; `PALETTES.md` §2.4 |
| **Dates** show as `20 Oct 2026` (short), `20 October 2026` (long), `Tue 20 Oct 2026` (weekday); times `20 Oct 2026, 15:36` in UK time; "today" is today in **Europe/London** whatever the PC's zone | Current | `src/shared/domain/dates.ts` (`UK_TIME_ZONE`, `formatCivilDate`, `formatInstant`), `lib/format.ts` (`formatDate`, `formatDateTime`, `formatRelative`) |
| Date inputs hold civil dates `YYYY-MM-DD` with no time or zone | Current | `ui/DateInput.tsx` |
| Counts with thousands separators (`1,250`), percentages whole (`42%`), plurals via `plural()` | Current | `lib/format.ts` |
| Sentence case, plain words, UK spelling; buttons say what they do ("Mark filed"); confirm buttons name the action ("Remove contact") | Current (convention) | `docs/ARCHITECTURE.md` "Copy and UX rules"; `ui/GlassButton.tsx`, `ui/Confirm.tsx` |
| Every data screen shows `Loading`, `EmptyState` (with the next step) or `LoadProblem` (with Try again), never a blank panel or endless spinner | Current (convention) | `docs/ARCHITECTURE.md`; `ui/LoadProblem.tsx` |
| Stat figures are real, never placeholders | Current (convention) | `ui/StatTile.tsx` header |
| Curly apostrophes and en dashes in study prose shown on screen | Current | `palettes.ts` `prose()` |

**The sign-in screen while the practice's data is closed** (current, P9.30–P9.32; copy in `src/shared/domain/auth.ts` `PRACTICE_DATA_CLOSED` and `SignInScreen.tsx`). One line under the form, never a padlock or the word "locked" (that waits for stage 2, 07 §53.16): `Info` icon in the information tone, "The practice’s data is closed on this PC. It opens when someone signs in. Last automatic backup: 14 Nov 2026, 12:30." (the last sentence only once one has been made, and not while automatic backups are off); or, once the main process judges the automatic backup over a day late, `TriangleAlert` in the warning tone, "The automatic backup is overdue: the last one was made on 12 Nov 2026. Sign in and look at Settings → Backups." Dates in the app's style above. With the data open, no line, and the screen is as before.

**About's Notices card** (current, P4.27f; `screens/about/AboutScreenView.tsx`, held by `tests/renderer/release/about.test.tsx`). Its paragraph says, verbatim: "AETERNA CRM is built on Electron (Chromium and Node.js), React and other open-source components, each under its own licence. The full list, with each one’s licence, is in THIRD-PARTY-NOTICES.txt in the folder the app is installed in, beside Electron’s licence (LICENSE.electron.txt) and Chromium’s notices (LICENSES.chromium.html). The two typefaces it bundles are licensed as below. The app itself is licensed to your firm under its end-user licence agreement, which comes with the installer." The file names are the ones electron-builder writes on Windows (Electron's `LICENSE` is renamed `LICENSE.electron.txt`), and `THIRD-PARTY-NOTICES.txt` is written beside them while packaging (`scripts/release/notices.mjs`, `04_TRD.md` §12.5). Below it, three rows open the fonts' sources and their two OFL texts (§4.1).

**Who shows a desktop notification** *(10 Dec 2026, P9.66b, OD-132; `screens/settings/NotificationsSectionView.tsx`, held by `tests/renderer/insights/screens.test.tsx`)*. In Settings → Notifications, the line under "Desktop notifications when AETERNA CRM isn’t in front" reads "Shown by Windows; clicking one brings the app forward on your notifications." on Windows and Linux, as before, and "Shown by macOS; clicking one brings the app forward on your notifications." on a Mac, where Notification Centre shows them. With desktop notifications off for the practice it reads "Turned off for the whole practice by a partner or manager." on every platform. The name comes from `osName()` (`lib/platform.ts`), which `useNotificationsSection()` asks each time it runs and hands to the View as the `osName` prop; the View stays a presenter and imports nothing from `lib/` (§7.1). The same rule holds wherever a sentence names the operating system: the Windows wording is what every platform but a Mac shows, the name is asked when the screen draws and never at module scope (§8.1's *Keyboard* row), and a test writes the Windows sentence out in full. Settings → Appearance and the mode switch follow it (§3.1, §3.2, §3.4, §3.5).

**GAP-UI-06 — money shown as plain strings.** 61 calls to `formatMoney` / `formatPence` in 12 `.tsx` screen files (plus 3 in `screens/forecast/words.ts` and `screens/work/searchProvider.ts`) (for example `StatTile` values in `screens/work/ClientWorkTab.tsx:60–63`, figures in `screens/forecast/ForecastScreen.tsx:232–235`, `FiguresTable` rows) bypass `<Amount>`, so those figures lose the muted pence and small £, and a negative reads `-£12.50` instead of `(£12.50)`. Some are legitimately text (sentences, `aria-label`s, chart axes). **Required:** a string formatter that follows the same negative rule as `<Amount>` for text, and `<Amount>` wherever a figure is shown on its own (including `StatTile`, which takes a `ReactNode`).

---

## 9a. HMRC and deadline states

How the HMRC integration (`07_Onboarding_Corrections.md` Part C, §30) and the year in progress, stopping deadlines, deadlines by hand and accounting periods (07 §36, OD-46) show on screen, in the design system's terms (C14.3). The screens, their flows and their channels are in `02_AppFlow.md` (§11.6 *Deadlines*, §11.17 and §11.17a the client file and its HMRC tab, §12.1 *Settings → HMRC*, §13.2 and §13.6 to §13.11 the dialogs); this section fixes only the words, the components and the tones, so that every screen draws the same state the same way. The rules of §9 hold throughout: a state is `<GlassBadge tone dot>Word</GlassBadge>`, the word always says what the tone means, a whole row is never coloured, and danger is kept for overdue, late and lost items. A tone marked *proposed* is this document's suggestion and becomes current when a task draws it.

### 9a.1 Where a value comes from

| State | Word on screen | Drawn as | When it shows | Status |
|---|---|---|---|---|
| The HMRC chip | **HMRC** | `GlassBadge size="sm" tone="info" dot` (*proposed*), with a `Tooltip` "From HMRC's record as at {time}" | On a deadline HMRC's sync created or adopted and still keeps (07 §27; OD-40): the Deadlines worklist, the client file's Deadlines tab and the deadline dialog. HMRC's due date wins for these rows, so the chip is the reason a date may differ from the worked-out one | Target (C15.11; `02_AppFlow.md` §11.6 *Badges*) |
| *HMRC, stale* | **HMRC, stale** | `GlassBadge size="sm" tone="warning" dot` (*proposed*), with a `Tooltip` "HMRC is no longer updating this client (as at {last good sync})" | Replaces the HMRC chip on an open HMRC row once the client's feed has stopped (switched off, environment switched, VAT service ended, authorisation lost; 07 §27.1, §29.8; OD-48 (a)). The row keeps its dates and stays on every list; the warning `hmrc_feed_stopped` asks a person to keep, file or mark it not needed. On the client file's HMRC tab the same state is a `Banner tone="warning"` that says why and since when (07 §30.2) | Target (`02_AppFlow.md` §11.6, §11.17a *Header, target*) |
| "as at {time}" | **HMRC as at {time}** | Muted subtitle text (`text-fg-muted`), time as `formatDateTime` | Beside every value read from HMRC (07 §29.8): the HMRC tab's cards, the identity card ("HMRC as at 2 Nov 2026, 07:42", `hmrc/client/IdentityView.tsx:33`), Settings → HMRC's status line | Current on the identity card; target on every HMRC value |
| The identity card (OD-78 (c)) | **Identity**; columns **This client's record** and **HMRC**; **Agrees** / **Differs**; *Not on the record* / *Not given by HMRC*; **Other clients that may be the same business**; **Recommended:** {sentence}; **This is the client** | `GlassCard`; the facts as a three-column table (the fact's label as the row header), `GlassBadge size="sm" dot` `success` for *Agrees* and `warning` for *Differs*, none when there is nothing to compare; the warning as a note in view, never a tooltip (`role="note"`, `border-warning/25 bg-warning-soft`, a `TriangleAlert` icon, main's words); each possible match a text link with an `ArrowUpRight` and what it shares in `text-fg-muted`, the ones the person may not open as one muted line ("And 1 other client that isn't yours to open. A manager or partner can look."); the recommendation as one sentence, with a `secondary` `sm` button under it where there is one (**Check with HMRC** `ShieldCheck`, **Open the client's details** `Pencil`, both `WriteButton`; **Choose the client that files** `Users`); **This is the client** a `primary` `sm` `WriteButton`, or main's reason in `text-fg-muted` (`hmrc/client/IdentityView.tsx`) | The client file's HMRC tab, under the authorisation (07 §30.2). With or without a name from HMRC: a nameless identity shows the facts and the warning and can still be confirmed. Once confirmed, the green "Confirmed as this client on {time}" line replaces the button, and a recommendation to confirm is no longer shown | Current |
| The Income Tax confirmation (OD-74 (b)) | **Confirm the person HMRC returns**, subtitle "Once, before HMRC’s record updates the client’s Income Tax deadlines"; columns **This client's record** and **HMRC's businesses**; *No income sources on the record* / *No businesses from HMRC yet*; **Other clients that may be the same person**; **Recommended:** {sentence}; **This is the client**; "Confirmed on {time}" | `GlassCard`; a two-column `dl` (one column under `sm`): the record's name in `font-medium` with each active income source under it, and each of HMRC's businesses by its trading name (or its type) with the type, "started {date}" and "ceased {date}" in `text-fg-muted`; the warning as the identity card's note (`role="note"`, `border-warning/25 bg-warning-soft`, `TriangleAlert`, main's words); each possible match a text link with an `ArrowUpRight` and "has the same National Insurance number" in `text-fg-muted`, the ones the person may not open as one muted line; the recommendation as one sentence, with no button; why the feed waits in `text-fg-muted`; **This is the client** a `primary` `sm` `WriteButton` with `BadgeCheck`, or main's reason in `text-fg-muted`; `ReadOnlyNote` (`hmrc/itsa/IncomeTaxView.tsx`) | First in the client file's Income Tax section, above the status card, until a manager or partner confirms (07 §27.1, §30.2); shown only for an authorised client with a NINO. Never the NINO or an HMRC business id. Once confirmed, the card is gone and the status card carries the green `BadgeCheck` line "Confirmed on {time}" (`formatDateTime`) | Current |
| The year-to-date figures per business (OD-73 (a)) | "Year to date ({tax year}) · HMRC as at {time}"; **Income**, **Expenses**, **Profit** or **Loss**, **Taxable profit** or **Taxable loss**; HMRC's in-year wording under them; *No figures from HMRC yet*; *Not given* for a figure HMRC left out | Under the business's name and chips in its row of the **Businesses** card: one `text-fg-muted` line, then a `dl` of label over amount (one column, two from `sm`, four from `lg`), each amount an `Amount` from pence, then the disclaimer main sent in `text-fg-muted`. A loss is HMRC's loss figure under the word **Loss**, never a negative or bracketed profit. No figures: the one muted line *No figures from HMRC yet* (`hmrc/itsa/IncomeTaxView.tsx`, `useIncomeTax.ts` `itsaYearToDateRow`) | Each business in the client file's Income Tax section (07 §30.2), for main **and supporting** agents: it is the only in-year profit figure a supporting agent may see (07 §25.1). The figures when the record holds HMRC's summary for the business and this tax year (`itsa_biss`); the muted line until it does. The time counts towards the status card's "HMRC as at {time}" | Current |
| *Projected* | **Projected** | `GlassBadge size="sm" tone="neutral" dot` | **HMRC only**: a VAT period beyond the latest one HMRC holds, worked out by the rules until HMRC creates the obligation and the row is adopted in place (`hmrc/vat/ObligationsView.tsx:81-86`). The word is never used for a year-in-progress row the rules store (07 §36.9 *Coverage*): that is *Period in progress* below. The *Coming up* projection (C6.15) is withdrawn and has no word | Current |
| The environment badge | **Sandbox** / **Production** | `EnvironmentBadge`: `GlassBadge tone dot`, **Sandbox** `warning` (amber), **Production** `success` (green) (`hmrc/settings/HmrcSettingsView.tsx:19`, `:36-41`; labels `HMRC_ENVIRONMENT_LABELS`, `useHmrcSettings.ts:36`) | First in the header of Settings → HMRC (07 §30.1) and of the client file's HMRC tab (`hmrc/client/AuthorisationView.tsx:71`), so a person always sees which HMRC service they are talking to before acting. Never shown on deadline rows | Current |

### 9a.2 The deadline worklist and the client file

| State | Word on screen | Drawn as | When it shows | Status |
|---|---|---|---|---|
| Due windows | **Overdue**, **Next 7 days**, **Next 30 days**, **Next 90 days**, **Later**, **All open** | The worklist's chips (`Chip`, `compliance/kit.tsx:86`), each with its count | Today `DUE_WINDOWS` is `overdue`, `week`, `month`, `quarter`, `all` (`src/shared/contracts/compliance.ts:50-62`). Target (07 §36.3, §30.5; C6.14, C15.10b, C15.11): **Next 90 days** is the default; **Later** (due more than 90 days ahead) is a window with its own facet count; overdue rows sit in their own section above the list and are not added to every other window | Current for five windows; target for *Later*, the default and the overdue section |
| *N more due later* | **{N} more due later. Show** | Muted footer line under the table with a ghost `GlassButton size="sm"` **Show**, which switches to *Later* | Under every window that leaves rows out because they are due later (07 §36.3) | Target (C15.11) |
| *Period in progress* | **Period in progress** | `GlassBadge size="sm" tone="neutral" dot` (*proposed*) beside the status badge | A row whose period has not ended: the year-in-progress rows the rules store early (07 §36.2 (b), §36.3). Not a warning: the row is not late, and it never counts towards *Due soon* until its own due date does | Target (C15.10, C15.11) |
| *Added by hand* | **Added by hand** | `GlassBadge size="sm" tone="neutral" dot` (*proposed*), `Tooltip` with the basis "Added by {name} on {date}: {why}" | Origin `manual`, rule `manual` (07 §36.6; `02_AppFlow.md` §13.8) | Target (C15.11) |
| *Changed by hand* | **Changed by hand** | `GlassBadge size="sm" tone="neutral" dot` (*proposed*), `Tooltip` with the worked-out date the override replaced; the deadline dialog offers **Return to the worked-out date** (managers) | Rule `manual:override:{origin}:{old rule}`: a manager moved the due date with a reason (07 §36.6) | Target (C15.11) |
| The open card's groups | **Due within 12 months** ({n}), **Later: periods under way** ({n}) | Two headed groups in the client file's Deadlines card, each heading with its count | The client file's open deadlines (07 §36.3, §30.5); a group with nothing in it is left out, and both empty is the existing "Nothing open" `EmptyState` | Target (C15.10, C15.12) |
| *Deadlines stopped from* | **Deadlines stopped from {date}** | `Banner tone="warning"` (`components/system/Banner.tsx`) at the top of the client file's Deadlines tab, with **Undo** (managers, a `WriteButton`; `deadlines.undoStop`, `02_AppFlow.md` §13.9) | `ceased_on` or `trading_ceased_on` is set (07 §36.5). A winding-down client without `ceased_on` gets a `Banner tone="warning"` "Add the date it stopped (Stop deadlines…)" instead; a former client's hidden rows are counted in a muted line ("{n} open deadlines are hidden because {client} is a former client") | Target (C15.12) |
| *Assumed shortened* | **Assumed shortened** | In the *Accounting periods* card, the source column reads *Recorded*, *From a filing*, *Worked out* or *Assumed shortened*; *Assumed shortened* is a `GlassBadge size="sm" tone="warning" dot` (*proposed*), the others plain muted text | A bare year-end edit whose new end was taken as shortened (plan problem `period_change_assumed`, 07 §36.7); from C15.30 it offers **Confirm as shortened** and **It was extended**, each opening *Change the accounting period…* prefilled | Target (C15.6b, C15.30) |
| How far off | **Due today**, **Tomorrow**, **In {n} days** (under 60 days), **In {n} months** (up to 23 months), **In {n} years** (24 months on); **1 day overdue**, **{n} days overdue** | Muted second line of `DueCell` (`compliance/kit.tsx:57-68`), danger and medium weight when overdue; also the deadline dialog and global search | `dueInWords` (`src/shared/domain/deadlines.ts:1502-1511`): months are `round(days / 30.4)`, so a row 13 to 23 months ahead (a year-in-progress row) reads "In 18 months", never "In 2 years" (C15.1) | Current |

### 9a.3 The VAT return's approval and declaration steps

The VAT return dialog (`02_AppFlow.md` §13.6; 07 §30.3; `hmrc/vat/VatReturnView.tsx`, from `useVatReturn()`) is a `GlassModal` that moves through steps; the steps are `VatReturnStep` (`hmrc/vat/useVatReturn.ts:59`). Two steps exist because the declaration HMRC requires states that the client approved the figures (OD-51).

| Step | Shows | Moves on when | Status |
|---|---|---|---|
| Client's approval | "When and how the client approved these figures. The declaration says they did." Three `Field`s: **The client approved the figures on** (`DateInput`, not after today, required); **How they approved them** (`Select`: Email, Signed the printout, In a meeting, By phone, Other, `useVatReturn.ts:91`; *Other* adds **In your words**, required); **The approval, from the client file** (optional, a document on the client file). Errors sit under their field | Every required field is valid | Current |
| Declaration | A `GlassPanel` summary (net VAT as `<Amount>`, "Client approved {date} · {how}"), the agent services account the return is filed under (a `Select` when there are several; a danger line when none is connected), and the agent declaration of 07 §25.4 verbatim as the label of a `Checkbox`. **Submit to HMRC** is a `WriteButton`, enabled only once the tick is given (07 §30.3 calls it **Submit**). Staff see the figures and "A manager or a partner files the return…" instead (OD-36) | The tick is given and **Submit to HMRC** pressed | Current |
| Confirm it's you | "Enter your password again to file the return." (manager or partner) | The password is confirmed; then "Sending the return to HMRC…", which cannot be cancelled | Current |

The approval is saved with the return (`vat_returns.client_approved_on`, `client_approval_method`, `client_approval_document_id`) and the declaration's version with who confirmed it (`declaration_version`, `confirmed_by`, `confirmed_at`), so the receipt can say who approved what.

---

## 10. GAP register

| Id | Area | Gap | Required | Where |
|---|---|---|---|---|
| GAP-UI-01 | Charts | Two recharts implementations: Home's own `DeadlinesChart` and the shared kit under `screens/forecast/charts/` (also used by Reports). The brief's description of an SVG kit does not match the code: both are recharts | One chart kit in `components/`, all colours from tokens | §2.8 |
| GAP-UI-02 | Colour | Literal colours outside the tokens: Home gridline `rgba(...)` (`DeadlinesChart.tsx:44`); `inkOn()` returned `#111318` / `#ffffff` (`forecast/charts/scale.ts:38`; settled by P3.44, it now picks between `tokens.text` and `tokens.window`); black and white shadows, highlights and check badge in `Checkbox`, `Toggle`, `RadioCards` (settled by P3.36: `Toggle` on the `--shadow` token, the other two documented exceptions in §5.3), `.btn-primary`, `.btn-danger`, the specular, `BrandMark` and the print background `#ffffff` (settled by P3.36a: the button shades and specular on the `--shadow` and `--highlight` tokens, print on a `--paper` token, the white top edges documented exceptions in §5.3); `AppearanceSection`, `DesignGallery` (settled by P3.36b: the gallery's chip on the `--highlight` token, Appearance's swatch and preview edges documented exceptions in §5.3). The component literals are settled. `ARCHITECTURE.md` says no component hard-codes a colour | Neutral ink and highlight tokens (or explicit, documented exceptions for pure white and black) | §2.8, §5.3 |
| GAP-UI-03 | Shape | `rounded-card`, `rounded-control`, `shadow-glass` defined, never used; radius scale lives in arbitrary classes | Named radius scale, used | §5.2, §5.3 |
| GAP-UI-04 | Type | No named type scale; 17 arbitrary pixel sizes | `fontSize` tokens for the roles in §4.3 | §4.3 |
| GAP-UI-05 | Layout | Viewport breakpoints; `sm`/`md`/`lg` always match at the 1024px minimum window and 100% zoom | Container queries on the main panel; tested at 100/125/150% zoom | §6.4 |
| GAP-UI-06 | Content | 61 `formatMoney`/`formatPence` calls in 12 screen `.tsx` files bypass `<Amount>`; negatives as `-£` | Bracket rule everywhere; `<Amount>` for standalone figures | §9 |
| GAP-UI-07 | Components | Seven files render raw `<table>` outside `GlassTable`; not verified against its checklist | Use `GlassTable` or meet its checklist (caption, `scope`, tabular, density) | §7.5 |
| GAP-UI-08 | A11y | `Tabs` panel focusable with no visible focus | Visible focus on the panel, or not focusable when it holds focusable content | §8.2 |
| GAP-UI-09 | A11y | Clear-search and toast-dismiss targets under 24px | ≥ 24 × 24px targets | §8.2 |
| GAP-UI-10 | A11y | Tooltip content not hoverable | Meets WCAG 1.4.13 | §8.2 |
| GAP-UI-11 | A11y | `jsx-a11y` lint on `src/renderer/**` as errors (P4.11, P4.12); an axe scan of every route in Day and Night in the smoke test, failing on serious or critical (P4.13); closed by P4.13c, which scans the design gallery with axe in jsdom in Day and Night, its sample dialog open too (names, roles, ARIA and structure) | `jsx-a11y` lint on `src/renderer/**`, and an automated scan of the design gallery and main screens in Day and Night | §8.2 |
| GAP-UI-12 | Print | No texture fills on chart series in print (`PALETTES.md` §8.9) | Non-colour series encoding in print | §2.8 |
| GAP-UI-13 | Docs | `ARCHITECTURE.md` says Lite turns off blur; code keeps 10px | Correct the reference doc | §3.3 |
| GAP-UI-14 | Type | Serif rule not applied uniformly: setup wizard `h1` was Inter (`SetupWizard.tsx:89`); closed by P3.37, which gives it the serif at `unlock-title` | Apply the rule, or state the exception | §4.4 |
| GAP-UI-15 | Architecture | Shell components fetch data inside rendering components: `WriteButton` and `ReadOnlyNote` call `useReadOnly()` → `useApiQuery('licence.status')` themselves (`components/licence/WriteButton.tsx:20`, `ReadOnlyNote.tsx:22`). `LicenceBanner`, `DatabaseStatusBanner`, `TitleBar` (`system.info`) and `IdleWarning`, which did too, are now containers that call their hook and draw a `*View` (P3.160, P3.105, P3.168, P3.104). `ui/Toast` and `ui/Confirm` no longer hold or hand on a store: the toast and confirm stores moved to `stores/toast.ts` and `stores/confirm.ts` (P3.50, P3.51), and the two primitives let go of them, drawing only what their hosts in `components/layout/` pass them (P3.170t, P3.170u). `CLAUDE.md` "State Separation" requires visual-only components | Move fetching into hooks or containers passed as props; keep `components/ui` free of data access (it is, since P3.170t and P3.170u) | §7.1 |
| GAP-UI-16 | A11y | 16 focus indicators in 11 files drop the outline and draw a flush `ring-2` with no gap (pass 40 counted 14 in 9), e.g. About's guide and notice rows (`screens/about/AboutScreen.tsx:157`, `:324`), Risk's row toggle and client name (`screens/risk/RiskScreen.tsx:49`, `:63`), Home's priority rows (`screens/home/HomeScreen.tsx:134`) | A 2px `--focus` ring with a 2px gap on every focusable element but fields, tick boxes and table rows (P3.34a to P3.34c) | §7.2, §8.1 |
| GAP-UI-17 | Colour | Rules and dividers at several strengths: 35 dividers at 10 %, 24 rules and dividers at 40 to 60 % and two control borders at 30 to 50 % (27 uses on 26 lines in 14 files at 30 % or more), beside `.hairline` rules at 8 to 10 % | OD-61: every rule and divider at the plain hairline; box and control borders as they are (P3.37a to P3.37h) | §2.4 |

Minor inconsistencies, not numbered: `ui/Skeleton.tsx` says it shimmers under reduced motion, but the global rule stops it (§3.4); `StatTile`'s figure is tabular only while counting (§4.5); the mono stack is not bundled and depends on Windows' Cascadia Mono or Consolas (§4.1); the diverging chart tokens have no consumer yet (§2.8); Mica or Acrylic window material (`PALETTES.md` §8.3) is not built (`backgroundMaterial` is not set in `src/main/app/window.ts`) — a refinement, not a defect.

---

## 11. Changing the design system

| Change | Must also |
|---|---|
| A palette value | Change `docs/design/palettes.json` and `src/shared/theme/palettes.ts` together; run `python3 docs/design/validate.py` (exit 0, `ALL CHECKS PASS`) and `npm test -- tests/shared/design`; regenerate the tables in §2.5 |
| A token or CSS variable | Keep the names in `variables.ts` stable (`docs/BUILDING.md`); extend `ModeTokens` only with every use updated; update `tailwind.config.ts`, the `:root` fallback in `styles/index.css`, and §2.2–§2.4 |
| A component | Add props only as optional; document each prop in the file; show every state in `DesignGallery.tsx`; add behaviour tests in `tests/renderer/design/` |
| A style for the Mac only *(10 Dec 2026, P9.67a, OD-132)* | Start every selector of the rule with `html[data-platform='darwin']`, or with `:where(html[data-platform='darwin'])` where the rule must add no specificity, so no page on Windows or Linux can match it (`main.tsx` sets the attribute from the main process's own platform). `tests/renderer/design/mac-guard.test.ts` holds this for every rule in `src/renderer/src/styles/*.css` that reads `data-fullscreen`, names `display-p3`, reads or sets a custom property ending `-p3`, or sits inside a `color-gamut` query, and for the title bar's 78px inset (§6.1), the one Mac rule the styles had before block 9G (from P9.67d it also holds that the inset is not for full screen, and that no other rule sets a left padding on the title bar). Run `npm test -- tests/renderer/design/mac-guard.test.ts`; the smoke's step *Mac title bar inset (renderer only)* shows the inset with the attribute and not without it, and from P9.67d not in full screen |
| Any of the above | Run the verification gates named in `CLAUDE.md` (`npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`, and `npm run smoke` when a screen changed) and record the pass in `docs/PASSES.md` |
