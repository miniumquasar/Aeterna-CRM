// Aether Theme — public barrel
export { aetherTheme } from './theme'
export type { AetherTheme } from './theme'
export { EASE_PREMIUM, BLUR_LEVELS, TRANSITION_DURATION, TRANSITION_LOCK_MS } from './constants'
export {
  detectHardwareProfile,
  renderBudgetFor
} from './hardware-profile'
export type { HardwareTier, HardwareProfile } from './hardware-profile'

// Effects
export { GodRays } from './effects/GodRays'

// Primitives
export { GlassCard } from './primitives/GlassCard'
export { GlassButton } from './primitives/GlassButton'
export { GlassBadge } from './primitives/GlassBadge'
export { GlassTable } from './primitives/GlassTable'
export { GlassModal } from './primitives/GlassModal'

// Layout
export { AetherTitleBar } from './layout/AetherTitleBar'
export { AetherSidebar } from './layout/AetherSidebar'
export type { NavRoute } from './layout/AetherSidebar'

