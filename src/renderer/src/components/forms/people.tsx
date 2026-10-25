import { useEffect, useMemo, useState } from 'react'
import type { Client } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { Field, inputClass } from '@renderer/screens/crm/references/ui'
import type { ClientOption } from './ClientCombobox'

/**
 * The people work can be given to: everyone with an account, for partners and
 * managers (who assign work); staff choose between themselves and nobody.
 */
export function usePeople(): string[] {
  const me = useAuthStore((s) => s.user)
  const [names, setNames] = useState<string[] | null>(null)
  useEffect(() => {
    let live = true
    window.api
      .getAssignableUsers()
      .then((list) => live && setNames(list.map((p) => p.name)))
      .catch(() => live && setNames([]))
    return () => {
      live = false
    }
  }, [])
  return useMemo(() => (names && names.length ? names : me ? [me.name] : []), [names, me])
}

/** The clients this person may work on, for the client pickers. */
export function useClientOptions(): { clients: ClientOption[]; all: Client[]; loading: boolean } {
  const [all, setAll] = useState<Client[] | null>(null)
  useEffect(() => {
    let live = true
    window.api
      .getClients()
      .then((list) => live && setAll(list))
      .catch(() => live && setAll([]))
    return () => {
      live = false
    }
  }, [])
  const clients = useMemo(
    () => (all ?? []).map((c) => ({
      id: c.id, ref: c.ref, client_name: c.client_name, business_name: c.business_name, reg_no: c.reg_no, other_names: c.other_names ?? null,
      status: c.status, company_status: c.company_status
    })),
    [all]
  )
  return { clients, all: all ?? [], loading: all === null }
}

/**
 * Who something is with: nobody, or one of `people`. A name kept from before
 * that has no account here stays choosable, marked as such, so opening and
 * saving a record never changes it by accident.
 */
export function PersonSelect({
  value,
  onChange,
  people,
  label = 'With',
  nobody = 'Nobody yet',
  hint,
  disabled = false,
  testid
}: {
  value: string | null
  onChange: (name: string | null) => void
  people: readonly string[]
  label?: string
  nobody?: string
  hint?: string
  disabled?: boolean
  testid?: string
}): JSX.Element {
  const match = people.find((p) => p.toLowerCase() === (value ?? '').trim().toLowerCase())
  return (
    <Field label={label} hint={hint}>
      <select className={inputClass} value={match ?? value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} data-testid={testid}>
        <option value="">{nobody}</option>
        {people.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
        {value && !match && <option value={value}>{value} (no account here)</option>}
      </select>
    </Field>
  )
}
