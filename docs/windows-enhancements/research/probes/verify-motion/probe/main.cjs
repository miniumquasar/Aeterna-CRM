const { app, BrowserWindow, systemPreferences } = require('electron')
const fs = require('fs')
const path = require('path')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 700, show: true, webPreferences: { sandbox: true, contextIsolation: true } })
  await win.loadURL('data:text/html,<!doctype html><html><head><style>#a{color:red}</style></head><body><div id=a>x</div><div id=b>y</div></body></html>')
  const page = await win.webContents.executeJavaScript(`(async () => {
    const s = (p) => { try { return CSS.supports(p) } catch (e) { return 'err ' + e.message } }
    const mq = (q) => { const m = matchMedia(q); return m.media === 'not all' ? 'unsupported' : m.matches }
    const r = {}
    r.ua = navigator.userAgent
    r.css = {
      'animation-timeline: scroll()': s('animation-timeline: scroll()'),
      'animation-timeline: view()': s('animation-timeline: view()'),
      'animation-range: entry 0% cover 50%': s('animation-range: entry 0% cover 50%'),
      'interpolate-size: allow-keywords': s('interpolate-size: allow-keywords'),
      'height: calc-size(auto, size)': s('height: calc-size(auto, size)'),
      'view-transition-name: match-element': s('view-transition-name: match-element'),
      'view-transition-name: auto': s('view-transition-name: auto'),
      'view-transition-name: foo': s('view-transition-name: foo'),
      'view-transition-class: card': s('view-transition-class: card'),
      'view-transition-group: contain': s('view-transition-group: contain'),
      'view-transition-group: nearest': s('view-transition-group: nearest'),
      'view-transition-scope: all': s('view-transition-scope: all'),
      'linear() easing': s('transition-timing-function: linear(0, 0.5 30%, 1)'),
      'transition-behavior: allow-discrete': s('transition-behavior: allow-discrete'),
      'overlay: auto': s('overlay: auto'),
      'width: calc(sibling-index() * 1px)': s('width: calc(sibling-index() * 1px)'),
      'animation-delay: calc(sibling-index() * 20ms)': s('animation-delay: calc(sibling-index() * 20ms)'),
      'container-type: scroll-state': s('container-type: scroll-state'),
      'anchor-name: --x': s('anchor-name: --x'),
      'position-anchor: --x': s('position-anchor: --x'),
      'appearance: base-select': s('appearance: base-select'),
      'content-visibility: auto': s('content-visibility: auto'),
      'contain-intrinsic-size: auto 40px': s('contain-intrinsic-size: auto 40px'),
      'animation-trigger: --t play': s('animation-trigger: --t play'),
      'timeline-trigger-name: --t': s('timeline-trigger-name: --t'),
      'animation-composition: add': s('animation-composition: add'),
      'translate: 10px': s('translate: 10px'),
      'scroll-behavior: smooth': s('scroll-behavior: smooth'),
      'scroll-timeline-name: --a': s('scroll-timeline-name: --a'),
      'reading-flow: grid-rows': s('reading-flow: grid-rows'),
      'corner-shape: squircle': s('corner-shape: squircle'),
      'selector(:active-view-transition-type(forward))': s('selector(:active-view-transition-type(forward))'),
      'selector(:active-view-transition)': s('selector(:active-view-transition)'),
      'selector(::picker(select))': s('selector(::picker(select))'),
      'selector(::checkmark)': s('selector(::checkmark)'),
      'selector(::picker-icon)': s('selector(::picker-icon)'),
      'selector(:open)': s('selector(:open)'),
      'selector(::details-content)': s('selector(::details-content)'),
      'selector(::scroll-marker)': s('selector(::scroll-marker)'),
      'selector(::view-transition-group-children(*))': s('selector(::view-transition-group-children(*))'),
      'selector(:popover-open)': s('selector(:popover-open)'),
      'text-box: trim-both cap alphabetic': s('text-box: trim-both cap alphabetic'),
      'field-sizing: content': s('field-sizing: content'),
      'scroll-initial-target: nearest': s('scroll-initial-target: nearest'),
      'scroll-target-group: auto': s('scroll-target-group: auto'),
      'will-change: transform': s('will-change: transform'),
      'backdrop-filter: blur(4px)': s('backdrop-filter: blur(4px)'),
      'dynamic-range-limit: standard': s('dynamic-range-limit: standard'),
    }
    r.mq = {
      'prefers-reduced-motion': mq('(prefers-reduced-motion: reduce)'),
      'prefers-reduced-transparency': mq('(prefers-reduced-transparency: reduce)'),
      'prefers-contrast': mq('(prefers-contrast: more)'),
      'forced-colors': mq('(forced-colors: active)'),
      'hover: hover': mq('(hover: hover)'),
      'pointer: fine': mq('(pointer: fine)'),
      'any-pointer: coarse': mq('(any-pointer: coarse)'),
      'update: fast': mq('(update: fast)'),
      'dynamic-range: high': mq('(dynamic-range: high)'),
      'prefers-reduced-data': mq('(prefers-reduced-data: reduce)'),
    }
    r.js = {
      'document.startViewTransition': typeof document.startViewTransition,
      'Element.prototype.startViewTransition': typeof Element.prototype.startViewTransition,
      'document.activeViewTransition': 'activeViewTransition' in document,
      'ViewTransition.types': typeof ViewTransition !== 'undefined' && 'types' in ViewTransition.prototype,
      'ViewTransition.waitUntil': typeof ViewTransition !== 'undefined' && 'waitUntil' in ViewTransition.prototype,
      'CSSStartingStyleRule': typeof CSSStartingStyleRule,
      'CSSViewTransitionRule': typeof CSSViewTransitionRule,
      'ScrollTimeline': typeof ScrollTimeline,
      'ViewTimeline': typeof ViewTimeline,
      'Element.prototype.animate': typeof Element.prototype.animate,
      'Element.prototype.moveBefore': typeof Element.prototype.moveBefore,
      'navigator.getBattery': typeof navigator.getBattery,
      'PerformanceObserver.supportedEntryTypes': PerformanceObserver.supportedEntryTypes,
      'PerformanceLongAnimationFrameTiming': typeof PerformanceLongAnimationFrameTiming,
      'LoAF styleDuration (PerformanceScriptTiming)': typeof PerformanceScriptTiming !== 'undefined' ? Object.getOwnPropertyNames(PerformanceScriptTiming.prototype) : 'none',
      'LoAF fields': typeof PerformanceLongAnimationFrameTiming !== 'undefined' ? Object.getOwnPropertyNames(PerformanceLongAnimationFrameTiming.prototype) : 'none',
      'CSS.registerProperty': typeof CSS.registerProperty,
      'HTMLElement.prototype.showPopover': typeof HTMLElement.prototype.showPopover,
      'HTMLDialogElement.prototype.requestClose': typeof HTMLDialogElement.prototype.requestClose,
      'HTMLElement.prototype.inert': 'inert' in HTMLElement.prototype,
      'document.timeline': typeof document.timeline,
      'Animation.prototype.overallProgress': typeof Animation !== 'undefined' && 'overallProgress' in Animation.prototype,
      'scheduler.yield': typeof scheduler !== 'undefined' && typeof scheduler.yield,
      'requestIdleCallback': typeof requestIdleCallback,
      'onscrollend': 'onscrollend' in window,
      'interestfor attr (HTMLButtonElement.interestForElement)': 'interestForElement' in HTMLButtonElement.prototype,
      'commandForElement': 'commandForElement' in HTMLButtonElement.prototype,
    }
    // starting-style test
    const st = document.createElement('style'); st.textContent = '@starting-style { #a { opacity: 0 } }'; document.head.appendChild(st)
    r.startingStyleRuleParsed = st.sheet.cssRules.length > 0 ? st.sheet.cssRules[0].constructor.name : 'none'
    // whether startViewTransition runs (document)
    try {
      const vt = document.startViewTransition(() => { document.getElementById('a').textContent = 'z' })
      await vt.finished.then(() => r.vtFinished = 'ok', (e) => r.vtFinished = 'rejected ' + e)
    } catch (e) { r.vtFinished = 'throw ' + e.message }
    try {
      const el = document.getElementById('b')
      const vt2 = el.startViewTransition ? el.startViewTransition(() => { el.textContent = 'w' }) : null
      if (vt2) await vt2.finished.then(() => r.vt2Finished = 'ok', (e) => r.vt2Finished = 'rejected ' + e)
      else r.vt2Finished = 'no api'
    } catch (e) { r.vt2Finished = 'throw ' + e.message }
    return r
  })()`)
  const gpu = app.getGPUFeatureStatus()
  const anim = systemPreferences.getAnimationSettings()
  const out = { versions: process.versions, gpu, anim, hwAccel: app.isHardwareAccelerationEnabled(), page }
  fs.writeFileSync(path.join(__dirname, 'result.json'), JSON.stringify(out, null, 1))
  app.quit()
})
