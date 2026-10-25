/**
 * ClientTimeline — unified 360° activity feed for a client.
 * Aggregates interactions, documents, HMRC submissions, tasks, and audit
 * log entries into a chronological news-feed with glass styling.
 */

import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  MessageSquare, FileText, Shield, CheckCircle,
  RefreshCcw, Clock, TrendingUp
} from 'lucide-react'
import { formatDistanceToNow, parseISO, isValid } from 'date-fns'
import { GlassCard, GlassBadge, GlassButton, EASE_PREMIUM } from '@aether/index'
import { cn } from '../../lib/utils'
import type { TimelineEvent } from '@shared/types'

type Tone = 'aether' | 'divine' | 'danger' | 'muted'
type FilterType = 'all' | 'interaction' | 'document' | 'submission' | 'task' | 'audit'

const FILTERS: { key: FilterType; label: string; tone: Tone }[] = [
  { key: 'all',          label: 'All',          tone: 'aether' },
  { key: 'interaction',  label: 'Calls and meetings', tone: 'aether' },
  { key: 'document',     label: 'Documents',    tone: 'divine' },
  { key: 'submission',   label: 'HMRC',         tone: 'aether' },
  { key: 'task',         label: 'Tasks',        tone: 'divine' },
  { key: 'audit',        label: 'Audit Log',    tone: 'muted' },
]

interface EventConfig {
  icon: React.ComponentType<{ size?: number | string; className?: string }>
  tone: Tone
  label: string
}

function getEventConfig(type: TimelineEvent['type']): EventConfig {
  switch (type) {
    case 'interaction':   return { icon: MessageSquare, tone: 'divine', label: 'Interaction' }
    case 'document':      return { icon: FileText,      tone: 'divine', label: 'Document' }
    case 'submission':    return { icon: Shield,         tone: 'aether', label: 'HMRC' }
    case 'task':          return { icon: CheckCircle,   tone: 'divine', label: 'Task' }
    case 'status_change': return { icon: RefreshCcw,     tone: 'muted',  label: 'Status' }
    default:              return { icon: Clock,           tone: 'muted',  label: 'Event' }
  }
}

function formatEventTime(ts: string): string {
  const date = parseISO(ts)
  if (!isValid(date)) return ts
  return formatDistanceToNow(date, { addSuffix: true })
}

function formatExactTime(ts: string): string {
  const date = parseISO(ts)
  if (!isValid(date)) return ts
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

interface ClientTimelineProps {
  clientRef: string
}

export function ClientTimeline({ clientRef }: ClientTimelineProps) {
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<FilterType>('all')

  useEffect(() => { loadTimeline() }, [clientRef])

  const loadTimeline = async () => {
    setLoading(true)
    try {
      const data = await window.api.getActivityTimeline(clientRef)
      setEvents(data)
    } finally {
      setLoading(false)
    }
  }

  const filtered = filter === 'all'
    ? events
    : events.filter(e => {
        if (filter === 'audit') return e.type === 'status_change' || e.type === 'audit' as string
        return e.type === filter
      })

  const counts = events.reduce<Record<string, number>>((acc, e) => {
    const key = (e.type === 'status_change') ? 'audit' : e.type
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, {})

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-48 gap-3">
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
          className="w-8 h-8 rounded-xl border-2 border-aether/20 border-t-aether"
        />
        <p className="text-[10px] uppercase font-bold tracking-[0.2em] text-white/55">Gathering Intelligence...</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full gap-4">
      {/* Filter Terminal */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 flex-shrink-0 scrollbar-none">
        {FILTERS.map(f => {
          const count = f.key === 'all' ? events.length : (counts[f.key] ?? 0)
          const isActive = filter === f.key
          return (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "flex-shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-bold transition-all border",
                isActive
                  ? "bg-white/[0.05] border-white/10 text-white shadow-lg"
                  : "bg-transparent border-transparent text-white/60 hover:text-white/75"
              )}
            >
              <div className={cn(
                "w-1.5 h-1.5 rounded-full",
                isActive ? (f.tone === 'aether' ? 'bg-aether shadow-[0_0_8px_#00F5E8]' : 'bg-divine shadow-[0_0_8px_#F5D8A0]') : 'bg-white/10'
              )} />
              {f.label}
              {count > 0 && (
                <span className="opacity-40 tabular-nums">({count})</span>
              )}
            </button>
          )
        })}
      </div>

      {/* Dispatch Feed */}
      <div className="flex-1 relative min-h-0 overflow-hidden">
        <div className="h-full overflow-y-auto custom-scrollbar pr-1">
          <div className="absolute left-[19px] top-6 bottom-6 w-px bg-gradient-to-b from-transparent via-white/5 to-transparent pointer-events-none" />

          {filtered.length > 0 ? (
            <div className="space-y-6 pb-4">
              <AnimatePresence mode="popLayout">
                {filtered.map((event, i) => {
                  const cfg = getEventConfig(event.type)
                  const Icon = cfg.icon
                  return (
                    <motion.div
                      key={event.id}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ delay: i * 0.03, ease: EASE_PREMIUM }}
                      className="relative pl-12 group"
                    >
                      {/* Node Indicator */}
                      <div className={cn(
                        "absolute left-0 top-1 w-9 h-9 rounded-xl flex items-center justify-center z-10 border transition-all duration-300 group-hover:scale-110",
                        cfg.tone === 'aether' && "bg-aether/10 border-aether/20 text-aether shadow-[0_0_15px_rgba(0,245,232,0.1)]",
                        cfg.tone === 'divine' && "bg-divine/10 border-divine/20 text-divine shadow-[0_0_15px_rgba(245,216,160,0.1)]",
                        cfg.tone === 'muted' && "bg-white/5 border-white/10 text-white/60",
                        cfg.tone === 'danger' && "bg-red-500/10 border-red-500/20 text-red-400"
                      )}>
                        <Icon size={16} />
                      </div>

                      <GlassCard className="p-4 border-white/5 hover:border-white/10 transition-colors">
                        <div className="flex items-start justify-between gap-4 mb-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <GlassBadge tone={cfg.tone}>{cfg.label}</GlassBadge>
                              {event.status && (
                                <span className={cn(
                                  "text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-md",
                                  (event.status === 'Accepted' || event.status === 'completed') && "text-aether",
                                  (event.status === 'Rejected' || event.status === 'cancelled') && "text-red-400",
                                  !['Accepted', 'completed', 'Rejected', 'cancelled'].includes(event.status) && "text-divine"
                                )}>
                                  {event.status}
                                </span>
                              )}
                            </div>
                            <h4 className="text-sm font-semibold text-white/90 leading-tight truncate">
                              {event.title}
                            </h4>
                          </div>
                          <span className="text-[10px] font-mono text-white/55 whitespace-nowrap pt-1">
                            {formatEventTime(event.timestamp)}
                          </span>
                        </div>

                        <p className="text-xs text-white/50 leading-relaxed font-light">
                          {event.description}
                        </p>

                        {event.subtext && (
                          <p className="mt-3 text-[10px] italic text-white/55 border-t border-white/5 pt-2">
                            {event.subtext}
                          </p>
                        )}
                      </GlassCard>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center opacity-20 py-20">
              <TrendingUp aria-hidden size={48} strokeWidth={1} />
              <p className="text-[10px] mt-4 uppercase tracking-[0.3em] font-bold">Terminal Inactive</p>
            </div>
          )}
        </div>
      </div>

      {/* Action Module */}
      <GlassButton
        variant="ghost"
        onClick={loadTimeline}
        className="w-full h-10 border-white/5 hover:bg-white/[0.02]"
      >
        <RefreshCcw aria-hidden size={14} className={cn("mr-2", loading && "animate-spin")} />
        Sync Intelligence Stream
      </GlassButton>
    </div>
  )
}
