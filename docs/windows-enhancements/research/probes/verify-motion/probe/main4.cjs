const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const out = {}
  for (const [w, h] of [[1360, 860], [1920, 1080]]) {
    const win = new BrowserWindow({ width: w, height: h, useContentSize: true, show: true })
    try { await win.loadFile(path.join(__dirname, 'blur.html')) } catch (e) { out[`${w} load`] = String(e); }
    await new Promise(r => setTimeout(r, 500))
    for (const mode of ['solid', 'plain', 'blur']) {
      try {
        out[`${w}x${h} ${mode}`] = await win.webContents.executeJavaScript(`new Promise(res => { document.body.className = '${mode}'; const t = []; let last = 0; const start = performance.now(); const f = (now) => { if (last) t.push(now - last); last = now; if (now - start < 1500) requestAnimationFrame(f); else { t.sort((a,b)=>a-b); res({ n: t.length, p50: +t[Math.floor(t.length/2)].toFixed(1), p95: +t[Math.floor(t.length*0.95)].toFixed(1) }) } }; setTimeout(() => requestAnimationFrame(f), 300) })`)
      } catch (e) { out[`${w}x${h} ${mode}`] = String(e) }
    }
    win.destroy()
  }
  fs.writeFileSync(path.join(__dirname, 'result4.json'), JSON.stringify(out, null, 1))
  app.quit()
})
