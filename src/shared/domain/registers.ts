/**
 * The rules a client register's values must keep, in one place for both
 * processes: main checks them before it saves a PAYE scheme, a scheme's tax
 * year or a link between clients (src/main/records/clients/registers.ts), and
 * the register dialogs check them before they send anything, so the two give
 * the same sentence for the same mistake. Each check returns a problem naming
 * the field it is about, as the main process reports it, or null. Owned by
 * the clients domain.
 *
 *   payeReferenceProblem(value)          a PAYE scheme with no employer PAYE reference
 *   taxYearProblem(year)                 a scheme's year line with no tax year
 *   otherClientProblem(otherClientId)    a link with no other client chosen
 *   linkKindProblem(kind)                a link with no kind chosen
 *   validateLinkInput({ otherClientId, kind })   every problem with a link, in the order main finds them
 *
 * Checks of what was sent (text that isn't text, a reference too long to
 * keep, a tax year typed in a shape it can't be read from) stay in main's
 * input helpers: a screen never sends those. A tax year is checked once it
 * has been read with normaliseTaxYear() (src/shared/contracts/clients.ts).
 */

/** One thing wrong with a register's values: the field it is about ('payeReference', 'taxYear', 'kind') and the sentence to show. */
export interface RegisterProblem {
  field: string
  message: string
}

/** A PAYE scheme with no employer PAYE reference, or only spaces for one. */
export function payeReferenceProblem(value: string | null | undefined): RegisterProblem | null {
  if (!value || value.trim() === '') return { field: 'payeReference', message: 'Enter the employer PAYE reference, like 123/AB45678.' }
  return null
}

/** A scheme's year line with no tax year: `year` is the tax year as normaliseTaxYear() read it, null when it couldn't. */
export function taxYearProblem(year: string | null | undefined): RegisterProblem | null {
  if (!year) return { field: 'taxYear', message: 'Enter the tax year, like 2025-26.' }
  return null
}

/** A link with no other client chosen. */
export function otherClientProblem(otherClientId: number | null | undefined): RegisterProblem | null {
  if (otherClientId === null || otherClientId === undefined) return { field: 'otherClientId', message: 'Choose the other client.' }
  return null
}

/** A link with no kind chosen. */
export function linkKindProblem(kind: string | null | undefined): RegisterProblem | null {
  if (!kind) return { field: 'kind', message: 'Choose how they are linked.' }
  return null
}

/** Every problem with a link's values, in the order main finds them: the other client, then how they are linked. */
export function validateLinkInput(values: { otherClientId?: number | null; kind?: string | null }): RegisterProblem[] {
  return [otherClientProblem(values.otherClientId), linkKindProblem(values.kind)].filter((p): p is RegisterProblem => p !== null)
}
