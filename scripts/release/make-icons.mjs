#!/usr/bin/env node
/**
 * Makes every icon and installer picture from the one piece of artwork,
 * build/icon.svg, by drawing it with Electron's own renderer (Chromium) at
 * each size — nothing to install, and the same engine that draws the app:
 *
 *   npm run icons            (node scripts/release/make-icons.mjs)
 *
 * Its output is checked in, so a normal build never runs it:
 *
 *   build/icon.png              1024 px, the tile (Linux; electron-builder's fallback)
 *   build/icon.ico              Windows: 16, 20, 24, 32, 40, 48, 64, 128 and 256 px, each drawn at its own size
 *   build/icon.icns             macOS: the tile on Apple's grid (824 px in 1024, with a soft shadow), 16 to 1024 px
 *   build/installerSidebar.bmp  the installer's welcome and finish pages (164 × 314, 24-bit)
 *   build/uninstallerSidebar.bmp
 *   build/installerHeader.bmp   the installer's other pages (150 × 57, 24-bit)
 *
 * Run from Node it starts Electron (under xvfb-run when there is no display)
 * on this same file, which then does the drawing off screen and exits.
 *
 * With --backup-icon it draws one file and writes nothing else (P9.72c, the
 * Mac enhancements catalogue's M-104): backup.icns, the icon Finder shows for
 * a .aeterna backup, the tile on a white document with a folded corner, into
 * the folder named after it (build/ when none):
 *
 *   node scripts/release/make-icons.mjs --backup-icon [folder]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const BUILD = join(root, 'build')
const FONTS = join(root, 'src', 'renderer', 'src', 'assets', 'fonts')

export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
/**
 * Apple's icon types, each with the pixel size it holds (the double-resolution slots repeat a size).
 * @type {Array<[string, number]>}
 */
export const ICNS_TYPES = [
  ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
  ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]
]
export const SIDEBAR = { width: 164, height: 314 }
/** The switch that draws backup.icns alone (P9.72c). */
export const BACKUP_ICON_SWITCH = '--backup-icon'
/** The one file the --backup-icon mode writes. */
export const BACKUP_ICON_FILE = 'backup.icns'
export const HEADER = { width: 150, height: 57 }

// ── File formats (plain functions, tested in tests/main/release) ─────────────

/**
 * What a run makes, from its arguments: everything, as before, or with --backup-icon only
 * backup.icns, into the folder that follows the switch (build/ when none, or when another switch follows).
 * @param {string[]} args the arguments after the script's own path
 * @param {string} [buildDir]
 * @returns {{ mode: 'all', folder: string } | { mode: 'backup-icon', folder: string }}
 */
export function runMode(args, buildDir = BUILD) {
  const at = args.indexOf(BACKUP_ICON_SWITCH)
  if (at === -1) return { mode: 'all', folder: buildDir }
  const next = args[at + 1]
  return { mode: 'backup-icon', folder: next && !next.startsWith('--') ? resolve(next) : buildDir }
}

/** An .ico holding a PNG for each size (Windows Vista and later read PNG entries at any size). @param {Map<number, Buffer>} pngBySize */
export function icoFile(pngBySize) {
  const entries = [...pngBySize.entries()].sort((a, b) => a[0] - b[0])
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = 6 + 16 * entries.length
  const directory = []
  const blobs = []
  for (const [size, png] of entries) {
    const d = Buffer.alloc(16)
    d.writeUInt8(size >= 256 ? 0 : size, 0)
    d.writeUInt8(size >= 256 ? 0 : size, 1)
    d.writeUInt8(0, 2)
    d.writeUInt8(0, 3)
    d.writeUInt16LE(1, 4)
    d.writeUInt16LE(32, 6)
    d.writeUInt32LE(png.length, 8)
    d.writeUInt32LE(offset, 12)
    directory.push(d)
    blobs.push(png)
    offset += png.length
  }
  return Buffer.concat([header, ...directory, ...blobs])
}

/** An .icns of PNGs: one entry per Apple type, each holding the PNG of its size. @param {Map<number, Buffer>} pngBySize */
export function icnsFile(pngBySize) {
  const parts = []
  for (const [type, size] of ICNS_TYPES) {
    const png = pngBySize.get(size)
    if (!png) throw new Error(`No ${size} px picture for ${type}`)
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(8 + png.length, 4)
    parts.push(head, png)
  }
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(8 + body.length, 4)
  return Buffer.concat([head, body])
}

/**
 * A 24-bit, bottom-up Windows bitmap from BGRA pixels (the alpha is dropped: installer pictures are opaque).
 * @param {Buffer} bgra
 * @param {number} width
 * @param {number} height
 */
export function bmpFile(bgra, width, height) {
  if (bgra.length !== width * height * 4) throw new Error(`Expected ${width * height * 4} bytes of BGRA, got ${bgra.length}`)
  const rowBytes = Math.ceil((width * 3) / 4) * 4
  const pixelBytes = rowBytes * height
  const out = Buffer.alloc(54 + pixelBytes)
  out.write('BM', 0, 'ascii')
  out.writeUInt32LE(54 + pixelBytes, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(0, 30)
  out.writeUInt32LE(pixelBytes, 34)
  out.writeInt32LE(2835, 38)
  out.writeInt32LE(2835, 42)
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width * 4
    const dst = 54 + y * rowBytes
    for (let x = 0; x < width; x += 1) {
      out[dst + x * 3] = bgra[src + x * 4]
      out[dst + x * 3 + 1] = bgra[src + x * 4 + 1]
      out[dst + x * 3 + 2] = bgra[src + x * 4 + 2]
    }
  }
  return out
}

// ── The pages Chromium draws ─────────────────────────────────────────────────

/** A page holding `body`, styled by `css`, with the app's typeface. @param {string} body @param {string} css */
const page = (body, css) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Inter; src: url('${pathToFileURL(join(FONTS, 'InterVariable-latin.woff2')).href}') format('woff2'); font-weight: 100 900; }
html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
${css}
</style></head><body>${body}</body></html>`

const svgUrl = pathToFileURL(join(BUILD, 'icon.svg')).href

/** The tile filling the square (Windows and Linux icons keep little margin). @param {number} size */
const tilePage = (size) => page(`<img src="${svgUrl}" width="${size}" height="${size}" alt="">`, `img { display: block; width: ${size}px; height: ${size}px; }`)

/** Apple's grid: the tile 824/1024 of the canvas, centred, over a soft shadow. @param {number} size */
function macPage(size) {
  const inner = Math.round((size * 824) / 1024)
  const offset = Math.round((size - inner) / 2)
  const shadow = `drop-shadow(0 ${Math.max(1, Math.round(size * 0.012))}px ${Math.max(1, Math.round(size * 0.014))}px rgba(0, 0, 0, 0.42))`
  return page(
    `<img src="${svgUrl}" width="${inner}" height="${inner}" alt="">`,
    `body { width: ${size}px; height: ${size}px; } img { position: absolute; left: ${offset}px; top: ${offset}px; width: ${inner}px; height: ${inner}px; filter: ${shadow}; }`
  )
}

/**
 * A backup document on Apple's grid: a white page with its top-right corner folded, and the tile
 * on it, for the .aeterna file type (P9.72c). @param {number} size
 */
function backupPage(size) {
  const width = Math.round((size * 640) / 1024)
  const height = Math.round((size * 820) / 1024)
  const left = Math.round((size - width) / 2)
  const top = Math.round((size - height) / 2)
  const fold = Math.round(width * 0.26)
  const tile = Math.round(width * 0.62)
  const shadow = `drop-shadow(0 ${Math.max(1, Math.round(size * 0.01))}px ${Math.max(1, Math.round(size * 0.012))}px rgba(0, 0, 0, 0.36))`
  return page(
    `<div class="doc"><div class="fold"></div><img src="${svgUrl}" width="${tile}" height="${tile}" alt=""></div>`,
    `body { width: ${size}px; height: ${size}px; position: relative; }
     .doc { position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; filter: ${shadow}; }
     .doc::before { content: ''; position: absolute; inset: 0; background: #fdfbfc; clip-path: polygon(0 0, ${width - fold}px 0, 100% ${fold}px, 100% 100%, 0 100%); }
     .fold { position: absolute; right: 0; top: 0; width: ${fold}px; height: ${fold}px; background: #e4dbe1; clip-path: polygon(0 0, 100% 100%, 0 100%); }
     img { position: absolute; left: ${Math.round((width - tile) / 2)}px; top: ${Math.round(height * 0.42 - tile / 2 + fold / 2)}px; width: ${tile}px; height: ${tile}px; }`
  )
}

/** 164 × 314: the tile, the name and a rose rule, on the app's ink, for the installer's first and last pages. */
const sidebarPage = () =>
  page(
    `<div class="glow"></div><img src="${svgUrl}" width="96" height="96" alt=""><h1>AETERNA CRM</h1><hr><p>Practice management<br>for UK accounting firms</p>`,
    `body { width: ${SIDEBAR.width}px; height: ${SIDEBAR.height}px; background: #130910; font-family: Inter, sans-serif; position: relative; }
     .glow { position: absolute; left: -60px; top: -90px; width: 284px; height: 260px; border-radius: 50%; background: radial-gradient(closest-side, rgba(211, 57, 93, 0.32), rgba(211, 57, 93, 0)); }
     img { position: absolute; left: 34px; top: 58px; }
     h1 { position: absolute; left: 0; right: 0; top: 166px; margin: 0; text-align: center; font-size: 15px; font-weight: 600; letter-spacing: 0.02em; color: #fbeef4; }
     hr { position: absolute; left: 64px; right: 64px; top: 199px; margin: 0; border: 0; height: 1px; background: #d3395d; }
     p { position: absolute; left: 0; right: 0; top: 207px; margin: 0; text-align: center; font-size: 11px; line-height: 15px; color: #c2acbf; }`
  )

/** 150 × 57: the tile beside the name, on a light band, for the top-right of the installer's inner pages. */
const headerPage = () =>
  page(
    `<span>AETERNA CRM</span><img src="${svgUrl}" width="40" height="40" alt="">`,
    `body { width: ${HEADER.width}px; height: ${HEADER.height}px; background: #ffffff; font-family: Inter, sans-serif; position: relative; }
     img { position: absolute; right: 8px; top: 8px; }
     span { position: absolute; right: 56px; top: 20px; font-size: 12px; font-weight: 600; color: #140c14; white-space: nowrap; }`
  )

// ── Under Electron: draw everything and write it ─────────────────────────────

/** @param {{ mode: 'all' | 'backup-icon', folder: string }} run */
async function drawAll(run) {
  const { app, BrowserWindow } = await import('electron')
  app.disableHardwareAcceleration()
  const scratch = mkdtempSync(join(tmpdir(), 'aeterna-icons-'))
  app.setPath('userData', join(scratch, 'profile'))
  await app.whenReady()

  let n = 0
  // One window, resized for each picture: a fresh window per picture fails on some systems.
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  })
  win.webContents.on('did-fail-load', (_e, code, text, url) => console.error(`did-fail-load ${code} ${text} ${url}`))
  win.webContents.on('render-process-gone', (_e, details) => console.error(`renderer gone: ${details.reason}`))
  /** Draws one page off screen at exactly width × height and returns the NativeImage. @param {string} html @param {number} width @param {number} height */
  async function draw(html, width, height) {
    const file = join(scratch, `page-${(n += 1)}.html`)
    writeFileSync(file, html)
    win.setContentSize(width, height)
    win.webContents.setZoomFactor(1)
    await win.loadURL(pathToFileURL(file).href)
    // Fonts and the picture load after the page; wait for both, then for a painted frame.
    await win.webContents.executeJavaScript(
      'Promise.all([document.fonts.ready, ...Array.from(document.images).map((i) => i.decode().catch(() => undefined))]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))'
    )
    const image = await win.webContents.capturePage({ x: 0, y: 0, width, height })
    const size = image.getSize()
    if (size.width !== width || size.height !== height) throw new Error(`Drew ${size.width} × ${size.height}, wanted ${width} × ${height}`)
    return image
  }

  if (run.mode === 'backup-icon') {
    // backup.icns alone, into the folder given: nothing else is drawn or written.
    const doc = new Map()
    for (const size of new Set(ICNS_TYPES.map(([, s]) => s))) doc.set(size, (await draw(backupPage(size), size, size)).toPNG())
    mkdirSync(run.folder, { recursive: true })
    writeFileSync(join(run.folder, BACKUP_ICON_FILE), icnsFile(doc))
    win.destroy()
    rmSync(scratch, { recursive: true, force: true })
    console.log(`made: ${join(run.folder, BACKUP_ICON_FILE)}`)
    app.exit(0)
    return
  }

  const tiles = new Map()
  for (const size of [...ICO_SIZES, 512, 1024]) tiles.set(size, (await draw(tilePage(size), size, size)).toPNG())
  const mac = new Map()
  for (const size of new Set(ICNS_TYPES.map(([, s]) => s))) mac.set(size, (await draw(macPage(size), size, size)).toPNG())
  const sidebar = await draw(sidebarPage(), SIDEBAR.width, SIDEBAR.height)
  const header = await draw(headerPage(), HEADER.width, HEADER.height)

  mkdirSync(BUILD, { recursive: true })
  writeFileSync(join(BUILD, 'icon.png'), tiles.get(1024))
  writeFileSync(join(BUILD, 'icon.ico'), icoFile(new Map(ICO_SIZES.map((s) => [s, tiles.get(s)]))))
  writeFileSync(join(BUILD, 'icon.icns'), icnsFile(mac))
  const sidebarBmp = bmpFile(sidebar.toBitmap(), SIDEBAR.width, SIDEBAR.height)
  writeFileSync(join(BUILD, 'installerSidebar.bmp'), sidebarBmp)
  writeFileSync(join(BUILD, 'uninstallerSidebar.bmp'), sidebarBmp)
  writeFileSync(join(BUILD, 'installerHeader.bmp'), bmpFile(header.toBitmap(), HEADER.width, HEADER.height))
  if (process.env.AETERNA_ICON_PREVIEW) {
    // Every size as a PNG, to look at.
    mkdirSync(process.env.AETERNA_ICON_PREVIEW, { recursive: true })
    for (const [s, png] of tiles) writeFileSync(join(process.env.AETERNA_ICON_PREVIEW, `tile-${s}.png`), png)
    for (const [s, png] of mac) writeFileSync(join(process.env.AETERNA_ICON_PREVIEW, `mac-${s}.png`), png)
    writeFileSync(join(process.env.AETERNA_ICON_PREVIEW, 'sidebar.png'), sidebar.toPNG())
    writeFileSync(join(process.env.AETERNA_ICON_PREVIEW, 'header.png'), header.toPNG())
  }
  win.destroy()
  rmSync(scratch, { recursive: true, force: true })
  console.log('made: build/icon.png, icon.ico, icon.icns, installerSidebar.bmp, uninstallerSidebar.bmp, installerHeader.bmp')
  app.exit(0)
}

// ── Under Node: start Electron on this file ──────────────────────────────────

function launch() {
  const require = createRequire(import.meta.url)
  // The electron package's main export is its binary's path when required from Node; its types
  // describe the API inside Electron, so the path is typed as what it is.
  const electron = /** @type {string} */ (/** @type {unknown} */ (require('electron')))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  // The mode travels to Electron as the same switch and folder, after the file it runs.
  const run = runMode(process.argv.slice(2))
  const mode = run.mode === 'backup-icon' ? [BACKUP_ICON_SWITCH, run.folder] : []
  const args = ['--no-sandbox', '--force-device-scale-factor=1', '--disable-gpu', '--disable-dev-shm-usage', fileURLToPath(import.meta.url), ...mode]
  const headless = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY
  /** @type {[string, string[]]} */
  const [command, commandArgs] = headless ? ['xvfb-run', ['--auto-servernum', '--server-args=-screen 0 1280x1024x24', electron, ...args]] : [electron, args]
  const child = spawn(command, commandArgs, { stdio: 'inherit', env, cwd: root })
  child.on('error', (err) => {
    console.error(headless ? `Couldn’t start xvfb-run (${err.message}). Install xvfb, or run with a display.` : err.message)
    process.exit(1)
  })
  child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
}

if (process.versions.electron && process.type === 'browser') {
  drawAll(runMode(process.argv)).catch((err) => {
    console.error(`✖ ${err.stack ?? err.message}`)
    process.exit(1)
  })
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  launch()
}
