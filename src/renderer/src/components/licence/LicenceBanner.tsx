import { AnimatePresence, motion } from 'framer-motion'
import { useMotionLevel } from '@renderer/lib/motion'
import type { LicenceStatus } from '@shared/types'
import { dayCount, longDate, useLicence } from '@renderer/hooks/useLicence'

type Tone = 'quiet' | 'reminder' | 'locked'

function message(s: LicenceStatus): { tone: Tone; text: string; action: string } | null {
  if (!s.active) {
    return s.state === 'trial_expired'
      ? { tone: 'locked', text: 'Your free trial has ended. The app is read-only until you enter a licence key.', action: 'Enter licence key' }
      : { tone: 'locked', text: `Your licence ended on ${longDate(s.validUntil)}. The app is read-only until you enter a new licence key.`, action: 'Enter licence key' }
  }
  if (s.state === 'grace') {
    return {
      tone: 'locked',
      text: `Your licence ended on ${longDate(s.validUntil)}. Everything keeps working for ${dayCount(s.daysRemaining)} more; after ${longDate(s.graceEndsOn)} the app is read-only until a new key is entered.`,
      action: 'Renew licence'
    }
  }
  if (s.state === 'trial') {
    return s.remind
      ? { tone: 'reminder', text: `Your free trial ends in ${dayCount(s.daysRemaining)}, on ${longDate(s.validUntil)}.`, action: 'Enter licence key' }
      : { tone: 'quiet', text: `Free trial — ${dayCount(s.daysRemaining)} left.`, action: 'Enter licence key' }
  }
  if (s.remind) {
    return {
      tone: 'reminder',
      text: `Your licence ends in ${dayCount(s.daysRemaining)}, on ${longDate(s.validUntil)}. Renewing now adds a full year from that date.`,
      action: 'Renew licence'
    }
  }
  return null
}

const toneClasses: Record<Tone, string> = {
  quiet: 'border-white/10 bg-white/[0.03] text-white/60',
  reminder: 'border-divine/30 bg-divine/[0.08] text-divine',
  locked: 'border-rose-400/30 bg-rose-500/[0.08] text-rose-200'
}

/** Slim bar above the screen area: trial countdown, the 30-day reminder, the 3 days' grace, or read-only mode. */
export function LicenceBanner({ onOpen }: { onOpen: () => void }): JSX.Element {
  const { status } = useLicence()
  const reduce = useMotionLevel() === 'none'
  const m = status ? message(status) : null
  return (
    <AnimatePresence initial={false}>
      {m && (
        <motion.div
          key={m.tone}
          role="status"
          aria-live="polite"
          initial={reduce ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={{ duration: 0.25 }}
          className="px-10 pt-4"
        >
          <div className={`flex items-center justify-between gap-6 rounded-2xl border px-5 py-3 text-sm ${toneClasses[m.tone]}`}>
            <p>{m.text}</p>
            <button
              type="button"
              onClick={onOpen}
              className="shrink-0 rounded-xl border border-current/30 px-3 py-1.5 text-xs font-medium hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {m.action}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
