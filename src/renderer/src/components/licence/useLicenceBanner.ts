/**
 * The licence banner's state, for LicenceBannerView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the licence domain.
 *
 * It reads:
 *  - `licence.status`, through useLicenceStatus(); what the banner says comes
 *    from the pure bannerFor() (words.ts), and nothing while a licence has
 *    more than 30 days left;
 *  - the route, so the banner says nothing on the Licence screen itself,
 *    which says the same in full;
 *  - whether the person enters licence keys (useCanEnterKeys(): partners and
 *    managers; others see the licence);
 *  - whether the trial notice was hidden until AETERNA CRM is next opened
 *    (sessionStorage `aeterna.licence.trialBannerHidden`).
 *
 * The event:
 *  - `licence.reminderOpened`: a click on a licence reminder on the desktop
 *    opens the Licence screen. It invalidates nothing.
 *
 *   const { words, ...banner } = useLicenceBanner()
 *   if (!words) return null
 *   <LicenceBannerView {...banner} words={words} />
 */
import { useState } from 'react'
import { useApiEvent } from '../../lib/api'
import { navigate, useRoute } from '../../stores/router'
import { useCanEnterKeys, useLicenceStatus } from './useLicence'
import { bannerFor, type BannerWords } from './words'

const HIDDEN_KEY = 'aeterna.licence.trialBannerHidden'

function trialBannerHidden(): boolean {
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

function hideTrialBanner(): void {
  try {
    window.sessionStorage.setItem(HIDDEN_KEY, '1')
  } catch {
    // Storage can be off; the banner is then hidden until the screen changes.
  }
}

export interface LicenceBannerState {
  /**
   * What the banner says; null when it says nothing: the status not read
   * yet, the Licence screen itself, a licence with more than 30 days left,
   * or the trial notice hidden until AETERNA CRM is next opened.
   */
  words: BannerWords | null
  /** Partners and managers are offered Enter a licence key; others See the licence. */
  canEnter: boolean
  /** Opens the Licence screen (the banner's button). */
  openLicence: () => void
  /** Hides the trial notice until AETERNA CRM is next opened (its ✕). */
  hideTrial: () => void
}

export function useLicenceBanner(): LicenceBannerState {
  const status = useLicenceStatus()
  const route = useRoute()
  const canEnter = useCanEnterKeys()
  const [hidden, setHidden] = useState(trialBannerHidden)
  useApiEvent('licence.reminderOpened', () => navigate('licence'))

  const said = status.data && route.id !== 'licence' ? bannerFor(status.data) : null
  return {
    words: said && !(said.kind === 'trial' && hidden) ? said : null,
    canEnter,
    openLicence: () => navigate('licence'),
    hideTrial: () => {
      hideTrialBanner()
      setHidden(true)
    }
  }
}
