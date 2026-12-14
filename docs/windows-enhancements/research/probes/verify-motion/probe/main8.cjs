const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1920, height: 1080, useContentSize: true, show: true })
  await win.loadFile(path.join(__dirname, 'blur.html'))
  await new Promise(r => setTimeout(r, 500))
  const js = (c) => win.webContents.executeJavaScript(c)
  const r = {}
  r.cssOnly = await js(`new Promise(res => { document.body.className = 'blur'; const e = []; const po = new PerformanceObserver(l => l.getEntries().forEach(x => e.push({ d: Math.round(x.duration), b: Math.round(x.blockingDuration) }))); po.observe({ type: 'long-animation-frame' }); setTimeout(() => { po.disconnect(); res(e) }, 2000) })`)
  r.rafScript = await js(`new Promise(res => { const e = []; const po = new PerformanceObserver(l => l.getEntries().forEach(x => e.push({ d: Math.round(x.duration), b: Math.round(x.blockingDuration) }))); po.observe({ type: 'long-animation-frame' }); let go = true; const f = () => { document.title = String(performance.now()); if (go) requestAnimationFrame(f) }; requestAnimationFrame(f); setTimeout(() => { go = false; po.disconnect(); res(e) }, 2000) })`)
  r.blocking = await js(`new Promise(res => { document.body.className = 'solid'; const e = []; const po = new PerformanceObserver(l => l.getEntries().forEach(x => e.push({ d: Math.round(x.duration), b: Math.round(x.blockingDuration) }))); po.observe({ type: 'long-animation-frame' }); setTimeout(() => { const t = performance.now(); while (performance.now() - t < 35) {} }, 100); setTimeout(() => { const t = performance.now(); while (performance.now() - t < 120) {} }, 600); setTimeout(() => { po.disconnect(); res(e) }, 1500) })`)
  fs.writeFileSync(path.join(__dirname, 'result8.json'), JSON.stringify(r))
  app.quit()
})
