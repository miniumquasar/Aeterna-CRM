// Probe 2 (Linux build of the repository's Electron): cross-origin isolation on the app scheme,
// @page margin boxes in printToPDF, the built-in PDF viewer served from memory, forced-colours emulation.
const { app, BrowserWindow, protocol } = require('electron')
const zlib = require('node:zlib')

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'self' blob:"

app.commandLine.appendSwitch('lang', 'en-GB')
protocol.registerSchemesAsPrivileged([
  { scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  { scheme: 'aeterna-doc', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

const ISOLATED = `<!doctype html><html><head><meta charset="utf-8"><title>iso</title></head><body><script src="iso.js"></script></body></html>`
const ISOLATED_JS = `window.__iso = async () => { let w = 'n/a'; try { const wk = new Worker(URL.createObjectURL(new Blob(['postMessage([typeof SharedArrayBuffer, self.crossOriginIsolated])'], {type:'text/javascript'}))); w = await new Promise((r) => { wk.onmessage = (e) => r(JSON.stringify(e.data)); wk.onerror = (e) => r('worker error ' + e.message); setTimeout(() => r('timeout'), 3000) }) } catch (e) { w = 'err ' + e } return { crossOriginIsolated, sab: typeof SharedArrayBuffer, worker: w, mem: typeof performance.measureUserAgentSpecificMemory } }`

const PRINT = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>print</title><style>
@page { size: A4; margin: 14mm 12mm 18mm 12mm; @bottom-center { content: "Page " counter(page) " of " counter(pages); font: 9pt sans-serif; } @top-right { content: "Client pack"; font: 9pt sans-serif; } }
p { break-after: page; }
</style></head><body><p>one</p><p>two</p><p>three</p></body></html>`

const FORCED = `<!doctype html><html><head><meta charset="utf-8"><title>fc</title><style>
.a { background: rgb(60 18 36); color: rgb(251 238 244); border: 1px solid rgb(255 200 222 / 0.1); }
.b { background: Highlight; color: HighlightText; forced-color-adjust: none; }
svg rect { fill: rgb(227 74 106); }
</style></head><body><div class="a" id="a">x</div><div class="b" id="b">y</div><svg width="10" height="10"><rect id="r" width="10" height="10"/></svg><script src="fc.js"></script></body></html>`
const FORCED_JS = `window.__fc = () => { const g = (id, p) => getComputedStyle(document.getElementById(id))[p]; return { forced: matchMedia('(forced-colors: active)').matches, contrastMore: matchMedia('(prefers-contrast: more)').matches, contrastCustom: matchMedia('(prefers-contrast: custom)').matches, contrastLess: matchMedia('(prefers-contrast: less)').matches, scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', aBg: g('a', 'backgroundColor'), aColor: g('a', 'color'), aBorder: g('a', 'borderTopColor'), bBg: g('b', 'backgroundColor'), svgFill: g('r', 'fill') } }`

function pdfText(buf) {
  // Inflate every Flate stream and collect the text operators.
  const out = []
  const s = buf.toString('latin1')
  let at = 0
  for (;;) {
    const a = s.indexOf('stream', at)
    if (a < 0) break
    const b = s.indexOf('endstream', a)
    if (b < 0) break
    let start = a + 6
    if (s[start] === '\r') start++
    if (s[start] === '\n') start++
    try {
      out.push(zlib.inflateSync(buf.subarray(start, b)).toString('latin1'))
    } catch {
      // not a Flate stream
    }
    at = b + 9
  }
  return out.join('\n')
}

app.whenReady().then(async () => {
  let pdfBytes = null
  protocol.handle('aeterna', (request) => {
    try { return answer(request) } catch (e) { handlerErrors.push(String(e)); return new Response('handler error', { status: 500 }) }
  })
  const handlerErrors = []
  const answer = (request) => {
    const url = new URL(request.url)
    const h = (type, extra = {}) => ({ headers: { 'content-type': type, 'content-security-policy': CSP, ...extra } })
    const iso = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' }
    if (url.pathname === '/iso.html') return new Response(ISOLATED, h('text/html; charset=utf-8', iso))
    if (url.pathname === '/iso.js') return new Response(ISOLATED_JS, h('text/javascript; charset=utf-8', iso))
    if (url.pathname === '/print.html') return new Response(PRINT, h('text/html; charset=utf-8'))
    if (url.pathname === '/fc.html') return new Response(FORCED, h('text/html; charset=utf-8'))
    if (url.pathname === '/fc.js') return new Response(FORCED_JS, h('text/javascript; charset=utf-8'))
    return new Response('Not found', { status: 404 })
  }
  protocol.handle('aeterna-doc', () => new Response(pdfBytes, { headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store' } }))

  const steps = (process.argv.find((a) => a.startsWith('steps=')) || 'steps=1234').slice(6)
  const result = new Proxy({}, { set(t, k, v) { t[k] = v; process.stdout.write('STEP ' + String(k) + ' = ' + JSON.stringify(v) + '\n'); return true } })
  const base = { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true }

  if (steps.includes('1')) {
  // 1. Cross-origin isolation on the app's scheme.
  const w1 = new BrowserWindow({ show: false, webPreferences: base })
  try {
    await w1.loadURL('aeterna://app/iso.html')
    result.isolation = await w1.webContents.executeJavaScript('window.__iso()', true).catch((e) => 'err ' + e)
  } catch (e) { result.isolation = 'load err ' + e }
  w1.destroy()

  }
  if (steps.includes('2')) {
  // 2. @page margin boxes through printToPDF.
  const w2 = new BrowserWindow({ show: false, webPreferences: base })
  try {
    await w2.loadURL('aeterna://app/print.html')
    pdfBytes = await w2.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
    const text = pdfText(pdfBytes)
    require('node:fs').writeFileSync(require('node:path').join(__dirname, 'sample.pdf'), pdfBytes)
    result.print = { bytes: pdfBytes.length, sample: text.replace(/\s+/g, ' ').slice(0, 600), pages: (pdfBytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, hasTextOps: /Tj|TJ/.test(text), streams: text.length }
  } catch (e) {
    result.print = 'err ' + e
  }
  w2.destroy()

  }
  if (steps.includes('3')) {
  if (!pdfBytes) pdfBytes = require('node:fs').readFileSync(require('node:path').join(__dirname, 'sample.pdf'))
  // 3. The built-in PDF viewer, fed from memory by a protocol handler (no file on disk).
  for (const plugins of (process.argv.includes("pluginsTrue") ? [true] : [false])) {
    const w3 = new BrowserWindow({ show: true, width: 800, height: 600, webPreferences: { ...base, plugins } })
    const events = []
    w3.webContents.on('did-fail-load', (_e, code, desc) => events.push('did-fail-load ' + code + ' ' + desc))
    w3.webContents.session.on('will-download', (e, item) => { events.push('will-download ' + item.getMimeType()); e.preventDefault() })
    try {
      await Promise.race([w3.loadURL('aeterna-doc://doc/preview.pdf'), new Promise((_, rej) => setTimeout(() => rej(new Error('load timeout')), 8000))])
      await new Promise((r) => setTimeout(r, 2500))
      const frames = w3.webContents.mainFrame.framesInSubtree.map((f) => f.url)
      result['pdfShot plugins=' + plugins] = await w3.webContents.capturePage().then((img) => { require('node:fs').writeFileSync(require('node:path').join(__dirname, 'pdf-' + plugins + '.png'), img.toPNG()); return img.getSize() }).catch((e) => 'shot err ' + e)
      const info = await w3.webContents.executeJavaScript('({ ct: document.contentType, embeds: document.querySelectorAll("embed").length, embedType: (document.querySelector("embed")||{}).type, title: document.title })').catch((e) => 'err ' + e)
      result['pdfViewer plugins=' + plugins] = { frames, info, events }
    } catch (e) {
      result['pdfViewer plugins=' + plugins] = { error: String(e), events }
    }
    w3.destroy()
  }

  }
  if (steps.includes('4')) {
  // 4. Forced colours, emulated through the DevTools protocol.
  const w4 = new BrowserWindow({ show: false, webPreferences: base })
  try {
    await w4.loadURL('aeterna://app/fc.html')
    result.forcedBefore = await w4.webContents.executeJavaScript('window.__fc()').catch((e) => 'err ' + e)
    w4.webContents.debugger.attach('1.3')
    await w4.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: 'dark' }] })
    result.forcedAfter = await w4.webContents.executeJavaScript('window.__fc()')
    await w4.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }, { name: 'prefers-reduced-transparency', value: 'reduce' }] })
    result.contrastMoreEmulated = await w4.webContents.executeJavaScript('({ more: matchMedia("(prefers-contrast: more)").matches, rt: matchMedia("(prefers-reduced-transparency: reduce)").matches })')
  } catch (e) {
    result.forcedAfter = 'err ' + e
  }
  w4.destroy()

  }
  result.handlerErrors = handlerErrors
  process.stdout.write('PROBE_JSON_START' + JSON.stringify(result, null, 1) + 'PROBE_JSON_END\n')
  app.exit(0)
})
