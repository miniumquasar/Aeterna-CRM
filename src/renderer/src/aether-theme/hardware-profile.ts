/**
 * Hardware-tier detection.
 *
 * The UI gracefully degrades through three tiers:
 *   - LITE:      older laptops, integrated GPUs, low refresh — disable 3D
 *   - STANDARD:  modern desktops, 60-90Hz, discrete GPU — full glass UI
 *   - SOVEREIGN: 4K/6K displays, HDR, 120Hz+ — enable HDR colors, 4K textures
 */

export type HardwareTier = 'LITE' | 'STANDARD' | 'SOVEREIGN'

export interface HardwareProfile {
  tier: HardwareTier
  hasWebGL: boolean
  hasWebGPU: boolean
  supportsHDR: boolean
  pixelRatio: number
  estimatedFps: number
  isHighRes: boolean
  prefersReducedMotion: boolean
}

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

function detectWebGPU(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

function detectHDR(): boolean {
  try {
    return window.matchMedia('(dynamic-range: high)').matches
  } catch {
    return false
  }
}

function detectReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function measureFps(durationMs = 500): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0
    const start = performance.now()
    const tick = (): void => {
      frames++
      if (performance.now() - start < durationMs) {
        requestAnimationFrame(tick)
      } else {
        const elapsed = (performance.now() - start) / 1000
        resolve(frames / elapsed)
      }
    }
    requestAnimationFrame(tick)
  })
}

export async function detectHardwareProfile(): Promise<HardwareProfile> {
  const hasWebGL = detectWebGL()
  const hasWebGPU = detectWebGPU()
  const supportsHDR = detectHDR()
  const prefersReducedMotion = detectReducedMotion()
  const pixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const effectivePx =
    typeof window !== 'undefined' ? window.innerWidth * pixelRatio : 1920
  const isHighRes = effectivePx >= 3840
  const estimatedFps = await measureFps()

  let tier: HardwareTier = 'STANDARD'
  if (!hasWebGL || prefersReducedMotion || estimatedFps < 45) {
    tier = 'LITE'
  } else if (isHighRes && supportsHDR && estimatedFps >= 100) {
    tier = 'SOVEREIGN'
  }

  return {
    tier,
    hasWebGL,
    hasWebGPU,
    supportsHDR,
    pixelRatio,
    estimatedFps,
    isHighRes,
    prefersReducedMotion
  }
}

/**
 * Tier-aware render settings consumed by 3D effects.
 */
export function renderBudgetFor(tier: HardwareTier): {
  orbSegments: number
  particleCount: number
  godRayIntensity: number
  blur3DEnabled: boolean
  dpr: [number, number]
} {
  switch (tier) {
    case 'LITE':
      return {
        orbSegments: 32,
        particleCount: 120,
        godRayIntensity: 0.1,
        blur3DEnabled: false,
        dpr: [1, 1]
      }
    case 'SOVEREIGN':
      return {
        orbSegments: 256, // Ultra-high detail geometry
        particleCount: 2000, // Dense data-lake representation
        godRayIntensity: 1.0, // Maximum luminance
        blur3DEnabled: true,
        dpr: [1.5, 2] // Native resolution on 4K/6K
      }
    case 'STANDARD':
    default:
      return {
        orbSegments: 96,
        particleCount: 600,
        godRayIntensity: 0.5,
        blur3DEnabled: true,
        dpr: [1, 1.5]
      }
  }
}
