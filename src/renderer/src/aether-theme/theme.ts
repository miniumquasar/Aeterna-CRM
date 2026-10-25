/**
 * The AETERNA design tokens — the single source of truth for the
 * "Cyber-Divine" visual language. Every color, radius, and shadow
 * propagated through the glass primitives traces back to this file.
 */

export const aetherTheme = {
  color: {
    void: '#050007',
    voidDeep: '#020003',
    surface: {
      glass: 'rgba(255, 255, 255, 0.05)',
      glassStrong: 'rgba(255, 255, 255, 0.08)',
      border: 'rgba(255, 255, 255, 0.12)'
    },
    aether: {
      primary: '#00F5E8',
      glow: 'rgba(0, 245, 232, 0.4)',
      glowSoft: 'rgba(0, 245, 232, 0.15)'
    },
    divine: {
      primary: '#F5D8A0',
      glow: 'rgba(245, 216, 160, 0.35)'
    },
    semantic: {
      success: '#00F5E8',
      warning: '#F5D8A0',
      danger: '#ff4d6d',
      muted: 'rgba(255, 255, 255, 0.40)'
    }
  },

  radius: {
    sm: 8,
    md: 14,
    lg: 20,
    xl: 28,
    '2xl': 36
  },

  shadow: {
    aetherGlow: '0 0 80px -20px rgba(0, 245, 232, 0.4)',
    divineGlow: '0 0 120px -30px rgba(245, 216, 160, 0.35)',
    depth: '0 30px 60px -15px rgba(0, 0, 0, 0.5)'
  },

  typography: {
    display: '"Inter", "SF Pro Display", system-ui, sans-serif',
    mono: '"JetBrains Mono", "SF Mono", Menlo, monospace'
  }
} as const

export type AetherTheme = typeof aetherTheme
