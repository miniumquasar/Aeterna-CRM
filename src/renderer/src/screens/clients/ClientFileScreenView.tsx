/**
 * The client file, drawn (03_UI_Spec §7.1, OD-2 strict): props in, callbacks
 * out; useClientFileScreen.ts holds the client, the tabs and the edit
 * dialog's group. Owned by the clients domain.
 *
 *  - NoClientChosenView: with no client in the route, the header and an
 *    empty state pointing to the client list and Go to….
 *  - ClientFileWaitingView: the header and Loading while no tab is open (the
 *    person signed in is still being read, or has just signed out).
 *  - ClientFileScreenView: the client's header — name, code, type, status,
 *    who looks after them and their partner, the key references with copy
 *    buttons (sealed ones masked until shown) and quick actions — or, when
 *    the client couldn't be read, the header saying why calmly, or a skeleton
 *    while it is read; then the tabs every domain fills (clientFileTabs.ts),
 *    and the edit dialog at the group it is open at.
 *
 * On a Mac the client file sits inside data-presenting-show (P9.74n, M-031),
 * so in presenting mode its own tables and lists stay readable while other
 * clients elsewhere are blurred; the wrapper is display: contents, so the
 * layout is the same. Off a Mac nothing wraps it.
 */
import { Suspense } from 'react'
import { ArrowLeft, FolderOpen, FolderSearch, ListPlus, Mail, Pencil, Phone, TriangleAlert, UserCog } from 'lucide-react'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { formatAccountsOfficeReference, formatUtr, formatVatNumber } from '@shared/domain/references'
import { EmptyState, GlassBadge, GlassButton, GlassPanel, Loading, PageHeader, Skeleton, Tabs } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { plural } from '@renderer/lib/format'
import { isMac } from '@renderer/lib/platform'
import type { ClientFileTab } from './clientFileTabs'
import { ClientEditDialog } from './ClientEditDialog'
import { KeyReference, PersonChip, SealedReference, StatusBadge } from './kit/ui'
import type { ClientFileProblem, ClientFileScreenState, ClientHeaderState } from './useClientFileScreen'

/** The header's title and line when the client couldn't be read. */
const PROBLEM_WORDS: Record<ClientFileProblem, { title: string; subtitle: string }> = {
  not_found: { title: 'Client not found', subtitle: 'This client isn’t in the practice: it may have been deleted.' },
  forbidden: { title: 'Not one of your clients', subtitle: 'A manager or a partner can give it to you.' },
  other: { title: 'Client file', subtitle: 'The client couldn’t be read just now.' }
}

/** All clients, in every header. */
function Back({ openClients }: { openClients: () => void }): JSX.Element {
  return (
    <GlassButton variant="ghost" icon={ArrowLeft} onClick={openClients}>
      All clients
    </GlassButton>
  )
}

/** No client in the route: the way to the client list. */
export function NoClientChosenView({ openClients }: { openClients: () => void }): JSX.Element {
  return (
    <>
      <PageHeader title="Client file" icon={FolderOpen} actions={<Back openClients={openClients} />} />
      <EmptyState
        icon={FolderSearch}
        title="No client chosen"
        body="Open a client from the client list, or find one with Go to… (Ctrl+K)."
        action={
          <GlassButton variant="primary" onClick={openClients}>
            Open the client list
          </GlassButton>
        }
      />
    </>
  )
}

/** No tab is open while the person signed in is still being read (or has just signed out). */
export function ClientFileWaitingView({ openClients }: { openClients: () => void }): JSX.Element {
  return (
    <>
      <PageHeader title="Client file" icon={FolderOpen} actions={<Back openClients={openClients} />} />
      <Loading />
    </>
  )
}

export type ClientFileScreenViewProps = ClientFileScreenState & {
  /** The client chosen in the route. */
  clientId: number
  /** The tab shown. */
  tab: ClientFileTab
}

export function ClientFileScreenView({ clientId, tab, tabs, chooseTab, header, problem, openClients, email, logCall, newTask, edit, editAt, closeEdit }: ClientFileScreenViewProps): JSX.Element {
  const back = <Back openClients={openClients} />
  const Tab = tab.component
  const c = header?.client

  let top: JSX.Element
  if (header && c) {
    top = (
      <PageHeader
        title={c.name}
        eyebrow={`${c.code} · ${CLIENT_TYPE_LABELS[c.type]}`}
        subtitle={c.tradingName ? `Trading as ${c.tradingName}` : undefined}
        icon={FolderOpen}
        actions={
          <>
            {back}
            <GlassButton icon={Mail} onClick={email}>
              Email
            </GlassButton>
            <GlassButton icon={Phone} onClick={logCall}>
              Log a call
            </GlassButton>
            <GlassButton icon={ListPlus} onClick={newTask}>
              New task
            </GlassButton>
            <WriteButton variant="primary" icon={Pencil} onClick={edit} data-testid="client-edit">
              Edit
            </WriteButton>
          </>
        }
      >
        <ClientHeaderView {...header} />
      </PageHeader>
    )
  } else if (problem) {
    top = <PageHeader title={PROBLEM_WORDS[problem].title} subtitle={PROBLEM_WORDS[problem].subtitle} icon={FolderOpen} actions={back} />
  } else {
    top = (
      <PageHeader
        title={
          <>
            <span className="sr-only">Opening the client file</span>
            <Skeleton width="14rem" height={26} className="mt-1" />
          </>
        }
        eyebrow="Client file"
        icon={FolderOpen}
        actions={back}
      >
        <GlassPanel padding="sm" className="flex flex-wrap gap-6" aria-hidden>
          <Skeleton width="8rem" />
          <Skeleton width="10rem" />
          <Skeleton width="9rem" />
        </GlassPanel>
      </PageHeader>
    )
  }

  const file = (
    <>
      {top}
      <Tabs label="Client file" tabs={tabs} value={tab.id} onChange={chooseTab}>
        <Suspense fallback={<Loading />}>
          <Tab clientId={clientId} />
        </Suspense>
      </Tabs>
      {editAt && c && <ClientEditDialog client={c} startAt={editAt} onClose={closeEdit} />}
    </>
  )
  // The client being presented stays readable in presenting mode (P9.74n): on a Mac only, and with no box of its own.
  return isMac() ? (
    <div className="contents" data-presenting-show="" data-testid="client-file-presented">
      {file}
    </div>
  ) : (
    file
  )
}

/** The client's status, who looks after them, their partner and the key references. */
function ClientHeaderView({ client: c, notes, company, person, dissolvedAtCompaniesHouse, companiesHouse, noReferences, assign, references }: ClientHeaderState): JSX.Element {
  return (
    <GlassPanel padding="sm" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <span className="flex items-center gap-2">
          <StatusBadge status={c.status} />
          {dissolvedAtCompaniesHouse && <GlassBadge tone="neutral">Dissolved at Companies House</GlassBadge>}
          {companiesHouse && (
            <GlassBadge tone="warning" icon={TriangleAlert}>
              Companies House: {companiesHouse}
            </GlassBadge>
          )}
        </span>
        <span className="flex items-center gap-2 text-fg-muted">
          Looked after by
          <span className="text-fg">
            <PersonChip person={c.assignedTo} fallback="nobody yet" />
          </span>
        </span>
        <span className="flex items-center gap-2 text-fg-muted">
          Partner
          <span className="text-fg">
            <PersonChip person={c.partner} fallback="not chosen" />
          </span>
        </span>
        {c.can.assign && (
          <WriteButton size="sm" variant="ghost" icon={UserCog} onClick={assign} data-print="hide">
            Assign
          </WriteButton>
        )}
        {notes > 0 && (
          <GlassButton size="sm" variant="ghost" icon={TriangleAlert} onClick={references} className="text-warning" data-print="hide">
            {plural(notes, 'reference')} to look at
          </GlassButton>
        )}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-6 gap-y-3">
        {c.companyNumber && <KeyReference label="Company number" value={c.companyNumber} note={c.referenceNotes.companyNumber} />}
        {c.utr && <KeyReference label={company ? 'UTR' : 'SA UTR'} value={c.utr} display={formatUtr(c.utr)} note={c.referenceNotes.utr} />}
        {c.ctUtr && <KeyReference label="CT UTR" value={c.ctUtr} display={formatUtr(c.ctUtr)} note={c.referenceNotes.ctUtr} />}
        {(person || c.nino.set) && <SealedReference label="NI number" set={c.nino.set} reveal={{ kind: 'client', id: c.id, field: 'nino' }} note={c.referenceNotes.nino} />}
        {c.vatNumber && <KeyReference label="VAT number" value={c.vatNumber} display={formatVatNumber(c.vatNumber)} note={c.referenceNotes.vatNumber} />}
        {c.payeRef && <KeyReference label="PAYE reference" value={c.payeRef} note={c.referenceNotes.payeRef} />}
        {c.accountsOfficeRef && <KeyReference label="Accounts Office" value={c.accountsOfficeRef} display={formatAccountsOfficeReference(c.accountsOfficeRef)} note={c.referenceNotes.accountsOfficeRef} />}
        {c.charityNumber && <KeyReference label="Charity number" value={c.charityNumber} note={c.referenceNotes.charityNumber} />}
        {company && c.chAuthCode.set && <SealedReference label="Auth code" set reveal={{ kind: 'client', id: c.id, field: 'chAuthCode' }} note={c.referenceNotes.chAuthCode} />}
      </dl>
      {noReferences && (
        <p className="-mt-2 flex items-center gap-2 text-[13px] text-fg-muted">
          No references held yet.
          <WriteButton size="sm" variant="ghost" onClick={references} data-print="hide">
            Add them
          </WriteButton>
        </p>
      )}
    </GlassPanel>
  )
}
