/**
 * OnboardingGapsPanel — shows missing/provided/waived onboarding fields for a client.
 * Embedded inside the Client Detail panel.
 */
import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { CheckCircle, AlertCircle, MinusCircle, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react'
import {
  GlassCard,
  GlassBadge,
  GlassButton,
  EASE_PREMIUM
} from '@aether/index'
import { cn } from '../../lib/utils'
import type { OnboardingObservation } from '@shared/types'

interface Props {
  clientRef: string
}

export function OnboardingGapsPanel({ clientRef }: Props): React.JSX.Element {
  const [observations, setObservations] = useState<OnboardingObservation[]>([])
  const [loading, setLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  const loadObs = async () => {
    setLoading(true)
    const data = await window.api.getOnboardingObservations(clientRef)
    setObservations(data)
    setLoading(false)
  }

  const handleScan = async () => {
    setScanning(true)
    await window.api.scanOnboardingGaps(clientRef)
    await loadObs()
    setScanning(false)
  }

  const handleUpdate = async (id: number, status: 'provided' | 'waived') => {
    await window.api.updateObservation(id, status)
    await loadObs()
  }

  useEffect(() => { loadObs() }, [clientRef])

  const missing   = observations.filter(o => o.status === 'missing')
  const provided  = observations.filter(o => o.status === 'provided')
  const waived    = observations.filter(o => o.status === 'waived')
  const complete  = observations.length > 0 && missing.length === 0

  return (
    <GlassCard className="overflow-hidden border-white/5 bg-white/[0.01]">
      {/* Entity Onboarding Terminal Header */}
      <button
        onClick={() => setCollapsed(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3 bg-white/[0.02] hover:bg-white/[0.04] transition-all group"
      >
        <div className="flex items-center gap-3">
          <div className={cn(
            "w-2 h-2 rounded-full",
            complete ? "bg-aether shadow-[0_0_8px_#00F5E8]" : missing.length > 0 ? "bg-divine shadow-[0_0_8px_#F5D8A0]" : "bg-white/10"
          )} />
          <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/60 group-hover:text-white/75 transition-colors">
            Onboarding Intelligence
          </span>
          {observations.length > 0 && (
            <GlassBadge tone={complete ? 'aether' : 'divine'} className="h-4">
              {complete ? 'Synchronised' : `${missing.length} Gaps`}
            </GlassBadge>
          )}
        </div>
        <div className="flex items-center gap-3">
          <GlassButton
            variant="ghost"
            size="sm"
            onClick={e => { e.stopPropagation(); handleScan() }}
            disabled={scanning}
            className="w-7 h-7 p-0 rounded-lg hover:bg-white/5"
            aria-label="Check the gaps again"
            title="Check the gaps again"
          >
            <RefreshCw aria-hidden size={11} className={cn('text-white/40', scanning && 'animate-spin')} />
          </GlassButton>
          <div className="text-white/55">
            {collapsed ? <ChevronDown aria-hidden size={14} /> : <ChevronUp aria-hidden size={14} />}
          </div>
        </div>
      </button>

      <AnimatePresence>
        {!collapsed && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ ease: EASE_PREMIUM }}
            className="overflow-hidden"
          >
            <div className="p-3 space-y-2">
              {loading && (
                <div className="flex flex-col items-center justify-center py-6 gap-2">
                  <RefreshCw aria-hidden className="animate-spin text-white/40" size={16} />
                  <p className="text-[9px] uppercase font-bold tracking-widest text-white/55">Scanning Dossier...</p>
                </div>
              )}

              {!loading && observations.length === 0 && (
                <div className="text-center py-8 space-y-4">
                  <p className="text-[10px] uppercase font-bold tracking-widest text-white/55">No Intelligence Mapped</p>
                  <GlassButton
                    variant="primary"
                    onClick={handleScan}
                    disabled={scanning}
                    className="h-8 px-4"
                  >
                    {scanning ? 'Initialising...' : 'Start Dossier Scan'}
                  </GlassButton>
                </div>
              )}

              {/* Missing Gaps */}
              {missing.map(obs => (
                <div key={obs.id} className="flex items-center justify-between gap-4 px-3 py-2 rounded-xl bg-divine/5 border border-divine/10 group">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle aria-hidden size={12} className="text-divine flex-shrink-0" />
                    <span className="text-xs font-medium text-white/80 truncate">{obs.label}</span>
                  </div>
                  <div className="flex gap-1.5 opacity-60 group-hover:opacity-100 transition-opacity">
                    <GlassButton
                      variant="ghost"
                      size="sm"
                      onClick={() => handleUpdate(obs.id, 'provided')}
                      className="h-6 px-2 text-[9px] bg-aether/10 hover:bg-aether/20 text-aether border-aether/20"
                    >
                      Resolve
                    </GlassButton>
                    <GlassButton
                      variant="ghost"
                      size="sm"
                      onClick={() => handleUpdate(obs.id, 'waived')}
                      className="h-6 px-2 text-[9px] bg-white/5 hover:bg-white/10 text-white/60"
                    >
                      Waive
                    </GlassButton>
                  </div>
                </div>
              ))}

              {/* Resolved / Synchronised */}
              {provided.length > 0 && (
                <div className="pt-2 space-y-1 opacity-40">
                  {provided.map(obs => (
                    <div key={obs.id} className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/[0.02]">
                      <CheckCircle aria-hidden size={11} className="text-aether flex-shrink-0" />
                      <span className="text-[11px] text-white/60 line-through font-light">{obs.label}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Waived Directives */}
              {waived.length > 0 && (
                <div className="space-y-1 opacity-30">
                  {waived.map(obs => (
                    <div key={obs.id} className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-white/5 border-dashed">
                      <MinusCircle aria-hidden size={11} className="text-white/40 flex-shrink-0" />
                      <span className="text-[11px] text-white/60 font-light">{obs.label} <span className="text-[9px] uppercase tracking-tighter opacity-50 ml-1">(Waived)</span></span>
                    </div>
                  ))}
                </div>
              )}

              {observations.length > 0 && !loading && (
                <div className="flex items-center justify-center pt-3 border-t border-white/5">
                   <p className="text-[9px] font-mono tracking-widest text-white/55 uppercase">
                    Sync Progress: {Math.round((provided.length / observations.length) * 100)}% Complete
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </GlassCard>
  )
}
