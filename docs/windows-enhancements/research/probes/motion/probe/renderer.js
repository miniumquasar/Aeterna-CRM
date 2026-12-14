// Scratch probe (research only). Collects facts and hands them to the main process.
const R = {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const raf = () => new Promise((r) => requestAnimationFrame(r))
const sup = (decl) => { try { return CSS.supports(decl) } catch { return 'throws' } }
const stats = (a) => { const s = [...a].sort((x, y) => x - y); const sum = s.reduce((p, c) => p + c, 0); return { n: s.length, avg: +(sum / s.length).toFixed(2), p50: +s[Math.floor(s.length * 0.5)].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2), max: +s[s.length - 1].toFixed(2) } }
async function frames(ms) { const d = []; let last = performance.now(); const end = last + ms; while (performance.now() < end) { const t = await raf(); d.push(t - last); last = t } return stats(d) }

async function run() {
  R.secureContext = window.isSecureContext
  R.api = {
    documentStartViewTransition: typeof document.startViewTransition,
    elementStartViewTransition: typeof Element.prototype.startViewTransition,
    activeViewTransition: 'activeViewTransition' in document,
    moveBefore: typeof Element.prototype.moveBefore,
    schedulerYield: typeof globalThis.scheduler?.yield,
    getBattery: typeof navigator.getBattery,
    onscrollend: 'onscrollend' in window,
    onscrollsnapchange: 'onscrollsnapchange' in window,
    elementAnimate: typeof Element.prototype.animate,
    scrollTimeline: typeof globalThis.ScrollTimeline,
    viewTimeline: typeof globalThis.ViewTimeline,
    popover: 'popover' in HTMLElement.prototype,
    supportedEntryTypes: PerformanceObserver.supportedEntryTypes
  }
  R.css = Object.fromEntries([
    'view-transition-name: match-element', 'view-transition-name: auto', 'view-transition-class: card', 'view-transition-group: nearest', 'view-transition-scope: all', 'view-transition-scope: auto',
    'animation-timeline: scroll()', 'animation-timeline: view()', 'animation-range: entry 0% cover 30%', 'timeline-scope: --x', 'animation-trigger: view() play-forwards', 'timeline-trigger: --t view()',
    'transition-behavior: allow-discrete', 'overlay: auto', 'interpolate-size: allow-keywords', 'height: calc-size(auto, size)',
    'transition-timing-function: linear(0, 0.5 50%, 1)', 'translate: 10px 0', 'scale: 0.98', 'offset-path: ray(45deg)', 'content-visibility: auto', 'contain-intrinsic-size: auto 44px',
    'transition-delay: calc(sibling-index() * 20ms)', 'container-type: scroll-state', 'animation-composition: add', 'scroll-snap-type: x mandatory', 'overscroll-behavior: contain',
    'position-anchor: --a', 'corner-shape: squircle', 'backdrop-filter: blur(4px)', 'scrollbar-gutter: stable', 'dynamic-range-limit: standard', 'text-box: trim-both cap alphabetic',
    'selector(:active-view-transition-type(route))', 'selector(::view-transition-group-children(x))', 'selector(:popover-open)', 'selector(::scroll-marker)', 'at-rule(@starting-style)', 'at-rule(@view-transition)', 'at-rule(@property)', 'at-rule(@position-try)'
  ].map((d) => [d, sup(d)]))
  R.media = Object.fromEntries(['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(update: fast)', '(update: slow)', '(dynamic-range: high)', '(prefers-contrast: more)', '(forced-colors: active)', '(monochrome)', '(hover: hover)', '(pointer: fine)', '(any-pointer: coarse)', '(color-gamut: p3)'].map((q) => [q, matchMedia(q).matches]))
  R.screen = { colorDepth: screen.colorDepth, pixelDepth: screen.pixelDepth, dpr: devicePixelRatio }
  if (navigator.getBattery) { try { const b = await navigator.getBattery(); R.battery = { charging: b.charging, level: b.level, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime } } catch (e) { R.battery = `error: ${e.message}` } }

  // Frame cadence at rest.
  R.cadenceAtRest = await frames(1000)

  // Long Animation Frames: which blocking times are reported.
  const loaf = []
  if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push({ duration: Math.round(e.duration), blocking: Math.round(e.blockingDuration), scripts: e.scripts?.length ?? 0, hasStyleDuration: 'styleDuration' in e, keys: Object.keys(e.toJSON()) }) }).observe({ type: 'long-animation-frame', buffered: false })
  }
  const block = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* busy */ } }
  for (const ms of [20, 35, 60, 120]) { await raf(); block(ms); await raf(); await sleep(120) }
  await sleep(300)
  R.loaf = { blockedFor: [20, 35, 60, 120], entries: loaf.map(({ keys, ...e }) => e), keys: loaf[0]?.keys }

  // interpolate-size: does height 0 -> auto animate?
  const ah = document.getElementById('autoh'); ah.classList.add('open'); await raf()
  R.interpolateSize = { animations: ah.getAnimations().map((a) => a.transitionProperty ?? a.animationName) }
  // @starting-style on insert.
  const ss = document.createElement('div'); ss.className = 'ss'; ss.textContent = 'x'; document.body.append(ss); await raf()
  R.startingStyle = { animations: ss.getAnimations().map((a) => a.transitionProperty) }

  // View transitions.
  R.vt = {}
  try {
    const main = document.getElementById('main')
    main.style.viewTransitionName = 'panel'
    const t0 = performance.now()
    const vt = document.startViewTransition({ update: () => { main.firstElementChild.style.height = '200px' }, types: ['route'] })
    await vt.ready
    const cs = getComputedStyle(document.documentElement, '::view-transition-group(panel)')
    R.vt.groupBackdropFilter = cs.backdropFilter
    R.vt.groupWidth = cs.width
    R.vt.rootOldAnimDuration = getComputedStyle(document.documentElement, '::view-transition-old(root)').animationDuration
    R.vt.typesDuring = [...(vt.types ?? [])]
    R.vt.matchesTypeSelector = document.documentElement.matches(':active-view-transition-type(route)')
    R.vt.pseudoAnimations = document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith('::view-transition')).map((a) => `${a.effect.pseudoElement} ${a.animationName ?? ''} ${a.effect.getTiming().duration}`)
    await vt.finished
    R.vt.readyToFinishedMs = Math.round(performance.now() - t0)
    main.style.viewTransitionName = 'none'
  } catch (e) { R.vt.error = String(e) }
  try {
    if (typeof Element.prototype.startViewTransition === 'function') {
      const side = document.getElementById('side')
      const t0 = performance.now()
      const vt = side.startViewTransition(() => { side.style.background = 'rgb(20 40 60 / .5)' })
      await vt.ready
      R.vt.scopedPseudoOwner = document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith('::view-transition')).map((a) => `${a.effect.target?.id || a.effect.target?.tagName} ${a.effect.pseudoElement}`)
      await vt.finished
      R.vt.scopedMs = Math.round(performance.now() - t0)
    }
  } catch (e) { R.vt.scopedError = String(e) }

  // Hidden window: what keeps running?
  const ticker = document.getElementById('ticker'); let iter = 0; ticker.addEventListener('animationiteration', () => iter++)
  const countFor = async (ms) => { let rafs = 0; let on = true; const loop = () => { rafs++; if (on) requestAnimationFrame(loop) }; requestAnimationFrame(loop); const i0 = iter; const anim = ticker.getAnimations()[0]; const c0 = anim?.currentTime; await sleep(ms); on = false; return { visibility: document.visibilityState, rafs, animationIterations: iter - i0, cssAnimTimeAdvancedMs: anim ? Math.round(anim.currentTime - c0) : null } }
  R.visibleCounts = await countFor(600)
  await window.probe.hide(); await sleep(250)
  R.hiddenCounts = await countFor(600)
  try { const vt = document.startViewTransition(() => {}); await vt.ready.then(() => { R.hiddenVT = 'ran' }, (e) => { R.hiddenVT = `skipped: ${e.name}` }) } catch (e) { R.hiddenVT = `threw: ${e.name}` }
  await window.probe.show(); await sleep(400)
  R.shownAgainCounts = await countFor(400)
  const minimised = await window.probe.minimize(); await sleep(400)
  R.minimisedCounts = { isMinimized: minimised, ...(await countFor(600)) }
  await window.probe.restore(); await sleep(400)

  // Cost of the glass blur while something animates (software or hardware, whichever this machine has).
  R.blur = {}
  const side = document.getElementById('side'), main = document.getElementById('main')
  for (const size of [[1360, 860], [1920, 1080], [3840, 2160]]) {
    const got = await window.probe.resize(size[0], size[1]); await sleep(300)
    const key = `${innerWidth}x${innerHeight}`
    R.blur[key] = { asked: size, got }
    for (const blur of [0, 10, 20, 28]) {
      side.style.setProperty('--blur', `${blur}px`); main.style.setProperty('--blur', `${blur}px`)
      // (a) a dialog-sized card with its own blur animating over the panels
      const m = document.createElement('div'); m.className = 'mover'; m.style.setProperty('--pop', `${blur ? blur + 8 : 0}px`); m.style.animation = 'slide 400ms cubic-bezier(0.2,0.8,0.2,1) infinite alternate'; document.body.append(m)
      await sleep(150); const over = await frames(800); m.remove()
      // (b) something moving underneath the blurred panels (the blur must be redrawn every frame)
      const u = document.createElement('div'); u.className = 'under'; u.style.animation = 'under 800ms linear infinite alternate'; document.body.append(u)
      await sleep(150); const under = await frames(800); u.remove()
      // (c) nothing moving
      await sleep(100); const still = await frames(400)
      R.blur[key][`blur${blur}`] = { dialogOver: over, movingUnder: under, still }
    }
  }
  await window.probe.resize(1360, 860)

  // A table that draws every row: cost of building and laying it out.
  R.table = {}
  const host = document.getElementById('tablehost')
  const build = (rows, mode) => {
    host.textContent = ''
    const t0 = performance.now()
    if (mode.startsWith('table')) {
      const table = document.createElement('table'); table.style.cssText = 'width:100%;border-collapse:separate;border-spacing:0'
      const tb = document.createElement('tbody')
      for (let i = 0; i < rows; i++) { const tr = document.createElement('tr'); tr.style.height = '44px'; if (mode === 'table-cv') tr.style.cssText += ';content-visibility:auto;contain-intrinsic-size:auto 44px'; for (let c = 0; c < 8; c++) { const td = document.createElement('td'); td.textContent = `Row ${i} cell ${c} value`; td.style.padding = '6px 16px'; tr.append(td) } tb.append(tr) }
      table.append(tb); host.append(table)
    } else {
      for (let i = 0; i < rows; i++) { const tr = document.createElement('div'); tr.style.cssText = 'height:44px;display:grid;grid-template-columns:repeat(8,1fr);align-items:center' + (mode === 'div-cv' ? ';content-visibility:auto;contain-intrinsic-size:auto 44px' : ''); for (let c = 0; c < 8; c++) { const td = document.createElement('div'); td.textContent = `Row ${i} cell ${c} value`; td.style.padding = '6px 16px'; tr.append(td) } host.append(tr) }
    }
    const built = performance.now(); void host.scrollHeight; const laid = performance.now()
    return { buildMs: Math.round(built - t0), styleLayoutMs: Math.round(laid - built), scrollHeight: host.scrollHeight }
  }
  for (const rows of [500, 2000, 5000]) for (const mode of ['table', 'table-cv', 'div', 'div-cv']) { R.table[`${mode}-${rows}`] = build(rows, mode); await raf(); await sleep(30) }
  host.textContent = ''
}
run().catch((e) => { R.fatal = String(e && e.stack || e) }).finally(() => window.probe.done(R))
