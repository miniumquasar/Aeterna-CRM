import { describe, expect, it } from 'vitest'
import { normaliseTaxYear } from '@shared/contracts/clients'
import { linkKindProblem, otherClientProblem, payeReferenceProblem, taxYearProblem, validateLinkInput } from '@shared/domain/registers'

describe('the shared register rules', () => {
  it('wants a PAYE scheme to have its employer PAYE reference, in the sentence main has always used', () => {
    const missing = { field: 'payeReference', message: 'Enter the employer PAYE reference, like 123/AB45678.' }
    expect(payeReferenceProblem(null)).toEqual(missing)
    expect(payeReferenceProblem(undefined)).toEqual(missing)
    expect(payeReferenceProblem('')).toEqual(missing)
    expect(payeReferenceProblem('   ')).toEqual(missing)
    expect(payeReferenceProblem('123/AB45678')).toBeNull()
    // A reference that fails its check is kept as entered, never refused here.
    expect(payeReferenceProblem('not a reference')).toBeNull()
  })

  it('wants a year line to have a tax year, once it has been read', () => {
    const missing = { field: 'taxYear', message: 'Enter the tax year, like 2025-26.' }
    expect(taxYearProblem(null)).toEqual(missing)
    expect(taxYearProblem(undefined)).toEqual(missing)
    expect(taxYearProblem('')).toEqual(missing)
    expect(taxYearProblem('2025-26')).toBeNull()
    expect(taxYearProblem(normaliseTaxYear('2025/26'))).toBeNull()
    expect(taxYearProblem(normaliseTaxYear('not a year'))).toEqual(missing)
  })

  it('wants a link to name the other client and how they are linked', () => {
    expect(otherClientProblem(null)).toEqual({ field: 'otherClientId', message: 'Choose the other client.' })
    expect(otherClientProblem(undefined)).toEqual({ field: 'otherClientId', message: 'Choose the other client.' })
    expect(otherClientProblem(7)).toBeNull()
    expect(linkKindProblem(null)).toEqual({ field: 'kind', message: 'Choose how they are linked.' })
    expect(linkKindProblem(undefined)).toEqual({ field: 'kind', message: 'Choose how they are linked.' })
    expect(linkKindProblem('')).toEqual({ field: 'kind', message: 'Choose how they are linked.' })
    expect(linkKindProblem('director_of')).toBeNull()
  })

  it('lists every problem with a link, in the order main finds them', () => {
    expect(validateLinkInput({ otherClientId: 7, kind: 'director_of' })).toEqual([])
    expect(validateLinkInput({})).toEqual([
      { field: 'otherClientId', message: 'Choose the other client.' },
      { field: 'kind', message: 'Choose how they are linked.' }
    ])
    expect(validateLinkInput({ otherClientId: 7, kind: null })).toEqual([{ field: 'kind', message: 'Choose how they are linked.' }])
  })
})
