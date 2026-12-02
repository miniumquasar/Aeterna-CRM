/**
 * One person, for a partner: their details, role, sign-in (unlock, access
 * on or off, a temporary password, their second factor turned off after
 * the partner's password is confirmed) and removal — refused, with the reason
 * and the way forward, while clients or past work are under them. For the
 * partner themselves, only their details: their own role, access and
 * password are not changed here. Owned by the auth domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): usePersonDialog() holds the
 * state and the calls, and PersonDialogView and PersonBodyView draw them.
 */
import type { Person } from '@shared/contracts/auth'
import { PersonBodyView, PersonDialogView } from './PersonDialogView'
import { usePersonDialog } from './usePersonDialog'

export function PersonDialog({ person, onClose, lockAfter }: { person: Person | null; onClose: () => void; lockAfter: number }): JSX.Element {
  return (
    <PersonDialogView person={person} onClose={onClose}>
      {person && <PersonBody key={person.id} person={person} onClose={onClose} lockAfter={lockAfter} />}
    </PersonDialogView>
  )
}

/** Keyed by the person, so what was typed, a refused removal and the saves under way start afresh for each one. */
function PersonBody({ person, onClose, lockAfter }: { person: Person; onClose: () => void; lockAfter: number }): JSX.Element {
  return <PersonBodyView {...usePersonDialog(person, onClose, lockAfter)} />
}
