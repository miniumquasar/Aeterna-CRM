import { motion, type HTMLMotionProps } from 'framer-motion'
import { forwardRef, type ReactNode } from 'react'
import { EASE_PREMIUM } from '../constants'

interface GlassButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  children: ReactNode
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}

const variantClasses: Record<NonNullable<GlassButtonProps['variant']>, string> = {
  primary:
    'bg-aether/10 border-aether/30 text-aether hover:bg-aether/15 hover:border-aether/50',
  secondary:
    'bg-white/[0.04] border-white/10 text-white/80 hover:bg-white/[0.08] hover:border-white/20',
  ghost: 'bg-transparent border-transparent text-white/50 hover:text-white/80 hover:bg-white/[0.04]'
}

const sizeClasses: Record<NonNullable<GlassButtonProps['size']>, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-5 py-2.5 text-sm',
  lg: 'px-7 py-3.5 text-base'
}

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
  { children, variant = 'secondary', size = 'md', className = '', disabled, loading, type = 'button', ...rest },
  ref
) {
  return (
    <motion.button
      ref={ref}
      whileTap={disabled || loading ? undefined : { scale: 0.95 }}
      whileHover={disabled || loading ? undefined : { y: -1 }}
      transition={{ duration: 0.2, ease: EASE_PREMIUM }}
      // A plain button unless it says otherwise: inside a form, Cancel must not submit it.
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`
        inline-flex items-center justify-center gap-2 whitespace-nowrap
        rounded-xl border backdrop-blur-xl
        font-medium
        transition-colors duration-200
        disabled:opacity-40 disabled:cursor-not-allowed
        ${variantClasses[variant]}
        ${sizeClasses[size]}
        ${className}
      `}
      {...rest}
    >
      {loading && (
        <div aria-hidden className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin mr-1" />
      )}
      {children}
    </motion.button>
  )
})
