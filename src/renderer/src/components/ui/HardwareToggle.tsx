import type { HardwareTier } from '@aether/hardware-profile'

interface HardwareToggleProps {
  value: HardwareTier
  onChange: (tier: HardwareTier) => void
}

// The ids are stored on each computer, so they never change; only the words do.
const tiers: Array<{ id: HardwareTier; label: string; sublabel: string }> = [
  { id: 'LITE', label: 'Lite', sublabel: 'No moving effects' },
  { id: 'STANDARD', label: 'Standard', sublabel: 'Soft background glow' },
  { id: 'SOVEREIGN', label: 'Rich', sublabel: 'Brighter glow' }
]

export function HardwareToggle({ value, onChange }: HardwareToggleProps): JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-[10px] text-white/60 uppercase tracking-[0.3em] font-light">
        Visual effects
      </div>
      <div className="grid grid-cols-3 gap-2">
        {tiers.map((tier) => {
          const active = value === tier.id
          const isSovereign = tier.id === 'SOVEREIGN'
          return (
            <button
              key={tier.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(tier.id)}
              className={`
                px-3 py-3 rounded-xl border text-left transition-all duration-200
                ${
                  active && isSovereign
                    ? 'bg-divine/10 border-divine/40 text-divine'
                    : active
                      ? 'bg-aether/10 border-aether/40 text-aether'
                      : 'bg-white/[0.04] border-white/10 text-white/60 hover:border-white/20'
                }
              `}
            >
              <div className="text-xs font-medium tracking-wide">{tier.label}</div>
              <div className="text-[9px] text-white/60 tracking-[0.15em] uppercase mt-1">
                {tier.sublabel}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
