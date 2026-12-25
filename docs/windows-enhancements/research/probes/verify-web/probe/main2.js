// Second probe: built-in AI create(), chart-to-PNG clipboard copy, Ctrl+wheel zoom-changed.
const { app, BrowserWindow, protocol, session, clipboard } = require('electron')
const fs = require('fs')
const path = require('path')
const OUT = path.join(__dirname, 'out')
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', path.join(OUT, 'profile-p2'))
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'self' blob:"
protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])
const PAGE = '<!doctype html><html><head><meta charset="utf-8"></head><body><svg id="chart" xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect x="10" y="10" width="50" height="80" fill="#c00"/><text x="70" y="50" font-size="14">Overdue</text></svg><script src="p2.js"></script></body></html>'
const JS = `
window.__r = {}
;(async () => {
  const R = window.__r
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error('timeout ' + ms + 'ms')), ms))])
  try { const s = await withTimeout(LanguageModel.create(), 6000); R.lmCreate = 'created'; s.destroy && s.destroy() } catch (e) { R.lmCreate = e.name + ': ' + e.message }
  try { const s = await withTimeout(Summarizer.create(), 6000); R.sumCreate = 'created' } catch (e) { R.sumCreate = e.name + ': ' + e.message }
  try { R.transAvail = await Translator.availability({ sourceLanguage: 'en', targetLanguage: 'fr' }) } catch (e) { R.transAvail = e.name + ': ' + e.message }
  R.ready = true
})()
window.__copyChart = async () => {
  const svg = document.getElementById('chart')
  const xml = new XMLSerializer().serializeToString(svg)
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
  const img = new Image()
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('img load failed')); img.src = url })
  const c = document.createElement('canvas'); c.width = 400; c.height = 200
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 200); g.drawImage(img, 0, 0, 400, 200)
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'))
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  return 'ok ' + blob.size
}
`
app.whenReady().then(async () => {
  const R = {}
  const deny = (_wc, p) => p === 'clipboard-sanitized-write'
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(deny(wc, p)))
  session.defaultSession.setPermissionCheckHandler((wc, p) => deny(wc, p))
  protocol.handle('aeterna', async (req) => {
    const u = new URL(req.url)
    if (u.pathname === '/p2.js') return new Response(JS, { headers: { 'content-security-policy': CSP, 'content-type': 'text/javascript' } })
    return new Response(PAGE, { headers: { 'content-security-policy': CSP, 'content-type': 'text/html' } })
  })
  const win = new BrowserWindow({ width: 800, height: 600, webPreferences: { contextIsolation: true, sandbox: true } })
  const zoomEvents = []
  win.webContents.on('zoom-changed', (_e, dir) => zoomEvents.push(dir))
  await win.loadURL('aeterna://app/index.html')
  win.focus(); win.webContents.focus()
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 500)); const r = await win.webContents.executeJavaScript('window.__r'); if (r && r.ready) break }
  R.ai = await win.webContents.executeJavaScript('window.__r')
  try { R.copyChart = await win.webContents.executeJavaScript('window.__copyChart()', true) } catch (e) { R.copyChart = String(e) }
  const img = clipboard.readImage()
  R.clipboardImage = img.isEmpty() ? 'empty' : img.getSize()
  R.clipboardFormats = clipboard.availableFormats()
  // Ctrl + wheel: does Electron zoom by itself, or only emit zoom-changed?
  const before = win.webContents.getZoomFactor()
  win.webContents.sendInputEvent({ type: 'mouseWheel', x: 100, y: 100, deltaX: 0, deltaY: 120, wheelTicksY: 1, canScroll: true, modifiers: ['control'] })
  await new Promise((r) => setTimeout(r, 800))
  R.zoomEvents = zoomEvents
  R.zoomBefore = before
  R.zoomAfter = win.webContents.getZoomFactor()
  fs.writeFileSync(path.join(OUT, 'result-p2.json'), JSON.stringify(R, null, 1))
  app.quit()
}).catch((e) => { fs.writeFileSync(path.join(OUT, 'result-p2.json'), String(e && e.stack || e)); app.quit() })
