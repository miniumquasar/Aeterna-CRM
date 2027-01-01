/**
 * One enquiry (block 11C; 02_AppFlow §11.27): someone who has asked about the
 * practice's services and is not a client. Its details, how far it has got
 * and whose it is; its timeline; while client folders are on, its proposals
 * (while the app writes letters) and the files in its folder, until it is a
 * client and they are the client's; and any file of
 * a message that is kept encrypted with it. One that
 * isn't there, or isn't the person's, says so calmly. Shown only while the
 * `enquiries` switch is on. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useEnquiryScreen() holds the
 * enquiry and the actions, and EnquiryScreenView draws what it returns, with
 * the timeline, the files and the dialog that is open, each from its own hook.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { Letters } from '@renderer/screens/letters/Letters'
import { KeptFiles } from '@renderer/screens/messages/KeptFiles'
import { ConvertDialog } from './ConvertDialog'
import { EnquiryDialog } from './EnquiryDialog'
import { EnquiryFiles } from './EnquiryFiles'
import { EnquiryScreenView } from './EnquiryScreenView'
import { EnquiryTimeline } from './EnquiryTimeline'
import { LostDialog } from './LostDialog'
import { useEnquiryScreen } from './useEnquiryScreen'

export default function EnquiryScreen({ params }: ScreenProps): JSX.Element {
  const s = useEnquiryScreen(params)
  const e = s.enquiry
  return (
    <EnquiryScreenView
      {...s}
      timeline={e && <EnquiryTimeline key={e.id} enquiry={e} />}
      files={
        e && (
          <>
            {s.withLetters && <Letters key={`letters-${e.id}`} party={{ kind: 'enquiry', id: e.id, name: e.name }} mayWrite={s.isOpen} />}
            {s.withFiles && <EnquiryFiles key={`files-${e.id}`} enquiry={e} />}
            <KeptFiles key={`kept-${e.id}`} enquiryId={e.id} />
          </>
        )
      }
      dialog={
        e &&
        (s.asked === 'change' ? (
          <EnquiryDialog enquiry={e} onClose={s.closeDialog} />
        ) : s.asked === 'lost' ? (
          <LostDialog enquiry={e} onClose={s.closeDialog} />
        ) : s.asked === 'convert' ? (
          <ConvertDialog enquiry={e} onClose={s.closeDialog} />
        ) : null)
      }
    />
  )
}
