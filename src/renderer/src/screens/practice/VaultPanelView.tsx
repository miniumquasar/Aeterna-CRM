/**
 * Stored logins, the practice's own or a client's, drawn: the vault's state
 * with the unlock box, each login with its secrets (shown for 30 seconds
 * with the look recorded; a client's government sign-in asks whether the
 * client is present), its flags, and Store a login. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from the panel's props and useVaultPanel(). Owned by the references
 * domain.
 */
import { ExternalLink, KeyRound, Plus } from 'lucide-react'
import type { VaultEntry, VaultSecretInfo, VaultStatus } from '@shared/contracts/references'
import { Checkbox, GlassBadge, GlassButton, GlassCard, Reference, Tooltip } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatRelative } from '@renderer/lib/format'
import { CopyButton, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { LoginDialog } from './LoginDialog'
import { LoginFlagBadges, SecretReveal, VaultLine, VaultUnlock } from './kit'
import type { VaultPanelProps, VaultPanelState } from './useVaultPanel'

export type VaultPanelViewProps = VaultPanelProps & VaultPanelState

export function VaultPanelView({ owner, client, logins, vault, canManage, title = 'Stored logins', dialog, openLogin, closeLogin, clientPresent, setClientPresent, reveal, removeSecret }: VaultPanelViewProps): JSX.Element {
  const subtitle = owner === 'practice' ? 'The practice’s own portal logins. Secrets are sealed with the vault passphrase and every reveal is logged.' : 'Secrets are sealed with the vault passphrase. Every reveal is logged.'
  const add = canManage && vault.setUp && (
    <WriteButton size="sm" icon={Plus} onClick={() => openLogin(null)} data-testid="login-add" data-print="hide">
      Store a login
    </WriteButton>
  )

  return (
    <GlassCard title={title} subtitle={subtitle} actions={add} data-testid={`vault-panel-${owner}`}>
      <div className="flex flex-col gap-4">
        {vault.setUp && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <VaultLine status={vault} />
            {!vault.governmentSignIn.allowed && (
              <span className="text-xs text-fg-muted">Government sign-ins aren’t stored for this practice{vault.can.administer ? ' (Settings → Vault)' : ''}.</span>
            )}
          </div>
        )}
        {canManage && <VaultUnlock status={vault} compact />}
        {logins.length === 0 ? (
          <QuietEmpty
            icon={KeyRound}
            title={owner === 'practice' ? 'No logins stored for the practice' : `No logins stored for ${client?.name ?? 'this client'}`}
            body={
              !vault.setUp
                ? 'A partner sets the vault up once, with a passphrase, in Settings → Vault; logins can be stored after that.'
                : canManage
                  ? 'Store the portal logins the practice uses on the client’s behalf. A government sign-in needs the practice’s switch on and, for a client, their permission on record.'
                  : 'A partner or manager stores logins here.'
            }
          />
        ) : (
          <ul className="flex flex-col divide-y divide-[color:var(--hairline)]">
            {logins.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-fg">{entry.platform}</span>
                  {entry.kind === 'government_sign_in' && (
                    <GlassBadge tone="warning" size="sm">
                      Government sign-in
                    </GlassBadge>
                  )}
                  <LoginFlagBadges flags={entry.flags} />
                  {entry.url && (
                    <Tooltip content={entry.url} describe={false}>
                      <a href={entry.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
                        <ExternalLink size={12} aria-hidden />
                        Sign-in page
                      </a>
                    </Tooltip>
                  )}
                  {canManage && (
                    <GlassButton size="sm" variant="ghost" className="ml-auto" onClick={() => openLogin(entry)} data-print="hide">
                      Edit
                    </GlassButton>
                  )}
                </div>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted sm:pt-1.5">User ID</dt>
                  <dd className="flex min-w-0 items-center gap-1.5 text-sm text-fg">
                    {entry.loginId ? (
                      <>
                        <Reference className="truncate">{entry.loginId}</Reference>
                        <CopyButton value={entry.loginId} what="User ID" />
                      </>
                    ) : (
                      <span className="text-fg-subtle">Not held</span>
                    )}
                  </dd>
                  {entry.secrets.map((s) => (
                    <SecretRow key={s.id} entry={entry} secret={s} vault={vault} canManage={canManage} present={clientPresent(s)} onPresent={(on) => setClientPresent(s, on)} load={reveal(s)} onRemove={() => removeSecret(entry, s)} />
                  ))}
                  {entry.notes && (
                    <>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">Notes</dt>
                      <dd className="whitespace-pre-wrap text-[13px] leading-5 text-fg">{entry.notes}</dd>
                    </>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </div>
      {dialog && <LoginDialog owner={owner} client={client} entry={dialog.entry} vault={vault} onClose={closeLogin} />}
    </GlassCard>
  )
}

function SecretRow({
  entry,
  secret: s,
  vault,
  canManage,
  present,
  onPresent,
  load,
  onRemove
}: {
  entry: VaultEntry
  secret: VaultSecretInfo
  vault: VaultStatus
  canManage: boolean
  /** Client present is ticked for this secret. */
  present: boolean
  onPresent: (present: boolean) => void
  /** Loads the secret to show it; null when refused. */
  load: () => Promise<string | null>
  onRemove: () => void
}): JSX.Element {
  const governmentClient = entry.owner === 'client' && entry.kind === 'government_sign_in'
  const label = s.label ? `${s.fieldLabel} (${s.label})` : s.fieldLabel
  return (
    <>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted sm:pt-1.5">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-fg">
        {canManage ? (
          <SecretReveal what={s.fieldLabel} load={load} blocked={!vault.unlocked ? 'Unlock the vault to show' : !s.current ? 'Sealed under an earlier passphrase: enter it again' : null} />
        ) : (
          <span className="text-[13px] text-fg-muted">Partners and managers only</span>
        )}
        {governmentClient && canManage && vault.unlocked && <Checkbox checked={present} onChange={onPresent} label="Client present" />}
        {s.revealCount > 0 && (
          <span className="text-xs text-fg-subtle">
            Shown {s.revealCount === 1 ? 'once' : `${s.revealCount.toLocaleString('en-GB')} times`}
            {s.lastRevealedBy ? `, last by ${s.lastRevealedBy} ${formatRelative(s.lastRevealedAt)}` : ''}
          </span>
        )}
        {canManage && (
          <GlassButton size="sm" variant="ghost" className="text-fg-muted" onClick={onRemove} data-print="hide">
            Remove
          </GlassButton>
        )}
      </dd>
    </>
  )
}
