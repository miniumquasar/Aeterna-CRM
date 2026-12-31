/**
 * The switch in a client's conversation for whether they take group reminders
 * (block 11E, 08 §7.5). The container (03_UI_Spec §7.1): useGroupTakes()
 * holds the read and the change, and the design system's switch draws it.
 * Owned by the messages domain.
 */
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { Toggle } from '@renderer/components/ui'
import { useGroupTakes } from './useGroupTakes'

export function GroupTakes({ clientId }: { clientId: number }): JSX.Element | null {
  const { takes, setTakes, busy } = useGroupTakes(clientId)
  const { readOnly } = useReadOnly()
  if (takes === undefined) return null
  return (
    <Toggle
      checked={takes}
      onChange={setTakes}
      disabled={busy || readOnly}
      label="Takes group reminders"
      description="While this is off they are left out of every group reminder. You can still write to them here."
      className="hairline border-t pt-3"
    />
  )
}
