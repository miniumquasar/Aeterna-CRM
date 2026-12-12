/**
 * Settings → Backups → *Remove AETERNA from this Mac* (block 9I, P9.73s;
 * M-187), drawn: what is deleted, what stays and what only the person can
 * remove, and **Remove from this Mac…**, which opens a dialog asking for the
 * password and a typed REMOVE. Once main has started, the dialog shows its
 * answer (each path going, each backup folder kept, what is left) and that
 * the app is closing. While AETERNA CRM is read-only the button is off.
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): every call and
 * all the state sit in useRemoveMac.ts, and BackupsSection.tsx decides when
 * it is shown (partners on a Mac).
 */
import { Trash2 } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, FormProblem, GlassButton, GlassModal, TextInput } from '@renderer/components/ui'
import { REMOVE_WORD, type RemoveMacReady } from './useRemoveMac'

export type RemoveMacBlockViewProps = Omit<RemoveMacReady, 'state'> & { state?: 'ready' }

function List({ title, items, testId }: { title: string; items: readonly string[]; testId: string }): JSX.Element | null {
  if (!items.length) return null
  return (
    <div>
      <p className="font-semibold text-fg">{title}</p>
      <ul className="mt-1 list-disc pl-5" data-testid={testId}>
        {items.map((item) => (
          <li key={item} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Answer({ result }: { result: NonNullable<RemoveMacBlockViewProps['result']> }): JSX.Element {
  return (
    <div className="flex flex-col gap-3" data-testid="remove-mac-result">
      <p>{PRODUCT_NAME} is closing and removing these. It quits by itself when it has finished.</p>
      <List title="Being removed" items={result.removing} testId="remove-mac-result-removing" />
      <List title="Kept" items={result.kept} testId="remove-mac-result-kept" />
      <List title="Left for you to remove" items={result.leftForYou} testId="remove-mac-result-left" />
    </div>
  )
}

export function RemoveMacBlockView(props: RemoveMacBlockViewProps): JSX.Element {
  const { result } = props
  return (
    <section aria-labelledby="backups-remove-mac" className="hairline border-t pt-6" data-testid="remove-mac-block">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="backups-remove-mac" className="font-display text-[15px] font-semibold text-fg">
            Remove {PRODUCT_NAME} from this Mac
          </h3>
          <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">
            A Mac has no uninstaller. This deletes the practice’s data from this Mac once a backup from the last hour is recorded. It can’t be undone.
          </p>
        </div>
        <GlassButton size="sm" variant="danger" icon={Trash2} disabled={props.readOnly} onClick={props.openDialog} data-testid="remove-mac-open">
          Remove from this Mac…
        </GlassButton>
      </div>
      <div className="glass-sunken flex flex-col gap-3 rounded-xl px-4 py-3 text-[13px] leading-5 text-fg-muted">
        <List title="Deleted" items={props.removedItems} testId="remove-mac-removed" />
        <List title="Kept" items={props.keptItems} testId="remove-mac-kept" />
        <List title="Only you can remove" items={props.leftForYouItems} testId="remove-mac-left" />
        {props.readOnlyReason && <p>{props.readOnlyReason}</p>}
      </div>
      <GlassModal
        open={props.open}
        onClose={props.closeDialog}
        role="alertdialog"
        title={`Remove ${PRODUCT_NAME} from this Mac`}
        description={result ? undefined : `Enter your password and type ${REMOVE_WORD} to confirm. The practice’s data on this Mac is deleted and the app quits.`}
        hideCloseButton={props.removing || result !== null}
        closeOnBackdrop={false}
        onSubmit={(e) => {
          e.preventDefault()
          props.remove()
        }}
        footer={
          result ? null : (
            <>
              <GlassButton variant="ghost" onClick={props.closeDialog} disabled={props.removing}>
                Cancel
              </GlassButton>
              <GlassButton type="submit" variant="danger" icon={Trash2} disabled={!props.canRemove} loading={props.removing} data-testid="remove-mac-confirm">
                Remove from this Mac
              </GlassButton>
            </>
          )
        }
      >
        {result ? (
          <Answer result={result} />
        ) : (
          <div className="flex flex-col gap-4">
            <PasswordField label="Your password" value={props.password} onChange={props.setPassword} autoComplete="current-password" required testId="remove-mac-password" />
            <Field label={`Type ${REMOVE_WORD} to confirm`} required>
              <TextInput value={props.confirmText} onChange={(e) => props.setConfirmText(e.target.value)} autoComplete="off" spellCheck={false} data-testid="remove-mac-word" />
            </Field>
            {props.error && (
              <div data-testid="remove-mac-error">
                <FormProblem message={props.error} spaced={false} />
              </div>
            )}
          </div>
        )}
      </GlassModal>
    </section>
  )
}
