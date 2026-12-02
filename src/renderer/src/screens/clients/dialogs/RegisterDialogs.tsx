/**
 * The dialogs behind the Registers tab, one file each, re-exported here so
 * importers are unchanged: the PAYE scheme and tax year dialogs in
 * PayrollDialogs.tsx, the workplace pension dialog in PensionDialog.tsx, the
 * Self Assessment registration dialog in SaDialog.tsx, the source of income
 * dialog in IncomeSourceDialog.tsx, the link dialog in LinkDialog.tsx, the
 * other-name dialog in OtherNameDialog.tsx and the partner, member and
 * trustee dialog in MemberDialog.tsx. Their saves and removals go through
 * useRegisterDialog.ts.
 */
export { IncomeSourceDialog } from './IncomeSourceDialog'
export { LinkDialog } from './LinkDialog'
export { MemberDialog } from './MemberDialog'
export { OtherNameDialog } from './OtherNameDialog'
export { PayrollSchemeDialog, PayrollYearDialog } from './PayrollDialogs'
export { PensionDialog } from './PensionDialog'
export { SaDialog } from './SaDialog'
