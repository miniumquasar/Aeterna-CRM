/**
 * About and help, owned by the release domain: this copy's version and
 * licence, how new versions arrive, the short guides, support (email, phone
 * and a form that writes the email for the PC's mail app), what's new, and
 * the notices for the fonts and other components the app ships with.
 *
 * The container (03_UI_Spec §7.1): useAboutScreen() holds this copy's
 * details, the licence, the copies to the clipboard and the support form;
 * this draws AboutScreenView with what the hook returns.
 */
import { AboutScreenView } from './AboutScreenView'
import { useAboutScreen } from './useAboutScreen'

export default function AboutScreen(): JSX.Element {
  const a = useAboutScreen()
  return <AboutScreenView {...a} />
}
