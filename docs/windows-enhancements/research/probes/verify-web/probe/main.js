// Independent probe for the web-lane verification (Linux build of Electron 42.11.18).
// Mirrors the app: aeterna:// scheme (standard, secure, supportFetchAPI, codeCache),
// the CSP header, and a permission rule that allows only clipboard-sanitized-write.
const { app, BrowserWindow, protocol, session, clipboard, nativeImage } = require('electron')
const fs = require('fs')
const path = require('path')

const OUT = path.join(__dirname, 'out')
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', path.join(OUT, 'profile-' + (process.env.PROBE_TAG || 'x')))

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'self' blob:"

protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])

const results = {}
function done() {
  fs.writeFileSync(path.join(OUT, 'result-' + (process.env.PROBE_TAG || 'x') + '.json'), JSON.stringify(results, null, 1))
  app.quit()
}

const PAGE = fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8')
const PAGEJS = fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8')
const PRINT = fs.readFileSync(path.join(__dirname, 'print.html'), 'utf8')
const DATE = fs.readFileSync(path.join(__dirname, 'date.html'), 'utf8')

app.whenReady().then(async () => {
  const deny = (_wc, permission) => permission === 'clipboard-sanitized-write'
  const seen = []
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => { seen.push('req:' + permission); cb(deny(wc, permission)) })
  session.defaultSession.setPermissionCheckHandler((wc, permission) => { seen.push('chk:' + permission); return deny(wc, permission) })

  // A small PDF made by Chromium itself, served from memory.
  let pdfBytes = null
  protocol.handle('aeterna', async (request) => {
    const u = new URL(request.url)
    const h = { 'content-security-policy': CSP }
    if (u.pathname === '/index.html') return new Response(PAGE, { headers: { ...h, 'content-type': 'text/html' } })
    if (u.pathname === '/page.js') return new Response(PAGEJS, { headers: { ...h, 'content-type': 'text/javascript' } })
    if (u.pathname === '/print.html') return new Response(PRINT, { headers: { ...h, 'content-type': 'text/html' } })
    if (u.pathname === '/date.html') return new Response(DATE, { headers: { ...h, 'content-type': 'text/html' } })
    if (u.pathname === '/doc.pdf') return new Response(pdfBytes, { headers: { 'content-type': 'application/pdf' } })
    return new Response('no', { status: 404 })
  })

  results.versions = process.versions
  results.gpuFeatureStatus = app.getGPUFeatureStatus()

  const win = new BrowserWindow({
    width: 1200, height: 800, show: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#ffffff', symbolColor: '#000000', height: 40 },
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true }
  })
  await win.loadURL('aeterna://app/index.html')
  win.focus(); win.webContents.focus()
  // Give the page time to run its async checks.
  await new Promise((r) => setTimeout(r, 2500))
  results.page = await win.webContents.executeJavaScript('window.__probe')

  // Paste test: an image and HTML on the clipboard, pasted with the Edit command (a user paste).
  const png = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
  clipboard.writeImage(png)
  await win.webContents.executeJavaScript("document.getElementById('pastebox').focus(); true")
  win.webContents.paste()
  await new Promise((r) => setTimeout(r, 800))
  results.pasteImage = await win.webContents.executeJavaScript('window.__paste || null')
  clipboard.write({ text: 'a\tb', html: '<table><tr><td>a</td><td>b</td></tr></table>' })
  await win.webContents.executeJavaScript("window.__paste = null; document.getElementById('pastebox').focus(); true")
  win.webContents.paste()
  await new Promise((r) => setTimeout(r, 800))
  results.pasteHtml = await win.webContents.executeJavaScript('window.__paste || null')

  // Clipboard write of table + text from the page, with focus.
  results.clipboardWrite = await win.webContents.executeJavaScript(`(async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<table><tr><td>1</td></tr></table>'], { type: 'text/html' }), 'text/plain': new Blob(['1'], { type: 'text/plain' }) })]); return 'ok' } catch (e) { return String(e) }
  })()`, true)
  results.clipboardAfterWrite = { html: clipboard.readHTML(), text: clipboard.readText() }

  // Visual zoom call.
  try { await win.webContents.setVisualZoomLevelLimits(1, 3); results.visualZoom = 'ok' } catch (e) { results.visualZoom = String(e) }

  // Print to PDF with page-margin boxes.
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  await pw.loadURL('aeterna://app/print.html')
  const pdf = await pw.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, generateTaggedPDF: true, generateDocumentOutline: true })
  fs.writeFileSync(path.join(OUT, 'print.pdf'), pdf)
  pdfBytes = pdf
  pw.destroy()

  // PDF viewer: load the PDF from memory in a window with plugins off (default).
  const vw = new BrowserWindow({ show: true, width: 900, height: 700, webPreferences: { sandbox: true, contextIsolation: true, plugins: false } })
  vw.webContents.session.on('will-download', (e, item) => { results.pdfWillDownload = item.getFilename(); e.preventDefault() })
  try { await vw.loadURL('aeterna://app/doc.pdf') } catch (e) { results.pdfLoadErr = String(e) }
  await new Promise((r) => setTimeout(r, 3000))
  results.pdfViewerFrames = vw.webContents.mainFrame.framesInSubtree.map((f) => f.url)
  results.pdfViewerUrl = vw.webContents.getURL()
  const img = await vw.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'pdfviewer.png'), img.toPNG())
  vw.destroy()

  // Date field under the chosen --lang.
  const dw = new BrowserWindow({ show: true, width: 500, height: 200, webPreferences: { sandbox: true, contextIsolation: true } })
  await dw.loadURL('aeterna://app/date.html')
  await new Promise((r) => setTimeout(r, 800))
  results.dateLocale = await dw.webContents.executeJavaScript('({ lang: navigator.language, langs: navigator.languages, intl: new Intl.DateTimeFormat().resolvedOptions().locale, sample: new Date(2026, 11, 13).toLocaleDateString() })')
  results.appLocale = app.getLocale()
  results.systemLocale = app.getSystemLocale()
  results.preferredSystemLanguages = app.getPreferredSystemLanguages()
  const dimg = await dw.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, 'date-' + (process.env.PROBE_TAG || 'x') + '.png'), dimg.toPNG())
  dw.destroy()

  results.permissionsSeen = seen
  done()
}).catch((e) => { results.fatal = String(e && e.stack || e); done() })
