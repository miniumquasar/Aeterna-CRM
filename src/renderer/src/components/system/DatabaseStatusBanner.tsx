/**
 * The database status banner at the top of every screen:
 *
 *   health    locked (another program holds the database) or not saving (the
 *             data folder can't take a file, or its drive is full) — urgent;
 *             low on space — a warning
 *   notices   from this start: a damaged database set aside, a restore swapped
 *             in, data from an earlier build left in place; each can be put
 *             away until AETERNA CRM next starts
 *   backups   for partners and managers: the last automatic backup failed, none
 *             for days, or the backup folder's drive unplugged
 *
 * Nothing at all when there is nothing to say. A status that can't be read
 * says nothing either, at first: the banner never stands in a screen's way.
 * Only after three checks in a row have failed does a quiet line say the
 * status couldn't be checked, with Check again (GAP-AF-13), since a failing
 * check could otherwise hide "Changes can't be saved just now". Owned by the
 * backup domain; the shell renders it.
 *
 * The container: useDatabaseStatusBanner() holds the state and the calls, and
 * DatabaseStatusBannerView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { DatabaseStatusBannerView } from './DatabaseStatusBannerView'
import { useDatabaseStatusBanner } from './useDatabaseStatusBanner'

export function DatabaseStatusBanner(): JSX.Element | null {
  const banner = useDatabaseStatusBanner()
  return banner ? <DatabaseStatusBannerView {...banner} /> : null
}
