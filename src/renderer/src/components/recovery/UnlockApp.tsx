/**
 * The page start-up opens when the database key is missing, damaged or wrong
 * (recoverDatabaseKey() in src/main/backup/startup.ts): unlock the practice
 * database with the key typed from its recovery sheet. App.tsx shows it
 * instead of the app when the page is opened at #/unlock. The database isn't
 * open yet, so only the unlock channels answer (the start-up hook handles
 * them itself). Once the key opens the database it is written to the key
 * file and AETERNA CRM carries on opening. Owned by the backup domain.
 *
 * The container: useUnlockApp() holds the state and the calls, and
 * UnlockAppView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { UnlockAppView } from './UnlockAppView'
import { useUnlockApp } from './useUnlockApp'

export function UnlockApp(): JSX.Element {
  const state = useUnlockApp()
  return <UnlockAppView {...state} />
}
