/**
 * Finding a company at Companies House from inside a form (block 11C;
 * 02_AppFlow §13.13): a button that searches the register for the name typed,
 * and what it found, one of which can be chosen. Nothing is searched for
 * until the button is pressed. Owned by the intake domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useCompanyLookup() holds the
 * search, and CompanyLookupView draws what it returns.
 */
import { CompanyLookupView } from './CompanyLookupView'
import { useCompanyLookup, type CompanyLookupProps } from './useCompanyLookup'

export type { ChosenCompany } from './useCompanyLookup'

export function CompanyLookup(props: CompanyLookupProps): JSX.Element {
  return <CompanyLookupView {...useCompanyLookup(props)} />
}
