/**
 * A copy of the appearance preferences in this browser profile, so the
 * first paint uses the saved theme with no flash. The database copy
 * (appearance.get) is the truth; this is only a cache, and works without it.
 */
import { DEFAULT_APPEARANCE, normaliseAppearance, type AppearancePrefs } from '@shared/theme/appearance'

const KEY = 'aeterna.appearance'

export function readCachedAppearance(): AppearancePrefs {
  return readStoredAppearance() ?? { ...DEFAULT_APPEARANCE }
}

/** The cached preferences, or null when this profile has none yet. */
export function readStoredAppearance(): AppearancePrefs | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? normaliseAppearance(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/**
 * What to show when the database can't answer (the unlock page runs before
 * it is open, and a refused appearance.get is not a preference): the cached
 * copy if there is one, otherwise the defaults following the operating
 * system's colour scheme rather than forcing Day on a Night-themed PC.
 */
export function fallbackAppearance(): AppearancePrefs {
  return readStoredAppearance() ?? { ...DEFAULT_APPEARANCE, mode: 'auto' }
}

export function cacheAppearance(prefs: AppearancePrefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Storage can be unavailable; the database still has the preference.
  }
}
