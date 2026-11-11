/**
 * Before a client edit is saved: when it changes what HMRC's identity rests
 * on (the VAT number, the name, the trading name or the VAT registration
 * date), the edited values are checked against the practice's data again
 * (`hmrcSync.checkIdentityChange`; OD-78, the owner's addition of 10 Nov
 * 2026; 07 §27.1, §28). The hook holds the call and its state; the dialog
 * draws the answer and asks. The check never blocks a save: a check that
 * can't be made is an answer too.
 */
import { useCallback, useState } from 'react'
import type { Client, ClientInput } from '@shared/contracts/clients'
import type { HmrcIdentityChangeCheck } from '@shared/contracts/hmrc'
import { call, errorMessage } from '@renderer/lib/api'

/** The four fields HMRC's identity rests on. */
const IDENTITY_FIELDS = ['vatNumber', 'name', 'tradingName', 'vatRegisteredOn'] as const satisfies ReadonlyArray<keyof ClientInput>

export type IdentityRecheck =
  /** None of the four fields changed, or the check has nothing to report: save. */
  | { kind: 'clear' }
  /** A warning or a possible match: ask before saving. */
  | { kind: 'ask'; check: HmrcIdentityChangeCheck }
  /** The check couldn't be made: say so, and let the person save. */
  | { kind: 'failed'; message: string }

/** Whether the values about to be saved change any of the four fields. */
export function changesIdentity(values: ClientInput): boolean {
  return IDENTITY_FIELDS.some((field) => field in values)
}

const hasSomethingToReport = (check: HmrcIdentityChangeCheck): boolean => check.warning !== null || check.possibleMatches.length > 0 || check.otherPossibleMatches > 0

export function useIdentityRecheck(client: Client): { checking: boolean; recheck: (values: ClientInput) => Promise<IdentityRecheck> } {
  const [checking, setChecking] = useState(false)
  const recheck = useCallback(
    async (values: ClientInput): Promise<IdentityRecheck> => {
      if (!changesIdentity(values)) return { kind: 'clear' }
      setChecking(true)
      try {
        // Each field as it will stand once saved: the edited value, or the stored one when it isn't changing.
        const check = await call('hmrcSync.checkIdentityChange', {
          clientId: client.id,
          vatNumber: 'vatNumber' in values ? (values.vatNumber ?? null) : client.vatNumber,
          name: values.name ?? client.name,
          tradingName: 'tradingName' in values ? (values.tradingName ?? null) : client.tradingName,
          vatRegisteredOn: 'vatRegisteredOn' in values ? (values.vatRegisteredOn ?? null) : client.vatRegisteredOn
        })
        return hasSomethingToReport(check) ? { kind: 'ask', check } : { kind: 'clear' }
      } catch (e) {
        return { kind: 'failed', message: errorMessage(e) }
      } finally {
        setChecking(false)
      }
    },
    [client.id, client.name, client.tradingName, client.vatNumber, client.vatRegisteredOn]
  )
  return { checking, recheck }
}
