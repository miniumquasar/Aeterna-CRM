const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 800, height: 600, show: true })
  await win.loadFile(path.join(__dirname, 'page7.html'))
  const r = await win.webContents.executeJavaScript(`(async () => { const vt = document.startViewTransition(() => { document.getElementById('p').textContent = 'changed' }); await vt.ready; const de = document.documentElement; const out = {}; for (const pe of ['::view-transition-group(panel)', '::view-transition-new(panel)', '::view-transition-old(panel)', '::view-transition-image-pair(panel)']) { const cs = getComputedStyle(de, pe); out[pe] = { backdropFilter: cs.backdropFilter, mixBlend: cs.mixBlendMode } } vt.skipTransition(); return out })()`)
  fs.writeFileSync(path.join(__dirname, 'result7.json'), JSON.stringify(r, null, 1))
  app.quit()
})
