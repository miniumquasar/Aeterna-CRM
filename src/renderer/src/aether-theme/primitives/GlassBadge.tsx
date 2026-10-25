import type { ReactNode } from 'react'

interface GlassBadgeProps {
  children: ReactNode
  tone?: 'aether' | 'divine' | 'danger' | 'muted'
  className?: string
}

const toneClasses: Record<NonNullable<GlassBadgeProps['tone']>, string> = {
  aether: 'bg-aether/10 border-aether/30 text-aether',
  divine: 'bg-divine/10 border-divine/30 text-divine',
  danger: 'bg-red-500/10 border-red-500/30 text-red-300',
  muted: 'bg-white/5 border-white/10 text-white/50'
}

export function GlassBadge({
  children,
  tone = 'aether',
  className = ''
}: GlassBadgeProps): JSX.Element {
  return (
    <span
      className={`
        inline-flex items-center gap-1.5
        px-2.5 py-1
        rounded-full border backdrop-blur-md
        text-[10px] font-medium uppercase tracking-[0.15em]
        ${toneClasses[tone]}
        ${className}
      `}
    >
      <span
        aria-hidden
        className="w-1.5 h-1.5 rounded-full bg-current opacity-80"
      />
      {children}
    </span>
  )
}
