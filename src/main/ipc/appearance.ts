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
 */
import { nativeTheme } from 'electron'
import { DEFAULT_APPEARANCE, isDensity, isEffectsLevel, isThemeMode, type AppearancePrefs } from '@shared/theme/appearance'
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

  handle('appearance.get', (_req, ctx) => remember(readAppearance(ctx.db)))

  handle('appearance.set', (req, ctx) => {
    const patch = req && typeof req === 'object' ? req : {}
    if (patch.mode !== undefined && !isThemeMode(patch.mode)) throw invalid('Choose Day, Night or Auto.', 'mode')
    if (patch.palette !== undefined && !isPaletteId(patch.palette)) throw invalid('That colour theme isn’t available.', 'palette')
    if (patch.effects !== undefined && !isEffectsLevel(patch.effects)) throw invalid('Choose Full, Balanced or Lite effects.', 'effects')
    if (patch.density !== undefined && !isDensity(patch.density)) throw invalid('Choose Comfortable or Compact.', 'density')
    for (const key of ['reduceMotion', 'reduceTransparency'] as const) {
      if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw invalid('Turn the setting on or off.', key)
    }
    const prefs = remember(saveAppearance(ctx.db, patch))
    applyWindowTheme(windowColours(prefs, osPrefersDark()))
    return prefs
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
