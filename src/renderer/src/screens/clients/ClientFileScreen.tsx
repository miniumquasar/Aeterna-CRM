/**
 * The client file: the client's header — name, code, type, status, who
 * looks after them and their partner, the key references with copy buttons
 * (sealed ones masked until shown) and quick actions — then the tabs every
 * domain fills (clientFileTabs.ts). A client that isn't there, or isn't the
 * person's, says so calmly; the tabs stay, each saying the same. With no
 * client in the route, an empty state points to the client list and Go to….
 * The route's
 * `edit` param opens the edit dialog at that group on arrival (the HMRC
 * tab's **Open the client's details** sends `edit: 'references'`, where the
 * VAT number is); closing the dialog takes the param out of the route.
 */
import { Suspense, useState } from 'react'
import { ArrowLeft, FolderOpen, FolderSearch, ListPlus, Mail, Pencil, Phone, TriangleAlert, UserCog } from 'lucide-react'
import type { Client } from '@shared/contracts/clients'
import { CLIENT_TYPE_LABELS, hasCompanyRecord, isPerson } from '@shared/domain/clients'
import { companyStatusLabel, companyStatusNeedsLook } from '@shared/domain/client-status'
import { formatAccountsOfficeReference, formatUtr, formatVatNumber } from '@shared/domain/references'
import { roleAtLeast } from '@shared/domain/roles'
import { EmptyState, GlassBadge, GlassButton, GlassPanel, Loading, PageHeader, Skeleton, Tabs } from '@renderer/components/ui'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ApiCallError, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import type { ScreenProps } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { CLIENT_FILE_TABS } from './clientFileTabs'
import { ClientEditDialog } from './ClientEditDialog'
import { KeyReference, PersonChip, SealedReference, StatusBadge } from './kit/ui'

type EditAt = 'details' | 'references' | 'contact' | 'practice'
const EDIT_AT: readonly EditAt[] = ['details', 'references', 'contact', 'practice']

export default function ClientFileScreen({ params }: ScreenProps): JSX.Element {
  const actor = useActor()
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const tabs = CLIENT_FILE_TABS.filter((t) => roleAtLeast(actor?.role, t.minRole))
  const current = tabs.find((t) => t.id === params.tab) ?? tabs[0]
  const client = useApiQuery('clients.get', { id: clientId ?? 0 }, { enabled: clientId !== null })
  const [editing, setEditing] = useState<EditAt | null>(null)
  const readOnly = useReadOnly().readOnly
  // The route can ask for the edit dialog; while read-only it gets what Edit gives, which is nothing.
  const asked = readOnly ? null : (EDIT_AT.find((g) => g === params.edit) ?? null)
  const openAt = editing ?? asked
  const closeEdit = (): void => {
    setEditing(null)
    if (params.edit === undefined) return
    // Out of the route, replaced, so Back doesn't reopen the dialog.
    const { edit: _edit, ...rest } = params
    navigate('clientFile', rest, { replace: true })
  }
  const back = (
    <GlassButton variant="ghost" icon={ArrowLeft} onClick={() => navigate('clients')}>
      All clients
    </GlassButton>
  )

  if (clientId === null) {
    return (
      <>
        <PageHeader title="Client file" icon={FolderOpen} actions={back} />
        <EmptyState
          icon={FolderSearch}
          title="No client chosen"
          body="Open a client from the client list, or find one with Go to… (Ctrl+K)."
          action={
            <GlassButton variant="primary" onClick={() => navigate('clients')}>
              Open the client list
            </GlassButton>
          }
        />
      </>
    )
  }
  // No tab is open while the person signed in is still being read (or has just signed out).
  if (!current) {
    return (
      <>
        <PageHeader title="Client file" icon={FolderOpen} actions={back} />
        <Loading />
      </>
    )
  }

  const c = client.data
  const problem = client.error instanceof ApiCallError ? client.error.code : client.isError ? 'other' : null
  const Tab = current.component

  let header: JSX.Element
  if (c) {
    header = (
      <PageHeader
        title={c.name}
        eyebrow={`${c.code} · ${CLIENT_TYPE_LABELS[c.type]}`}
        subtitle={c.tradingName ? `Trading as ${c.tradingName}` : undefined}
        icon={FolderOpen}
        actions={
          <>
            {back}
            <GlassButton icon={Mail} onClick={() => navigate('communications', { clientId: c.id, compose: 'email' })}>
              Email
            </GlassButton>
            <GlassButton icon={Phone} onClick={() => navigate('communications', { clientId: c.id, log: 'call' })}>
              Log a call
            </GlassButton>
            <GlassButton icon={ListPlus} onClick={() => navigate('tasks', { clientId: c.id, new: 'task' })}>
              New task
            </GlassButton>
            <WriteButton variant="primary" icon={Pencil} onClick={() => setEditing('details')} data-testid="client-edit">
              Edit
            </WriteButton>
          </>
        }
      >
        <ClientHeader client={c} onAssign={() => setEditing('practice')} onReferences={() => setEditing('references')} />
      </PageHeader>
    )
  } else if (problem) {
    header = (
      <PageHeader
        title={problem === 'not_found' ? 'Client not found' : problem === 'forbidden' ? 'Not one of your clients' : 'Client file'}
        subtitle={problem === 'not_found' ? 'This client isn’t in the practice: it may have been deleted.' : problem === 'forbidden' ? 'A manager or a partner can give it to you.' : 'The client couldn’t be read just now.'}
        icon={FolderOpen}
        actions={back}
      />
    )
  } else {
    header = (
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

  return (
    <>
      {header}
      <Tabs
        label="Client file"
        tabs={tabs.map((t) => ({ id: t.id, label: t.title, icon: t.icon }))}
        value={current.id}
        onChange={(id) => navigate('clientFile', { clientId, tab: id }, { replace: true })}
      >
        <Suspense fallback={<Loading />}>
          <Tab clientId={clientId} />
        </Suspense>
      </Tabs>
      {openAt && c && <ClientEditDialog client={c} startAt={openAt} onClose={closeEdit} />}
    </>
  )
}

function ClientHeader({ client: c, onAssign, onReferences }: { client: Client; onAssign: () => void; onReferences: () => void }): JSX.Element {
  const notes = Object.keys(c.referenceNotes).length
  const company = hasCompanyRecord(c.type)
  const person = isPerson(c.type)
  const ch = companyStatusNeedsLook(c.companyStatus) ? companyStatusLabel(c.companyStatus) : null
  return (
    <GlassPanel padding="sm" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <span className="flex items-center gap-2">
          <StatusBadge status={c.status} />
          {c.noLonger === 'Dissolved' && c.status !== 'dissolved' && <GlassBadge tone="neutral">Dissolved at Companies House</GlassBadge>}
          {ch && !c.noLonger && (
            <GlassBadge tone="warning" icon={TriangleAlert}>
              Companies House: {ch}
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
          <WriteButton size="sm" variant="ghost" icon={UserCog} onClick={onAssign} data-print="hide">
            Assign
          </WriteButton>
        )}
        {notes > 0 && (
          <GlassButton size="sm" variant="ghost" icon={TriangleAlert} onClick={onReferences} className="text-warning" data-print="hide">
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
      {!c.companyNumber && !c.utr && !c.ctUtr && !c.vatNumber && !c.payeRef && !c.accountsOfficeRef && !c.charityNumber && !person && !c.nino.set && (
        <p className="-mt-2 flex items-center gap-2 text-[13px] text-fg-muted">
          No references held yet.
          <WriteButton size="sm" variant="ghost" onClick={onReferences} data-print="hide">
            Add them
          </WriteButton>
        </p>
      )}
    </GlassPanel>
  )
}
