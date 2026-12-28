/**
 * The Licence Desk window's state and its calls (docs/04_TRD.md §12.9): which
 * page is open, what is typed into each action's fields, the last result of
 * each, the folder's status and the list. The views (DeskView and its two
 * panels) are presenters: they take this model as props and call back.
 *
 * A secret (the passphrase, the HMRC secret) lives here only while it is
 * being typed: it is cleared as soon as its action is sent, whatever the
 * result, and whenever another page is opened.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ACTIONS, type Action, type ActionId, type DeskStatus, type LicenceList, type LicenceRow, type RunRequest, type RunResult } from '../../contract'
import { desk } from './desk'

/** The list of licences, or one action's form. */
export type PageId = 'licences' | ActionId

export type Values = Readonly<Record<string, string | boolean>>

export interface Secrets {
  passphrase: string
  passphraseAgain: string
  hmrcSecret: string
  hmrcSecretAgain: string
}

export type SecretName = keyof Secrets

const NO_SECRETS: Secrets = { passphrase: '', passphraseAgain: '', hmrcSecret: '', hmrcSecretAgain: '' }
const UNREACHABLE = 'The Licence Desk couldn’t reach its own main process. Close it and open it again.'

export interface DeskModel {
  /** Null until the folder has been read. */
  status: DeskStatus | null
  list: LicenceList | null
  page: PageId
  /** The open page's action; null on the list. */
  action: Action | null
  values: Values
  secrets: Secrets
  /** The open action's last result. */
  result: RunResult | null
  busy: boolean
  filter: string
  /** What was last copied from the open result. */
  copied: 'message' | 'key' | null
  open(page: PageId): void
  setValue(name: string, value: string | boolean): void
  setSecret(name: SecretName, value: string): void
  submit(): void
  setFilter(text: string): void
  copy(what: 'message' | 'key'): void
  /** Opens an action with the row's licence number filled in. */
  openFor(page: 'renew' | 'show' | 'withdraw', row: LicenceRow): void
  chooseFolder(): void
  openFolder(): void
}

/** The row's number as the tool will take it: with its signing key in front when another key has issued the same number. */
export function numberOf(row: LicenceRow, rows: readonly LicenceRow[]): string {
  const issued = (r: LicenceRow): boolean => r.kind === 'licence' || r.kind === 'clock-reset'
  const clash = rows.some((other) => issued(other) && other.serial === row.serial && other.keyId !== row.keyId)
  return clash ? `${row.keyId}/${row.serial}` : String(row.serial)
}

function requestFor(action: Action, values: Values, secrets: Secrets): RunRequest {
  const request: RunRequest = { action: action.id, values }
  if (action.secret === 'none') return request
  const withPassphrase = { ...request, passphrase: secrets.passphrase }
  if (action.secret === 'new-passphrase') return { ...withPassphrase, passphraseAgain: secrets.passphraseAgain }
  if (action.secret === 'passphrase') return withPassphrase
  return { ...withPassphrase, hmrcSecret: secrets.hmrcSecret, hmrcSecretAgain: secrets.hmrcSecretAgain }
}

export function useDesk(): DeskModel {
  const [status, setStatus] = useState<DeskStatus | null>(null)
  const [list, setList] = useState<LicenceList | null>(null)
  const [page, setPage] = useState<PageId>('licences')
  const [values, setValues] = useState<Partial<Record<ActionId, Values>>>({})
  const [results, setResults] = useState<Partial<Record<ActionId, RunResult>>>({})
  const [secrets, setSecrets] = useState<Secrets>(NO_SECRETS)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState<'message' | 'key' | null>(null)

  const action = useMemo(() => ACTIONS.find((a) => a.id === page) ?? null, [page])

  /** Reads the folder again: its status and the list. */
  const read = useCallback(async (): Promise<DeskStatus> => {
    const [nextStatus, nextList] = await Promise.all([desk().status(), desk().licences()])
    setStatus(nextStatus)
    setList(nextList)
    return nextStatus
  }, [])

  // On opening: read the folder, and with no signing key in it start on the page that makes one.
  useEffect(() => {
    let current = true
    Promise.all([desk().status(), desk().licences()]).then(
      ([first, firstList]) => {
        if (!current) return
        setStatus(first)
        setList(firstList)
        if (!first.signingKeys.length) setPage('setup')
      },
      () => undefined
    )
    return () => {
      current = false
    }
  }, [])

  const open = useCallback((next: PageId) => {
    setPage(next)
    setSecrets(NO_SECRETS)
    setCopied(null)
  }, [])

  const setValue = useCallback(
    (name: string, value: string | boolean) => {
      if (page === 'licences') return
      setValues((all) => ({ ...all, [page]: { ...all[page], [name]: value } }))
    },
    [page]
  )

  const setSecret = useCallback((name: SecretName, value: string) => setSecrets((all) => ({ ...all, [name]: value })), [])

  const submit = useCallback(() => {
    if (!action || busy) return
    const request = requestFor(action, values[action.id] ?? {}, secrets)
    setBusy(true)
    setSecrets(NO_SECRETS)
    setCopied(null)
    const sent: Promise<RunResult | null> = action.id === 'trust-file' ? desk().saveTrustFile() : desk().run(request)
    sent
      .catch((): RunResult => ({ ok: false, error: UNREACHABLE }))
      .then(async (result) => {
        // Null: the save dialog was closed without choosing a place.
        if (result) {
          setResults((all) => ({ ...all, [action.id]: result }))
          if (result.ok && action.changes) {
            setValues((all) => ({ ...all, [action.id]: {} }))
            await read().catch(() => undefined)
          }
        }
        setBusy(false)
      })
  }, [action, busy, values, secrets, read])

  const copy = useCallback(
    (what: 'message' | 'key') => {
      const result = action ? results[action.id] : undefined
      const text = result?.ok ? result[what] : null
      if (!text) return
      void desk()
        .copy(text)
        .then(() => setCopied(what))
    },
    [action, results]
  )

  const openFor = useCallback(
    (next: 'renew' | 'show' | 'withdraw', row: LicenceRow) => {
      const rows = list?.ok ? list.rows : []
      setValues((all) => ({ ...all, [next]: { serial: numberOf(row, rows) } }))
      setResults((all) => ({ ...all, [next]: undefined }))
      open(next)
    },
    [list, open]
  )

  const chooseFolder = useCallback(() => {
    void desk()
      .chooseFolder()
      .then(async (chosen) => {
        if (!chosen) return
        // Another folder is another register: nothing typed or shown for the old one stays.
        setValues({})
        setResults({})
        const next = await read()
        open(next.signingKeys.length ? 'licences' : 'setup')
      })
  }, [read, open])

  const openFolder = useCallback(() => void desk().openFolder(), [])

  return {
    status,
    list,
    page,
    action,
    values: action ? (values[action.id] ?? {}) : {},
    secrets,
    result: action ? (results[action.id] ?? null) : null,
    busy,
    filter,
    copied,
    open,
    setValue,
    setSecret,
    submit,
    setFilter,
    copy,
    openFor,
    chooseFolder,
    openFolder
  }
}
