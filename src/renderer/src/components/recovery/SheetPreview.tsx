/**
 * A small picture of the recovery sheet, so a partner knows what they are
 * about to print: the warning, the details and the 13 groups of the key
 * (never the key itself, which only ever goes onto the sheet). Decorative:
 * the words beside it say the same.
 */
import { cx } from '../../lib/cx'

export function SheetPreview({ className }: { className?: string }): JSX.Element {
  return (
    <div aria-hidden className={cx('w-full max-w-[13rem] rotate-[-1.5deg] rounded-[10px] border border-line/20 bg-surface-raised p-3.5 shadow-raised', className)}>
      <div className="flex items-end justify-between border-b-2 border-accent/70 pb-1.5">
        <div>
          <div className="h-1 w-10 rounded-full bg-accent/60" />
          <div className="mt-1.5 font-serif text-[11px] font-semibold leading-none text-fg">Recovery sheet</div>
        </div>
        <div className="h-1.5 w-12 rounded-full bg-fg/20" />
      </div>
      <div className="mt-2 rounded-[4px] border border-warning/50 bg-warning-soft px-1.5 py-1">
        <div className="h-1 w-full rounded-full bg-warning/50" />
        <div className="mt-1 h-1 w-2/3 rounded-full bg-warning/40" />
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map((i) => (
          <div key={i}>
            <div className="h-[3px] w-6 rounded-full bg-fg/15" />
            <div className="mt-0.5 h-1 w-9 rounded-full bg-fg/30" />
          </div>
        ))}
      </div>
      <div className="mt-2.5 grid grid-cols-5 gap-1">
        {Array.from({ length: 13 }, (_, i) => (
          <div key={i} className="flex h-5 flex-col items-center justify-center rounded-[3px] border border-fg/40">
            <span className="text-[5px] leading-none text-fg-subtle">{i + 1}</span>
            <span className="mt-[2px] h-[3px] w-[70%] rounded-full bg-fg/60" />
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <div className="h-1 w-8 rounded-full bg-fg/20" />
        <div className="h-1.5 w-10 rounded-full bg-fg/50" />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-[3px]">
            <div className="h-[3px] w-full rounded-full bg-fg/15" />
            <div className="h-[3px] w-5/6 rounded-full bg-fg/15" />
            <div className="h-[3px] w-4/6 rounded-full bg-fg/15" />
          </div>
        ))}
      </div>
    </div>
  )
}
