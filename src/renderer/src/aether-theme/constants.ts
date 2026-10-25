/**
 * Motion and blur constants.
 *
 * EASE_PREMIUM is a quintic curve — heavy, weighted, expensive-feeling.
 * It's used for every screen transition so the UI feels like a single
 * physical object in motion, not a linear software animation.
 */

export const EASE_PREMIUM: [number, number, number, number] = [0.22, 1, 0.36, 1]

export const BLUR_LEVELS = {
  none: 'blur(0px)',
  low: 'blur(4px)',
  medium: 'blur(12px)',
  high: 'blur(30px)',
  extreme: 'blur(60px)'
} as const

export const TRANSITION_DURATION = {
  instant: 0.15,
  fast: 0.3,
  normal: 0.5,
  slow: 0.7,
  epic: 1.2
} as const

/**
 * Transition lock window — how long App.tsx should ignore further
 * navigation clicks after a transition begins. Must be >= the longest
 * animate/exit duration to prevent the "double-click glitch."
 */
export const TRANSITION_LOCK_MS = 700
