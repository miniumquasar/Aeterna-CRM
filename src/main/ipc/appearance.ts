/**
 * Appearance handlers. Owned by the design domain. Saving also recolours the
 * window behind the page and its window controls; a job tells the renderer
 * when Windows switches between light and dark, for Auto.
 *
 * The handlers and the job remember the appearance they last read or saved,
 * so the job can follow Windows from that copy while the database can't be
 * read: it keeps running after the last sign-out, for the sign-in screen
 * (07 §53.6). It never touches a closed database, which would open it
 * (§53.11), and a read that fails leaves it on the copy, with nothing logged.
 *
 * On a Mac, appearance.get also answers the Mac's Differentiate without
 * colour setting (P9.74d); it is read afresh each time and never remembered
 * or saved. No new event: the job's 'appearance.osChanged' already fires on
 * nativeTheme's 'updated', and the page asks again then (P9.74e).
 *
 * The text size (P9.74g, M-158) is a Mac's alone: there, appearance.set
 * saves it and zooms the sender's page to it, and appearance.get zooms the
 * sender's page to the saved one (the page asks at start), so it survives a
 * restart. appearance.get zooms a page once per load (P9.74x): the page asks
 * again at every change of the Mac's appearance, and a zoom from the View
 * menu must survive that. Off a Mac it is neither checked, saved, answered
 * nor applied, so Windows' stored JSON and answers are as before.
 */
import { nativeTheme, webContents, type WebContents } from 'electron'
import type { MacAppearance } from '@shared/contracts/appearance'
import { DEFAULT_APPEARANCE, isDensity, isEffectsLevel, isTextSize, isThemeMode, TEXT_SIZE_ZOOM, type AppearancePrefs } from '@shared/theme/appearance'
import { isPaletteId } from '@shared/theme/palettes'
import { applyWindowTheme } from '../app/window'
import type { Db } from '../db/connection'
import { registerJob } from '../jobs'
import { readAppearance, saveAppearance, windowColours } from '../preferences/appearance'
import { invalid } from './errors'
import { handle } from './registry'

/** Whether Windows (or the OS) is in dark mode; false where Electron isn't running (tests). */
export function osPrefersDark(): boolean {
  return nativeTheme?.shouldUseDarkColors ?? false
}

/** The Mac's own display settings; undefined off a Mac, so Windows' answer is the saved preferences alone. */
export function macAppearance(): MacAppearance | undefined {
  if (process.platform !== 'darwin') return undefined
  return { differentiateWithoutColor: nativeTheme?.shouldDifferentiateWithoutColor === true }
}

/** The preferences without the Mac's text size: what the page off a Mac is answered, and what it may save. */
function withoutTextSize<T extends Partial<AppearancePrefs>>(prefs: T): T {
  if (!('textSize' in prefs)) return prefs
  const copy = { ...prefs }
  delete copy.textSize
  return copy
}

/**
 * On a Mac, zooms the page that asked to the text size given, and returns that page; off a Mac, with none, or with
 * that page gone, nothing.
 */
export function applyTextSize(senderId: number, textSize: AppearancePrefs['textSize']): WebContents | undefined {
  if (process.platform !== 'darwin' || textSize === undefined) return undefined
  const page = webContents?.fromId(senderId)
  if (!page || page.isDestroyed()) return undefined
  page.setZoomFactor(TEXT_SIZE_ZOOM[textSize])
  return page
}

export function registerAppearanceHandlers(): void {
  // The appearance last read or saved; the defaults until the first read.
  let remembered: AppearancePrefs = { ...DEFAULT_APPEARANCE }
  const remember = (prefs: AppearancePrefs): AppearancePrefs => {
    remembered = { ...prefs }
    return prefs
  }
  /** The saved appearance while the database can be read, else the remembered copy. */
  const current = (db: Db): AppearancePrefs => {
    // A closed handle answers `open` without opening; reading would be a touch that opens it.
    if (!db.open) return remembered
    try {
      return remember(readAppearance(db))
    } catch {
      return remembered
    }
  }

  // The pages zoomed to a text size since they loaded (P9.74x), so appearance.get zooms each once, at its start; a
  // page is forgotten when it navigates (a reload asks again) or is destroyed.
  const zoomed = new Set<number>()
  const zoom = (senderId: number, textSize: AppearancePrefs['textSize']): void => {
    const page = applyTextSize(senderId, textSize)
    if (!page || zoomed.has(senderId)) return
    zoomed.add(senderId)
    const forget = (): void => {
      zoomed.delete(senderId)
      page.off('did-navigate', forget)
      page.off('destroyed', forget)
    }
    page.on('did-navigate', forget)
    page.on('destroyed', forget)
  }

  handle('appearance.get', (_req, ctx) => {
    const prefs = remember(readAppearance(ctx.db))
    const mac = macAppearance()
    if (!mac) return withoutTextSize(prefs)
    if (!zoomed.has(ctx.senderId)) zoom(ctx.senderId, prefs.textSize)
    return { ...prefs, mac }
  })

  handle('appearance.set', (req, ctx) => {
    const onMac = process.platform === 'darwin'
    const sent = req && typeof req === 'object' ? req : {}
    const patch = onMac ? sent : withoutTextSize(sent)
    if (patch.mode !== undefined && !isThemeMode(patch.mode)) throw invalid('Choose Day, Night or Auto.', 'mode')
    if (patch.palette !== undefined && !isPaletteId(patch.palette)) throw invalid('That colour theme isn’t available.', 'palette')
    if (patch.effects !== undefined && !isEffectsLevel(patch.effects)) throw invalid('Choose Full, Balanced or Lite effects.', 'effects')
    if (patch.density !== undefined && !isDensity(patch.density)) throw invalid('Choose Comfortable or Compact.', 'density')
    for (const key of ['reduceMotion', 'reduceTransparency'] as const) {
      if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw invalid('Turn the setting on or off.', key)
    }
    if (patch.textSize !== undefined && !isTextSize(patch.textSize)) throw invalid('Choose Smaller, Default, Larger or Largest.', 'textSize')
    const prefs = remember(saveAppearance(ctx.db, patch))
    applyWindowTheme(windowColours(prefs, osPrefersDark()))
    // Zoomed only when the text size is what changed, so saving a colour leaves the page's zoom alone.
    if (patch.textSize !== undefined) zoom(ctx.senderId, prefs.textSize)
    return onMac ? prefs : withoutTextSize(prefs)
  })

  registerJob({
    name: 'appearance.osTheme',
    start({ db, emit }) {
      const onUpdated = (): void => {
        const dark = osPrefersDark()
        emit('appearance.osChanged', { dark })
        applyWindowTheme(windowColours(current(db), dark))
      }
      nativeTheme.on('updated', onUpdated)
      return () => nativeTheme.off('updated', onUpdated)
    }
  })
}
