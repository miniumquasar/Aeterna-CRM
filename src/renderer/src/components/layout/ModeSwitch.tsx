import { Contrast, Moon, Sun } from 'lucide-react'
import type { ThemeMode } from '@shared/theme/appearance'
import { isMac } from '../../lib/platform'
import { useTheme } from '../../theme'
import { Segmented, type SegmentedOption } from '../ui'

/** The choices on Windows and Linux: the ones the app has always shown. */
const OPTIONS_WIN: readonly SegmentedOption<ThemeMode>[] = [
  { value: 'day', label: 'Day', icon: Sun, hint: 'Day: bright and crisp' },
  { value: 'night', label: 'Night', icon: Moon, hint: 'Night: easy on the eyes' },
  { value: 'auto', label: 'Auto (follows Windows)', icon: Contrast, hint: 'Auto: follows Windows' }
]

/** A Mac's choices: the same Day and Night, and an Auto that names macOS (P9.66a). */
const OPTIONS_MAC: readonly SegmentedOption<ThemeMode>[] = [
  OPTIONS_WIN[0],
  OPTIONS_WIN[1],
  { value: 'auto', label: 'Auto (follows macOS)', icon: Contrast, hint: 'Auto: follows macOS' }
]

/**
 * Day, Night or Auto — the sun, moon and half circle in the sidebar's footer,
 * as in the brief. `compact` (default) shows the icons only, across the width.
 *
 * Both lists of choices are constants; which one is shown is decided at each
 * draw, because main.tsx sets the platform after this module has loaded
 * (lib/platform.ts).
 */
export function ModeSwitch({ compact = true }: { compact?: boolean }): JSX.Element {
  const { prefs, setPrefs } = useTheme()
  const options = isMac() ? OPTIONS_MAC : OPTIONS_WIN
  return (
    <Segmented
      label="Theme mode"
      value={prefs.mode}
      onChange={(mode) => setPrefs({ mode })}
      options={options}
      iconOnly={compact}
      fullWidth={compact}
      tooltipSide="top"
      size="md"
    />
  )
}
