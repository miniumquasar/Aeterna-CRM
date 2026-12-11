/**
 * Applies the saved appearance to the whole app and keeps it in step: the
 * database's preferences (appearance.get) are the truth, Auto follows the
 * operating system (prefers-color-scheme and the appearance.osChanged
 * event), and a change is shown at once — cross-fading when the colours
 * change, unless motion is reduced — and then saved.
 *
 * On a Mac, appearance.get's answer also carries the Mac's Differentiate
 * without colour setting (P9.74d). It is kept beside the preferences, never
 * among them, so it never reaches the cache, the context or appearance.set,
 * and each appearance.osChanged asks for it again, so a change in System
 * Settings shows without a restart if nativeTheme's 'updated' fires for it,
 * which P9.69 line (57) checks (P9.74e). A sign-in asks again too (P9.74w):
 * while the data was closed, appearance.get was answered from the copy taken
 * at closing (07 §53), so the flag was as at closing. Off a Mac the answer is
 * the preferences alone, and neither the event nor a sign-in asks for anything.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { MotionConfig } from 'framer-motion'
import type { AppearanceAnswer } from '@shared/contracts/appearance'
import { normaliseAppearance, resolveMode, type AppearancePrefs } from '@shared/theme/appearance'
import { paletteFor } from '@shared/theme/palettes'
import { useApiEvent, useApiMutation, useApiQuery } from '../lib/api'
import { useMediaQuery } from '../lib/hooks'
import { isMac } from '../lib/platform'
import { toast } from '../stores/toast'
import { applyTheme, morph } from './apply'
import { ThemeContext, type ThemeContextValue } from './context'
import { cacheAppearance, fallbackAppearance, readCachedAppearance } from './storage'

/** appearance.get's answer split into the saved preferences (the same object when there is no mac block) and the Mac's flag. */
function splitAnswer(answer: AppearanceAnswer | undefined): { stored: AppearancePrefs | undefined; differentiateWithoutColor: boolean } {
  if (!answer || !('mac' in answer)) return { stored: answer, differentiateWithoutColor: false }
  const { mac, ...stored } = answer
  return { stored, differentiateWithoutColor: mac?.differentiateWithoutColor === true }
}

export function ThemeProvider({ children }: { children: ReactNode }): JSX.Element {
  const saved = useApiQuery('appearance.get', undefined, { staleTime: Infinity })
  const { refetch } = saved
  const { stored, differentiateWithoutColor } = useMemo(() => splitAnswer(saved.data), [saved.data])
  const [local, setLocal] = useState<AppearancePrefs | null>(null)
  const prefs = local ?? stored ?? (saved.isError ? fallbackAppearance() : readCachedAppearance())

  const mediaDark = useMediaQuery('(prefers-color-scheme: dark)')
  const [eventDark, setEventDark] = useState<boolean | null>(null)
  useApiEvent('appearance.osChanged', ({ dark }) => {
    setEventDark(dark)
    // On a Mac, ask again for the Mac's accessibility settings, which appearance.get carries, in case 'updated' fired for them (P9.69 line (57)).
    if (isMac()) void refetch()
  })

  // auth.status as the sign-in gate keeps it, read from the cache and never asked for here: undefined until known.
  const signedIn = useApiQuery('auth.status', undefined, { enabled: false }).data?.signedIn
  const wasSignedIn = useRef(signedIn)
  useEffect(() => {
    // On a Mac, a sign-in (signed out before, signed in now) asks again: the flag may be the closed data's copy (P9.74w).
    if (signedIn === true && wasSignedIn.current === false && isMac()) void refetch()
    wasSignedIn.current = signedIn
  }, [signedIn, refetch])
  const osDark = eventDark ?? mediaDark
  const systemReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const systemReducedTransparency = useMediaQuery('(prefers-reduced-transparency: reduce)')

  const mode = resolveMode(prefs.mode, osDark)
  const reducedMotion = prefs.reduceMotion || systemReducedMotion
  const reducedTransparency = prefs.reduceTransparency || systemReducedTransparency

  useLayoutEffect(() => {
    applyTheme(document.documentElement, prefs, mode, systemReducedMotion, systemReducedTransparency, differentiateWithoutColor)
    cacheAppearance(prefs)
  }, [prefs, mode, systemReducedMotion, systemReducedTransparency, differentiateWithoutColor])

  const save = useApiMutation('appearance.set', { invalidates: [] })
  const { mutate } = save

  const setPrefs = useCallback(
    (patch: Partial<AppearancePrefs>) => {
      const before = prefs
      const next = normaliseAppearance({ ...prefs, ...patch })
      const recolours = next.palette !== before.palette || resolveMode(next.mode, osDark) !== resolveMode(before.mode, osDark)
      // A new palette or mode cross-fades (the update must land inside the transition, hence flushSync).
      if (recolours) morph(() => flushSync(() => setLocal(next)), reducedMotion || next.reduceMotion)
      else setLocal(next)
      mutate(patch, {
        onSuccess: (stored) => setLocal(stored),
        onError: (err) => {
          setLocal(before)
          toast.error('The appearance couldn’t be saved', { description: err.message })
        }
      })
    },
    [prefs, mutate, osDark, reducedMotion]
  )

  // Once the database's copy arrives, it wins over the cached one.
  useEffect(() => {
    if (stored && local === null) cacheAppearance(stored)
  }, [stored, local])

  const value = useMemo<ThemeContextValue>(() => {
    const palette = paletteFor(prefs.palette)
    return { prefs, mode, palette, tokens: palette[mode], reducedMotion, reducedTransparency, osDark, setPrefs }
  }, [prefs, mode, reducedMotion, reducedTransparency, osDark, setPrefs])

  return (
    <ThemeContext.Provider value={value}>
      <MotionConfig reducedMotion={reducedMotion ? 'always' : 'never'}>{children}</MotionConfig>
    </ThemeContext.Provider>
  )
}
