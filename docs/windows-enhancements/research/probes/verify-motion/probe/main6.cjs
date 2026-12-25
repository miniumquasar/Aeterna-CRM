const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1360, height: 860, show: true })
  await win.loadFile(path.join(__dirname, 'page6.html'))
  const js = (c) => win.webContents.executeJavaScript(c)
  const r = {}
  for (const n of [2000, 5000]) for (const kind of ['table', 'tablecv', 'gridcv']) {
    r[n + ' ' + kind] = await js(`(() => { const host = document.getElementById('host'); host.innerHTML = ''; host.className = ''; const cells = (i) => Array.from({length: 8}, (_, j) => 'Cell ' + i + '-' + j);
      let html = '';
      if ('${kind}'.startsWith('table')) { html = '<table><tbody>' + Array.from({length: ${n}}, (_, i) => '<tr' + ('${kind}' === 'tablecv' ? ' class=cv' : '') + '>' + cells(i).map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>' }
      else { host.className = 'grid'; html = Array.from({length: ${n}}, (_, i) => '<div class="row cv">' + cells(i).map(c => '<span>' + c + '</span>').join('') + '</div>').join('') }
      host.innerHTML = html; const t0 = performance.now(); host.offsetHeight; return Math.round(performance.now() - t0) })()`)
  }
  fs.writeFileSync(path.join(__dirname, 'result6.json'), JSON.stringify(r, null, 1))
  app.quit()
})
