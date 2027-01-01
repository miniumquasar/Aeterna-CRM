/**
 * The proposals and letters of one client or one enquiry (block 11H, 08 §10;
 * 02_AppFlow §11.17, §11.27): on the client's Letters tab, and on an enquiry's
 * screen. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useLetters() holds the list
 * and the actions; LettersView draws what it returns, with the dialog that is
 * open, which has a hook of its own.
 */
import { LettersView } from './LettersView'
import { MoveLetterDialog } from './MoveLetterDialog'
import { SendLetterDialog } from './SendLetterDialog'
import { WriteLetterDialog } from './WriteLetterDialog'
import { useLetters, type LettersProps } from './useLetters'

export function Letters(props: LettersProps): JSX.Element {
  const s = useLetters(props)
  const { asked } = s
  return (
    <LettersView
      {...s}
      dialog={
        asked?.what === 'write' ? (
          <WriteLetterDialog party={props.party} kind={asked.kind} id={asked.id} onClose={s.closeAsk} />
        ) : asked?.what === 'send' ? (
          <SendLetterDialog id={asked.id} onClose={s.closeAsk} />
        ) : asked ? (
          <MoveLetterDialog party={props.party} letter={asked.letter} to={asked.to} onClose={s.closeAsk} />
        ) : null
      }
    />
  )
}
