/**
 * The Licence Desk's frame (docs/04_TRD.md §12.9): its name, the licensing
 * folder with Change folder… and Open folder, whether a signing key is there,
 * the list of pages, and the open page (the list of licences, or one action's
 * form). A presenter: App.tsx hands it useDesk()'s model, spelled out here as
 * props because a presenter imports no hook.
 */
import { ACTIONS, type Action, type ActionId, type DeskStatus, type LicenceList, type LicenceRow, type RunResult } from '../../contract'
import { ActionFormView, type ActionFormProps } from './ActionFormView'
import { LicencesView } from './LicencesView'

type PageId = 'licences' | ActionId

export interface DeskViewProps {
  /** Null until the folder has been read. */
  status: DeskStatus | null
  list: LicenceList | null
  page: PageId
  action: Action | null
  values: ActionFormProps['values']
  secrets: ActionFormProps['secrets']
  result: RunResult | null
  busy: boolean
  filter: string
  copied: 'message' | 'key' | null
  open(page: PageId): void
  setValue: ActionFormProps['onValue']
  setSecret: ActionFormProps['onSecret']
  submit(): void
  setFilter(text: string): void
  copy: ActionFormProps['onCopy']
  openFor(page: 'renew' | 'show' | 'withdraw', row: LicenceRow): void
  chooseFolder(): void
  openFolder(): void
}

/** What the folder holds to sign with, in words. */
export function signingKeyLine(keys: readonly number[]): string {
  if (!keys.length) return 'No signing key in this folder yet. Create one before issuing anything.'
  if (keys.length === 1) return `Signing key ${keys[0]}.`
  return `Signing keys ${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}. New keys are signed with ${keys.at(-1)}.`
}

const PAGES: ReadonlyArray<{ id: PageId; name: string }> = [{ id: 'licences', name: 'Licences' }, ...ACTIONS.map((a) => ({ id: a.id, name: a.nav }))]

export function DeskView(props: DeskViewProps): JSX.Element {
  const { status, page, action } = props
  return (
    <div className="desk">
      <header className="bar">
        <p className="name">AETERNA Licence Desk</p>
        {status ? (
          <>
            <div className="folder">
              <span className="folder-label" id="folder-label">
                Licensing folder
              </span>
              <code className="path" aria-labelledby="folder-label">
                {status.home}
              </code>
              <button type="button" className="button small" onClick={props.chooseFolder}>
                Change folder…
              </button>
              <button type="button" className="button small" onClick={props.openFolder}>
                Open folder
              </button>
            </div>
            <p className={status.signingKeys.length ? 'keys' : 'keys warn'}>{signingKeyLine(status.signingKeys)}</p>
            {status.register.ok ? null : (
              <p className="keys warn" role="alert">
                The register in this folder can’t be trusted, so nothing can be issued from it.
              </p>
            )}
          </>
        ) : (
          <p className="keys">Reading the licensing folder…</p>
        )}
      </header>
      <nav className="pages" aria-label="Pages">
        <ul>
          {PAGES.map((item) => (
            <li key={item.id} className={item.id === 'setup' ? 'apart' : undefined}>
              <button type="button" aria-current={item.id === page ? 'page' : undefined} onClick={() => props.open(item.id)}>
                {item.name}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <main>
        {action ? (
          <ActionFormView
            action={action}
            values={props.values}
            secrets={props.secrets}
            result={props.result}
            busy={props.busy}
            copied={props.copied}
            onValue={props.setValue}
            onSecret={props.setSecret}
            onSubmit={props.submit}
            onCopy={props.copy}
          />
        ) : (
          <LicencesView
            list={props.list}
            filter={props.filter}
            onFilter={props.setFilter}
            onRenew={(row) => props.openFor('renew', row)}
            onShow={(row) => props.openFor('show', row)}
            onWithdraw={(row) => props.openFor('withdraw', row)}
            onNew={() => props.open('issue')}
          />
        )}
      </main>
      <footer className="foot">{status ? `Version ${status.version}. ` : ''}For Bitopi only: this tool is never given to a firm.</footer>
    </div>
  )
}
