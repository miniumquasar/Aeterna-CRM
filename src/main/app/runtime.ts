/**
 * Facts about this running copy, set once at start-up, so services and
 * handlers can read them without importing Electron (which keeps them
 * testable under plain Node).
 */
export interface RuntimeInfo {
  version: string
  packaged: boolean
  platform: string
  arch: string
  electron: string
  chrome: string
  node: string
  dataFolder: string
}

let info: RuntimeInfo = {
  version: '0.0.0-test',
  packaged: false,
  platform: process.platform,
  arch: process.arch,
  electron: process.versions.electron ?? '',
  chrome: process.versions.chrome ?? '',
  node: process.versions.node,
  dataFolder: ''
}

export function setRuntimeInfo(next: Partial<RuntimeInfo>): void {
  info = { ...info, ...next }
}

export function runtimeInfo(): RuntimeInfo {
  return info
}

/**
 * True for an installed copy, false for a run from source (`npm run dev`,
 * the smoke run). Pass Electron's `app`; it is not imported here.
 *
 * `app.isPackaged` alone is not enough: Electron sets it from the program
 * file's name (anything but electron(.exe)), so an installed copy whose
 * program file is renamed electron.exe, which a per-user install allows
 * without an administrator, would count as a run from source: it would
 * trust the development signing key and keep its licence copies inside an
 * AETERNA_DATA_DIR folder. The onlyLoadAppFromAsar fuse makes an installed
 * copy load from resources/app.asar, which a rename doesn't change, so an
 * app path whose last part is app.asar counts as installed too. A run from
 * source loads the project folder. (04_TRD.md §9.13; pass 203, F1.)
 */
export function installedCopy(app: { isPackaged: boolean; getAppPath(): string }): boolean {
  if (app.isPackaged) return true
  const parts = app.getAppPath().split(/[\\/]/).filter((part) => part !== '')
  return (parts[parts.length - 1] ?? '').toLowerCase() === 'app.asar'
}
