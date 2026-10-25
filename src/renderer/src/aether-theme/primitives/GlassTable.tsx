import { motion } from 'framer-motion'
import type { ReactNode } from 'react'
import { GlassButton } from './GlassButton'

interface GlassTableProps {
  children?: ReactNode
  isEmpty?: boolean
  emptyMessage?: string
  onEmptyAction?: () => void
  emptyActionLabel?: string
  className?: string
}

/**
 * GlassTable with intelligent empty state.
 *
 * When isEmpty is true, renders a "scanning" animation with a sweeping
 * cyan light beam — converting the void into a feature (the system is
 * *actively probing* the Data Lake) rather than a failure (no data).
 */
export function GlassTable({
  children,
  isEmpty,
  emptyMessage = 'Scanning Aether Data Lake...',
  onEmptyAction,
  emptyActionLabel = 'Initialize Probe',
  className = ''
}: GlassTableProps): JSX.Element {
  if (isEmpty) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className={`relative w-full py-20 flex flex-col items-center justify-center overflow-hidden rounded-3xl border border-white/10 bg-white/[0.02] ${className}`}
      >
        {/* Sweeping scan beam with cubic-bezier for a "weighted" feel */}
        <motion.div
          aria-hidden
          animate={{ x: ['-100%', '200%'] }}
          transition={{
            duration: 4,
            repeat: Infinity,
            ease: [0.45, 0, 0.55, 1], // Custom weighted ease
            repeatDelay: 0.5
          }}
          className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-aether/15 to-transparent pointer-events-none"
        />

        <div className="relative z-10 flex flex-col items-center">
          <div className="w-16 h-16 rounded-full border border-aether/20 flex items-center justify-center mb-6">
            <div className="w-8 h-8 rounded-full bg-aether/10 animate-pulse" />
          </div>
          <p className="text-white/60 font-light tracking-widest uppercase text-xs mb-6 text-center px-6">
            {emptyMessage}
          </p>
          {onEmptyAction && (
            <GlassButton variant="primary" size="sm" onClick={onEmptyAction}>
              {emptyActionLabel}
            </GlassButton>
          )}
        </div>
      </motion.div>
    )
  }

  return (
    <div
      className={`w-full overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] backdrop-blur-2xl ${className}`}
    >
      <table className="w-full text-left">{children}</table>
    </div>
  )
}
