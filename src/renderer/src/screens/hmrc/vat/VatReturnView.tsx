/**
 * The VAT return dialog, drawn (07 §30.3; C9.15): choose the period by its
 * dates (a period whose return may already be with HMRC is shown but can't
 * be chosen), the nine boxes with their live checks, the review, the
 * client's approval, the agent declaration verbatim with its tick, the
 * password question, "Sending the return to HMRC…", HMRC's answer, and the
 * amending explanation (VAT Notice 700/45). Visual only (CLAUDE.md, State
 * Separation): everything it shows and does comes from useVatReturn();
 * VatReturnDialog.tsx joins the two. No period key is ever shown.
 */
import { ArrowLeft, Info, RefreshCw, Send } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Amount, Checkbox, DateInput, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, Loading, LoadProblem, MoneyInput, Select, TextInput } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import { VAT_BOXES, type VatBox } from '@shared/domain/hmrc/vat-return'
import {
  VAT_AMENDING_TEXT,
  VAT_APPROVAL_METHODS,
  VAT_BOX_LABELS,
  VAT_DERIVED_BOXES,
  VAT_ENTERED_BOXES,
  VAT_PERIOD_BLOCKED_TEXT,
  VAT_UNKNOWN_TEXT,
  vatBoxAllowsNegative,
  vatBoxName,
  type VatApprovalMethod,
  type VatReturnState,
  type VatReturnStep
} from './useVatReturn'

const STEP_DESCRIPTION: Partial<Record<VatReturnStep, string>> = {
  choose: 'Which VAT period the return is for. Only periods that have ended can be filed.',
  enter: 'The figures for the period. Boxes 3 and 5 are worked out; nothing is sent until the last step.',
  review: 'Check every box and the period before the client’s approval is recorded.',
  approval: 'When and how the client approved these figures. The declaration says they did.',
  declaration: 'Read the declaration to the end, then tick it.',
  confirm: 'Enter your password again to file the return.',
  amend: 'Returns can’t be changed once HMRC has them.'
}

const periodText = (start: string, end: string): string => `${formatDate(start)} to ${formatDate(end)}`

export function VatReturnView(s: VatReturnState): JSX.Element {
  const title = s.clientName ? `VAT return for ${s.clientName}` : 'VAT return'
  return (
    <GlassModal
      open
      onClose={s.close}
      title={title}
      description={STEP_DESCRIPTION[s.step]}
      size="lg"
      closeOnBackdrop={false}
      hideCloseButton={!s.closable}
      onSubmit={s.step === 'choose' || s.step === 'enter' || s.step === 'review' || s.step === 'approval' || s.step === 'declaration' ? () => s.next() : undefined}
      footer={<Footer s={s} />}
    >
      <div className="flex flex-col gap-4" data-testid="hmrc-vat-return" data-step={s.step}>
        {s.environment === 'sandbox' && (
          <div>
            <GlassBadge size="sm" tone="warning" dot>
              HMRC sandbox: nothing filed here reaches HMRC’s live service
            </GlassBadge>
          </div>
        )}
        {s.period && s.step !== 'choose' && s.step !== 'amend' && s.step !== 'unavailable' && (
          <p className="text-[13px] text-fg-muted" data-testid="hmrc-vat-return-period">
            Period {periodText(s.period.periodStart, s.period.periodEnd)} · due {formatDate(s.period.dueDate)}
            {s.override ? ' · sent while an earlier attempt isn’t settled' : ''}
          </p>
        )}
        <Body s={s} />
        {s.stepError && (
          <p className="text-[13px] text-danger" role="alert" data-testid="hmrc-vat-return-error">
            {s.stepError}
          </p>
        )}
      </div>
    </GlassModal>
  )
}

function Body({ s }: { s: VatReturnState }): JSX.Element {
  switch (s.step) {
    case 'loading':
      return <Loading label="Reading the client’s VAT periods…" />
    case 'problem':
      return <LoadProblem size="sm" title="The VAT return couldn’t be opened" error={s.problem} onRetry={s.retry} />
    case 'unavailable':
      return <p data-testid="hmrc-vat-return-unavailable">{s.unavailableReason}</p>
    case 'choose':
      return <Choose s={s} />
    case 'enter':
      return <Enter s={s} />
    case 'review':
      return <Review s={s} />
    case 'approval':
      return <Approval s={s} />
    case 'declaration':
      return <Declaration s={s} />
    case 'confirm':
      return <p>Waiting for your password. The return is sent once it is confirmed.</p>
    case 'submitting':
      return <Loading label="Sending the return to HMRC…" />
    case 'receipt':
    case 'refused':
    case 'unknown':
      return <Outcome s={s} />
    case 'amend':
      return <Amending />
  }
}

function Choose({ s }: { s: VatReturnState }): JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2" role="radiogroup" aria-label="VAT period">
        {s.periods.map((p) => (
          <li key={p.obligationId}>
            <GlassPanel padding="sm">
              <div className="flex flex-wrap items-center justify-between gap-3" data-testid={`hmrc-vat-return-period-${p.periodEnd}`} data-blocked={p.blocked || undefined}>
                <label className={`flex min-w-0 flex-1 items-start gap-3 ${p.blocked ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>
                  <input type="radio" name="vat-period" className="mt-1" checked={p.chosen} disabled={p.blocked} onChange={() => s.choosePeriod(p.obligationId)} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium text-fg">{periodText(p.periodStart, p.periodEnd)}</span>
                    <span className="text-[13px] text-fg-muted">Due {formatDate(p.dueDate)}</span>
                    {p.blocked && (
                      <span className="text-[13px] text-fg-muted">
                        {p.blockedMessage ?? VAT_PERIOD_BLOCKED_TEXT}
                        {p.graceEnds ? ` Until ${formatDate(p.graceEnds, 'long')} at the latest.` : ''}
                      </span>
                    )}
                  </span>
                </label>
                {p.blocked && (
                  <div className="flex flex-wrap gap-2">
                    {s.canCheck && (
                      <GlassButton size="sm" variant="ghost" icon={RefreshCw} loading={s.checkingPeriodId === p.obligationId} onClick={() => s.checkPeriod(p.obligationId)}>
                        Check with HMRC
                      </GlassButton>
                    )}
                    {p.canSendAnyway && (
                      <GlassButton size="sm" variant={p.chosen && s.override ? 'primary' : 'secondary'} onClick={() => s.sendAnyway(p.obligationId)}>
                        Send anyway (partner)
                      </GlassButton>
                    )}
                  </div>
                )}
              </div>
            </GlassPanel>
          </li>
        ))}
      </ol>
      {s.override && (
        <p className="text-[13px] text-warning" role="status">
          Only send anyway once you’ve checked with HMRC that it holds no return for this period: HMRC refuses a second return for the same period.
        </p>
      )}
      <div>
        <GlassButton size="sm" variant="ghost" icon={Info} onClick={s.showAmending}>
          Correcting a return already sent
        </GlassButton>
      </div>
    </div>
  )
}

function BoxRow({ s, box }: { s: VatReturnState; box: VatBox }): JSX.Element {
  const derived = VAT_DERIVED_BOXES.includes(box)
  const wholePounds = box === 'box6' || box === 'box7' || box === 'box8' || box === 'box9'
  const hint = derived ? 'Worked out from the boxes above.' : wholePounds ? 'Whole pounds, no pence.' : undefined
  return (
    <Field label={`${vatBoxName(box)}: ${VAT_BOX_LABELS[box]}`} hint={hint} error={s.boxErrors[box]} required={!derived}>
      {derived ? (
        <div className="tabular py-2 text-fg" data-testid={`hmrc-vat-${box}`}>
          <Amount pence={s.boxes[box]} negative="minus" />
        </div>
      ) : (
        <MoneyInput
          value={s.boxes[box]}
          onChange={(pence) => s.setBox(box, pence)}
          onValidityChange={(message) => s.setBoxTypingError(box, message)}
          allowNegative={vatBoxAllowsNegative(box)}
          label={vatBoxName(box)}
          invalid={!!s.boxErrors[box]}
          data-testid={`hmrc-vat-${box}`}
        />
      )}
    </Field>
  )
}

function Enter({ s }: { s: VatReturnState }): JSX.Element {
  const order = VAT_BOXES.filter((b) => VAT_ENTERED_BOXES.includes(b) || VAT_DERIVED_BOXES.includes(b))
  return (
    <div className="flex flex-col gap-4">
      {s.draftRestored && <p className="text-[13px] text-fg-muted">The figures entered earlier for this period are back. They haven’t been sent.</p>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {order.map((box) => (
          <BoxRow key={box} s={s} box={box} />
        ))}
      </div>
      <Direction s={s} />
      <p className="text-[13px] text-fg-muted">The figures are kept on this PC while the app is open and are never sent until the return is filed.</p>
    </div>
  )
}

function Direction({ s }: { s: VatReturnState }): JSX.Element | null {
  if (s.direction === null || s.boxes.box5 === null) return null
  const words = s.direction === 'pay' ? 'The client pays HMRC' : s.direction === 'reclaim' ? 'HMRC repays the client' : 'Nothing to pay or reclaim'
  return (
    <p className="text-fg" data-testid="hmrc-vat-direction">
      {words}
      {s.direction !== 'nil' && (
        <>
          {' '}
          <Amount pence={s.boxes.box5} />
        </>
      )}
      .
    </p>
  )
}

function BoxesTable({ s }: { s: VatReturnState }): JSX.Element {
  return (
    <GlassPanel padding="sm">
      <dl className="grid grid-cols-[auto_1fr_auto] gap-x-4 gap-y-1.5 text-[13px]" data-testid="hmrc-vat-review">
        {VAT_BOXES.map((box) => (
          <div key={box} className="contents">
            <dt className="text-fg-muted">{vatBoxName(box)}</dt>
            <dd className="text-fg-muted">{VAT_BOX_LABELS[box]}</dd>
            <dd className="tabular text-right text-fg">
              <Amount pence={s.boxes[box]} negative="minus" />
            </dd>
          </div>
        ))}
      </dl>
    </GlassPanel>
  )
}

function Review({ s }: { s: VatReturnState }): JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <BoxesTable s={s} />
      <Direction s={s} />
    </div>
  )
}

function Approval({ s }: { s: VatReturnState }): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <Field label="The client approved the figures on" error={s.approvalErrors.approvedOn} required>
        <DateInput value={s.approvedOn} onChange={s.setApprovedOn} max={s.today} data-testid="hmrc-vat-approved-on" />
      </Field>
      <Field label="How they approved them" error={s.approvalErrors.method} required>
        <Select<VatApprovalMethod> value={s.method} onChange={s.setMethod} placeholder="Choose…" options={VAT_APPROVAL_METHODS.map((m) => ({ value: m, label: m }))} data-testid="hmrc-vat-approval-method" />
      </Field>
      {s.method === 'Other' && (
        <Field label="In your words" error={s.approvalErrors.methodOther} required>
          <TextInput value={s.methodOther} onChange={(e) => s.setMethodOther(e.target.value)} maxLength={200} />
        </Field>
      )}
      <Field label="The approval, from the client file" hint="The email or signed copy, if it has been added to the client’s documents." error={s.approvalErrors.documentId} optional>
        <Select
          value={s.documentId === null ? '' : String(s.documentId)}
          onChange={(v) => s.setDocumentId(v === 'none' ? null : Number(v))}
          placeholder="No document"
          options={[{ value: 'none', label: 'No document' }, ...s.documents.map((d) => ({ value: String(d.id), label: d.label }))]}
        />
      </Field>
    </div>
  )
}

function Declaration({ s }: { s: VatReturnState }): JSX.Element {
  if (!s.canFile) {
    return (
      <div className="flex flex-col gap-3" data-testid="hmrc-vat-prepare-only">
        <BoxesTable s={s} />
        <p>The figures and the client’s approval are ready. A manager or a partner files the return: ask one to open this period’s VAT return on this PC, where the draft is kept while the app is open.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <GlassPanel padding="sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
          <dt className="text-fg-muted">Net VAT (box 5)</dt>
          <dd className="tabular text-fg">
            <Amount pence={s.boxes.box5} />
          </dd>
          <dt className="text-fg-muted">Client approved</dt>
          <dd className="text-fg">
            {formatDate(s.approvedOn, 'long')} · {s.approvalMethodText}
          </dd>
        </dl>
      </GlassPanel>
      {s.connections.length > 1 ? (
        <Field label="Agent services account" hint="The account the return is filed under.">
          <Select value={s.connectionId === null ? '' : String(s.connectionId)} onChange={(v) => s.setConnectionId(Number(v))} options={s.connections.map((c) => ({ value: String(c.id), label: c.arn }))} />
        </Field>
      ) : s.connections.length === 1 ? (
        <p className="text-[13px] text-fg-muted">
          Filed under the agent services account <span className="ref-figures text-fg">{s.connections[0].arn}</span>.
        </p>
      ) : (
        <p className="text-[13px] text-danger" role="alert">
          No agent services account is connected. A partner connects one in Settings → HMRC.
        </p>
      )}
      {s.declaration && (
        <Checkbox
          checked={s.declarationTicked}
          onChange={s.setDeclarationTicked}
          label={<span data-testid="hmrc-vat-declaration">{s.declaration.text}</span>}
        />
      )}
    </div>
  )
}

function Outcome({ s }: { s: VatReturnState }): JSX.Element {
  const r = s.result
  if (s.step === 'unknown') {
    return (
      <div className="flex flex-col gap-2" role="status" data-testid="hmrc-vat-outcome-unknown">
        <p className="font-medium text-fg">{VAT_UNKNOWN_TEXT}</p>
        <p className="text-[13px] text-fg-muted">Nothing is sent again by itself. Another return for this period can’t be sent until HMRC’s answer is known.</p>
      </div>
    )
  }
  if (!r) return <></>
  if (s.step === 'refused') {
    return (
      <div className="flex flex-col gap-2" role="alert" data-testid="hmrc-vat-outcome-refused">
        <p className="font-medium text-fg">HMRC refused the return</p>
        <p>{r.message}</p>
      </div>
    )
  }
  const v = r.vatReturn
  return (
    <div className="flex flex-col gap-3" data-testid="hmrc-vat-outcome-receipt">
      <p className="font-medium text-fg">{r.message}</p>
      <GlassPanel padding="sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
          <dt className="text-fg-muted">Processed by HMRC</dt>
          <dd className="text-fg">{formatDateTime(v.processedAt)}</dd>
          <dt className="text-fg-muted">Form bundle number</dt>
          <dd className="ref-figures text-fg">{v.formBundleNumber ?? '—'}</dd>
          {v.chargeRefNumber && (
            <>
              <dt className="text-fg-muted">Charge reference</dt>
              <dd className="ref-figures text-fg">{v.chargeRefNumber}</dd>
            </>
          )}
        </dl>
      </GlassPanel>
      {r.deadlineNote && <p className="text-[13px] text-fg-muted">{r.deadlineNote}</p>}
    </div>
  )
}

function Amending(): JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-testid="hmrc-vat-amending">
      {VAT_AMENDING_TEXT.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )
}

function Footer({ s }: { s: VatReturnState }): JSX.Element {
  switch (s.step) {
    case 'loading':
    case 'problem':
    case 'unavailable':
      return (
        <GlassButton variant="ghost" onClick={s.close}>
          Close
        </GlassButton>
      )
    case 'choose':
      return (
        <>
          <GlassButton variant="ghost" onClick={s.close}>
            Cancel
          </GlassButton>
          <GlassButton variant="primary" type="submit" disabled={!s.period}>
            Next
          </GlassButton>
        </>
      )
    case 'enter':
    case 'review':
    case 'approval':
      return (
        <>
          <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back}>
            Back
          </GlassButton>
          <GlassButton variant="primary" type="submit">
            {s.step === 'approval' && !s.canFile ? 'Finish' : 'Next'}
          </GlassButton>
        </>
      )
    case 'declaration':
      return (
        <>
          <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back}>
            Back
          </GlassButton>
          {s.canFile ? (
            <WriteButton variant="primary" type="submit" icon={Send} disabled={!s.submitEnabled} data-testid="hmrc-vat-submit">
              Submit to HMRC
            </WriteButton>
          ) : (
            <GlassButton variant="primary" onClick={s.close}>
              Close
            </GlassButton>
          )}
        </>
      )
    case 'confirm':
    case 'submitting':
      return <></>
    case 'unknown':
      return (
        <>
          {s.canCheck && (
            <GlassButton variant="secondary" icon={RefreshCw} loading={s.checkingOutcome} onClick={s.checkOutcome}>
              Check with HMRC now
            </GlassButton>
          )}
          <GlassButton variant="primary" onClick={s.close}>
            Close
          </GlassButton>
        </>
      )
    case 'refused':
      return (
        <>
          <GlassButton variant="ghost" onClick={s.close}>
            Close
          </GlassButton>
          <GlassButton variant="primary" icon={ArrowLeft} onClick={s.back}>
            Change the figures
          </GlassButton>
        </>
      )
    case 'receipt':
      return (
        <GlassButton variant="primary" onClick={s.close}>
          Done
        </GlassButton>
      )
    case 'amend':
      return (
        <>
          <GlassButton variant="ghost" icon={ArrowLeft} onClick={s.back}>
            Back
          </GlassButton>
          <GlassButton variant="primary" onClick={s.close}>
            Close
          </GlassButton>
        </>
      )
  }
}
