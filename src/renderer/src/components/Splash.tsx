import { useEffect } from 'react'

const SHOW_MS = 800

const prefersReducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/**
 * The launch splash: the name on a dark field for under a second. Any key or
 * click skips it, and it is not shown at all when the computer asks for
 * reduced motion.
 */
export function Splash({ onDone }: { onDone: () => void }): JSX.Element | null {
  const skip = prefersReducedMotion()

  useEffect(() => {
    if (skip) {
      onDone()
      return
    }
    const timer = setTimeout(onDone, SHOW_MS)
    const finish = (): void => onDone()
    window.addEventListener('keydown', finish)
    window.addEventListener('pointerdown', finish)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', finish)
      window.removeEventListener('pointerdown', finish)
    }
  }, [onDone, skip])

  if (skip) return null
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-void" role="status" aria-label="AETERNA CRM is starting">
      <div className="text-2xl font-light tracking-[0.3em] text-white/90">AETERNA CRM</div>
      <div className="mt-6 h-px w-40 overflow-hidden bg-white/10">
        <div className="h-full w-1/3 bg-aether motion-safe:animate-scan-sweep" />
      </div>
      <div className="mt-8 text-[10px] uppercase tracking-[0.25em] text-white/55">Press any key to skip</div>
    </div>
  )
}
