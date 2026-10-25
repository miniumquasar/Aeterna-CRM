import type { HardwareTier } from '../hardware-profile'

interface GodRaysProps {
  intensity?: number
  color?: string
  tier?: HardwareTier
}

/** 0–1 as a two-digit hex alpha suffix for a #rrggbb colour. */
const alphaHex = (a: number): string =>
  Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, '0')

/**
 * The background atmosphere: two soft gradients, no WebGL. Nothing on the
 * LITE tier; a slow drift on the others, held still under reduced motion.
 */
export function GodRays({ intensity = 0.5, color = '#00F5E8', tier = 'STANDARD' }: GodRaysProps): JSX.Element | null {
  if (tier === 'LITE' || intensity <= 0.05) return null
  const strength = tier === 'SOVEREIGN' ? intensity : intensity * 0.75
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      <div
        className="absolute -top-1/3 left-1/4 h-[80vh] w-[60vw] rounded-full blur-3xl motion-safe:animate-[pulse_9s_ease-in-out_infinite]"
        style={{ background: `radial-gradient(closest-side, ${color}${alphaHex(strength * 0.35)}, transparent)` }}
      />
      <div
        className="absolute -bottom-1/4 -right-[10%] h-[60vh] w-[50vw] rounded-full blur-3xl"
        style={{ background: `radial-gradient(closest-side, ${color}${alphaHex(strength * 0.2)}, transparent)` }}
      />
    </div>
  )
}
