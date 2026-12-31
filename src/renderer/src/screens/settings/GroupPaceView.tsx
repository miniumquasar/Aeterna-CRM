/**
 * Settings → Email → Group reminders, drawn: the seconds from one email to
 * the next, and Save. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useGroupPace(). Owned by the
 * messages domain.
 */
import { GROUP_SECONDS } from '@shared/domain/group-messages'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, TextInput } from '@renderer/components/ui'
import type { GroupPaceState } from './useGroupPace'

export function GroupPaceView(p: GroupPaceState): JSX.Element {
  return (
    <form
      noValidate
      aria-labelledby="group-pace"
      className="hairline mt-6 flex flex-col gap-4 border-t pt-6"
      onSubmit={(e) => {
        e.preventDefault()
        p.save()
      }}
    >
      <div>
        <h3 id="group-pace" className="font-display text-[15px] font-semibold text-fg">
          Group reminders
        </h3>
        <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">Their emails go one at a time. Many mail services stop taking email that comes in a rush, so if some are refused, make this longer.</p>
      </div>
      <Field label="From one email to the next" hint={`From ${GROUP_SECONDS.min} to ${GROUP_SECONDS.max} seconds.`} error={p.error}>
        <TextInput inputMode="numeric" className="tabular max-w-[8rem]" value={p.seconds} trailing={<span className="text-xs">seconds</span>} onChange={(e) => p.setSeconds(e.target.value)} data-testid="group-seconds" />
      </Field>
      <div>
        <WriteButton size="sm" type="submit" loading={p.saving} disabled={!p.changed} data-testid="group-pace-save">
          Save
        </WriteButton>
      </div>
    </form>
  )
}
