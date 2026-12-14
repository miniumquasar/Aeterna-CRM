const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  const out = {}
  for (const [w, h] of [[1360, 860], [3840, 2160]]) {
    const win = new BrowserWindow({ width: w, height: h, useContentSize: true, show: true })
    await win.loadFile(path.join(__dirname, 'blur2.html'))
    await new Promise(r => setTimeout(r, 400))
    for (const cls of ['solid fade', 'b20 fade', 'b20 slide', 'b10 fade', 'plain fade']) {
      out[`${w}x${h} ${cls}`] = await win.webContents.executeJavaScript(`new Promise(res => { document.body.className = '${cls}'; const t = []; let last = 0; const start = performance.now(); const f = (now) => { if (last) t.push(now - last); last = now; if (now - start < 1500) requestAnimationFrame(f); else { t.sort((a,b)=>a-b); res({ n: t.length, p50: +t[Math.floor(t.length/2)].toFixed(1) }) } }; setTimeout(() => requestAnimationFrame(f), 300) })`)
    }
    const [cw, ch] = win.getContentSize(); out[`${w}x${h} actual`] = [cw, ch]
    win.destroy()
  }
  fs.writeFileSync(path.join(__dirname, 'result9.json'), JSON.stringify(out))
  app.quit()
})
