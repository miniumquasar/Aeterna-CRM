import { motion, type HTMLMotionProps } from 'framer-motion'
import { forwardRef, type ReactNode } from 'react'
import { EASE_PREMIUM } from '../constants'

interface GlassCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  children?: ReactNode
  glow?: 'aether' | 'divine' | 'none'
  interactive?: boolean
}

/**
 * The foundational glass surface. Every card, panel, and popover in
 * AETERNA inherits from this. The glow is the *soul* — it's hardcoded
 * into the shadow so the developer can't accidentally strip it off.
 */
export const GlassCard = forwardRef<HTMLDivElement, GlassCardProps>(function GlassCard(
  { children, className = '', glow = 'aether', interactive = false, style, ...rest },
  ref
) {
  const glowShadow =
    glow === 'aether'
      ? '0 0 80px -20px rgba(0, 245, 232, 0.4)'
      : glow === 'divine'
        ? '0 0 120px -30px rgba(245, 216, 160, 0.35)'
        : 'none'

  return (
    <motion.div
      ref={ref}
      whileHover={interactive ? { y: -2, scale: 1.005 } : undefined}
      transition={{ duration: 0.3, ease: EASE_PREMIUM }}
      style={{
        boxShadow: glowShadow,
        ...style
      }}
      className={`relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] backdrop-blur-2xl ${className}`}
      {...rest}
    >
      {/* Inner highlight — adds the "optical" sense of a real glass surface */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent" />
      {children}
    </motion.div>
  )
})
