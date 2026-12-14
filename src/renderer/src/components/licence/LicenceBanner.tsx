/**
 * The licence banner at the top of every screen (the shell renders it):
 *
 *   trial      the trial's days left, quietly, and it can be hidden until
 *              AETERNA CRM is next opened
 *   reminder   from 30 days before the licence (or the trial) ends
 *   grace      the 3 days after a licence ends
 *   read-only  calm: what still works, and how to end it
 *
 * each with 'Enter a licence key' (partners and managers; others see the
 * licence). Nothing at all while a licence has more than 30 days left, or on
 * the Licence screen itself, which says the same in full. A click on a
 * licence reminder on the desktop opens the Licence screen from here.
 *
 * The container: what it says and does comes from useLicenceBanner.ts, and
 * LicenceBannerView.tsx draws it (03_UI_Spec §7.1, OD-2 strict).
 */
import { LicenceBannerView } from './LicenceBannerView'
import { useLicenceBanner } from './useLicenceBanner'

export function LicenceBanner(): JSX.Element | null {
  const { words, ...banner } = useLicenceBanner()
  if (!words) return null
  return <LicenceBannerView {...banner} words={words} />
}
