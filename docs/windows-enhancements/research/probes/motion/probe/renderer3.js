// Scratch probe 3 (research only): does slow compositing create long-animation-frame entries; do end events fire while hidden; view-transition overhead.
const R = {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const raf = () => new Promise((r) => requestAnimationFrame(r))
const el = (cls, parent, style) => { const e = document.createElement('div'); e.className = cls; if (style) e.style.cssText = style; parent.append(e); return e }
const main = document.getElementById('main'), page = document.getElementById('page')
async function run() {
  await window.probe.resize(1360, 860); await sleep(300)
  const loaf = []
  new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push({ t: Math.round(e.startTime), duration: Math.round(e.duration), blocking: Math.round(e.blockingDuration), scripts: e.scripts.length }) }).observe({ type: 'long-animation-frame' })
  for (const glass of ['none', 'blur']) {
    document.documentElement.dataset.glass = glass; await sleep(200)
    const before = loaf.length
    // (1) CSS-only spinner in the glass panel, no script per frame
    const sp = el('spinner', main, 'animation: spin 1s linear infinite'); await sleep(2000); sp.remove(); await sleep(150)
    const afterCss = loaf.length
    // (2) the same with a requestAnimationFrame callback every frame (like the count-up)
    const sp2 = el('spinner', main, 'animation: spin 1s linear infinite'); let on = true, n = 0; const loop = () => { n++; if (on) requestAnimationFrame(loop) }; requestAnimationFrame(loop); await sleep(2000); on = false; sp2.remove(); await sleep(150)
    const afterRaf = loaf.length
    R[`loaf ${glass}`] = { cssOnlySpinner2s: afterCss - before, withRafLoop2s: afterRaf - afterCss, rafCallbacks: n, sample: loaf.slice(before, before + 6) }
    // (3) view transition end to end
    const t0 = performance.now(); const vt = document.startViewTransition(() => { page.firstElementChild.style.height = page.firstElementChild.style.height === '200px' ? '120px' : '200px' }); await vt.ready; const t1 = performance.now(); await vt.finished; const t2 = performance.now()
    const s0 = performance.now(); const svt = page.startViewTransition(() => { page.firstElementChild.style.height = page.firstElementChild.style.height === '200px' ? '120px' : '200px' }); await svt.ready; const s1 = performance.now(); await svt.finished; const s2 = performance.now()
    R[`viewTransition ${glass}`] = { documentCallToReadyMs: Math.round(t1 - t0), documentReadyToFinishedMs: Math.round(t2 - t1), scopedCallToReadyMs: Math.round(s1 - s0), scopedReadyToFinishedMs: Math.round(s2 - s1) }
  }
  // (4) do end events fire while the window is hidden?
  document.documentElement.dataset.glass = 'none'
  const box = el('card', main, 'transition: opacity 200ms linear; opacity: 1'); await raf(); await raf()
  let transitionEnded = null, waapiFinished = null, timerFired = null
  const start = performance.now()
  box.addEventListener('transitionend', () => { transitionEnded = Math.round(performance.now() - start) })
  box.style.opacity = '0'
  const a = el('card', main).animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' }); a.finished.then(() => { waapiFinished = Math.round(performance.now() - start) })
  setTimeout(() => { timerFired = Math.round(performance.now() - start) }, 250)
  await window.probe.hide(); await sleep(1500)
  R.whileHidden = { visibility: document.visibilityState, transitionEndedAtMs: transitionEnded, waapiFinishedAtMs: waapiFinished, timerFiredAtMs: timerFired }
  await window.probe.show(); await sleep(600)
  R.afterShownAgain = { transitionEndedAtMs: transitionEnded, waapiFinishedAtMs: waapiFinished, timerFiredAtMs: timerFired }
}
run().catch((e) => { R.fatal = String(e && e.stack || e) }).finally(() => window.probe.done(R))
