/**
 * Appearance: Day, Night or Auto, the colour theme and the effects level,
 * saved for the person signed in to this PC (the OS user), so it applies
 * before anyone signs in. Owned by the design domain.
 *
 * On a Mac, appearance.get also carries `mac`: the System Settings the page
 * follows that aren't saved preferences (P9.74d). Off a Mac there is no
 * `mac` key, so the answer is exactly the saved preferences, as before.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { AppearancePrefs } from '../theme/appearance'

export type { AppearancePrefs } from '../theme/appearance'

/** A Mac's own display settings, read from System Settings each time; never saved. */
export interface MacAppearance {
  /** Accessibility → Display → Differentiate without colour (nativeTheme.shouldDifferentiateWithoutColor). */
  differentiateWithoutColor: boolean
}

/** appearance.get's answer: the saved preferences, with the Mac's settings on a Mac only. */
export type AppearanceAnswer = AppearancePrefs & { mac?: MacAppearance }

export interface AppearanceContract {
  'appearance.get': ChannelSpec<void, AppearanceAnswer>
  /** Saves the fields given and returns the whole, normalised preference set. */
  'appearance.set': ChannelSpec<Partial<AppearancePrefs>, AppearancePrefs>
}

export const appearanceChannels = {
  'appearance.get': { kind: 'read', auth: 'public' },
  'appearance.set': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false }
} as const satisfies ChannelTable<AppearanceContract>
