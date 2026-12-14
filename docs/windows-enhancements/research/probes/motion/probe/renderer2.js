// Scratch probe 2 (research only): frame time of each kind of motion, with and without the glass blur.
const R = { cases: {} }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const raf = () => new Promise((r) => requestAnimationFrame(r))
const stats = (a) => { const s = [...a].sort((x, y) => x - y); const sum = s.reduce((p, c) => p + c, 0); return { n: s.length, avg: +(sum / s.length).toFixed(1), p50: +s[Math.floor(s.length * 0.5)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1) } }
async function frames(ms) { const d = []; let last = performance.now(); const end = last + ms; while (performance.now() < end) { const t = await raf(); d.push(t - last); last = t } return stats(d) }
const el = (cls, parent, style) => { const e = document.createElement('div'); e.className = cls; if (style) e.style.cssText = style; parent.append(e); return e }
const side = document.getElementById('side'), main = document.getElementById('main'), page = document.getElementById('page')
const cases = {
  still: () => [],
  spinnerInPanel: () => [el('spinner', main, 'animation: spin 1s linear infinite')],
  markerSlideInSidebar: () => [el('marker', side, 'animation: slideY 600ms cubic-bezier(0.2,0.8,0.2,1) infinite alternate')],
  skeletonBackgroundPosition: () => Array.from({ length: 6 }, () => el('skel bg', main, 'animation: shimmerBg 1.6s linear infinite')),
  skeletonTransformSweep: () => Array.from({ length: 6 }, () => { const s = el('skel tx', main); const st = document.createElement('style'); st.textContent = '.skel.tx::after{animation:shimmerTx 1.6s linear infinite}'; s.append(st); return s }),
  pageRiseIn: () => { page.style.animation = 'rise 400ms cubic-bezier(0.2,0.8,0.2,1) infinite alternate'; return [{ remove: () => { page.style.animation = '' } }] },
  pageFadeOnly: () => { page.style.animation = 'fadeOnly 400ms linear infinite alternate'; return [{ remove: () => { page.style.animation = '' } }] },
  dialogMoveScaleWithScrim: () => { const s = el('scrim', document.body); const d = el('dialog', document.body, 'animation: moveScale 400ms cubic-bezier(0.2,0.8,0.2,1) infinite alternate'); return [s, d] },
  dialogFadeOnlyWithScrim: () => { const s = el('scrim', document.body); const d = el('dialog', document.body, 'animation: fadeOnly 400ms linear infinite alternate'); return [s, d] },
  dialogOpenStill: () => [el('scrim', document.body), el('dialog', document.body)]
}
async function run() {
  for (const size of [[1360, 860], [1920, 1080]]) {
    await window.probe.resize(size[0], size[1]); await sleep(300)
    for (const glass of ['none', 'lite', 'blur']) {
      document.documentElement.dataset.glass = glass; await sleep(120)
      for (const [name, make] of Object.entries(cases)) {
        const made = make(); await sleep(120)
        const s = await frames(700)
        for (const m of made) m.remove()
        R.cases[`${size.join('x')} ${glass} ${name}`] = s
        await sleep(60)
      }
    }
  }
}
run().catch((e) => { R.fatal = String(e && e.stack || e) }).finally(() => window.probe.done(R))
