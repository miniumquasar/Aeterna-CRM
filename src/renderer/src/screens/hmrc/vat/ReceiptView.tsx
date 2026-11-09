/**
 * HMRC's answer to a VAT return, drawn (07 §30.3 Receipt, Refused, Outcome
 * unknown; C9.15a). The receipt: when HMRC processed it, the form bundle
 * number, how the client pays (Direct Debit or a bank payment), the charge
 * reference and **Pay now**, which opens HMRC's own payment page in the
 * system browser. A refusal: HMRC's code as a sentence with what to do, and
 * for a duplicate the boxes HMRC holds when it gave them. An unknown outcome:
 * "We didn't hear back from HMRC…", with nothing sent again by itself.
 * Visual only (CLAUDE.md, State Separation): the answer, the explanation of
 * the code and Pay now all come from useVatReturn() through VatReturnView.
 *
 *   <ReceiptView outcome="receipt" result={r} direction="pay" refusal={null} payNow={offer} />
 */
import { CreditCard } from 'lucide-react'
import type { HmrcVatSubmitResult } from '@shared/contracts/hmrc'
import { VAT_BOXES, VAT_BOX_LABELS } from '@shared/domain/hmrc/vat-return'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Amount, GlassPanel } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'
import { VAT_UNKNOWN_TEXT, type VatReceiptPayNow, type VatRefusalExplanation } from './useVatReturn'

export interface ReceiptViewProps {
  outcome: 'receipt' | 'refused' | 'unknown'
  result: HmrcVatSubmitResult | null
  /** Box 5 as sent is VAT to pay, a repayment, or nothing. */
  direction: 'pay' | 'reclaim' | 'nil' | null
  /** The refusal, explained (outcome 'refused'). */
  refusal: VatRefusalExplanation | null
  /** Null when Pay now isn't offered: a Direct Debit, nothing to pay, or no usable VAT number. */
  payNow: VatReceiptPayNow | null
}

export function ReceiptView(p: ReceiptViewProps): JSX.Element {
  if (p.outcome === 'unknown') return <Unknown />
  if (!p.result) return <></>
  if (p.outcome === 'refused') return <Refused result={p.result} refusal={p.refusal} />
  return <Receipt {...p} result={p.result} />
}

function Unknown(): JSX.Element {
  return (
    <div className="flex flex-col gap-2" role="status" data-testid="hmrc-vat-outcome-unknown">
      <p className="font-medium text-fg">{VAT_UNKNOWN_TEXT}</p>
      <p className="text-[13px] text-fg-muted">
        Nothing is sent again by itself, and another return for this period can’t be sent until HMRC’s answer is known. A manager or partner can ask HMRC whether it arrived.
      </p>
    </div>
  )
}

function Refused({ result, refusal }: { result: HmrcVatSubmitResult; refusal: VatRefusalExplanation | null }): JSX.Element {
  const sentence = refusal?.sentence ?? result.message
  return (
    <div className="flex flex-col gap-3" role="alert" data-testid="hmrc-vat-outcome-refused" data-code={refusal?.code ?? undefined}>
      <p className="font-medium text-fg">HMRC refused the return</p>
      <p data-testid="hmrc-vat-refusal-sentence">{sentence}</p>
      {result.message && result.message !== sentence && <p className="text-[13px] text-fg-muted">{result.message}</p>}
      {refusal && (
        <p data-testid="hmrc-vat-refusal-next">
          <span className="font-medium text-fg">What to do: </span>
          {refusal.next}
        </p>
      )}
      {result.heldBoxes && (
        <GlassPanel padding="sm">
          <p className="mb-2 text-[13px] text-fg-muted">The figures HMRC holds for this period</p>
          <dl className="grid grid-cols-[auto_1fr_auto] gap-x-4 gap-y-1.5 text-[13px]" data-testid="hmrc-vat-held-boxes">
            {VAT_BOXES.map((box) => (
              <div key={box} className="contents">
                <dt className="text-fg-muted">Box {box.slice(3)}</dt>
                <dd className="text-fg-muted">{VAT_BOX_LABELS[box]}</dd>
                <dd className="tabular text-right text-fg">
                  <Amount pence={result.heldBoxes?.[box] ?? null} negative="minus" />
                </dd>
              </div>
            ))}
          </dl>
        </GlassPanel>
      )}
      {refusal?.code && <p className="text-[12px] text-fg-muted">HMRC’s code: {refusal.code}</p>}
    </div>
  )
}

/** How the client pays, in words, from HMRC's payment indicator and box 5. */
function HowToPay({ indicator, direction, box5 }: { indicator: string | null; direction: ReceiptViewProps['direction']; box5: number }): JSX.Element {
  if (direction === 'reclaim') {
    return (
      <>
        HMRC repays the client <Amount pence={box5} />.
      </>
    )
  }
  if (direction === 'nil' || box5 === 0) return <>Nothing to pay or reclaim.</>
  if (indicator === 'DD') {
    return (
      <>
        Direct Debit: HMRC collects <Amount pence={box5} /> from the client’s account. Nothing else to do.
      </>
    )
  }
  if (indicator === 'BANK') {
    return (
      <>
        Bank payment: the client pays HMRC <Amount pence={box5} /> by the due date.
      </>
    )
  }
  return (
    <>
      The client pays HMRC <Amount pence={box5} />. HMRC didn’t say how.
    </>
  )
}

function Receipt({ result, direction, payNow }: ReceiptViewProps & { result: HmrcVatSubmitResult }): JSX.Element {
  const v = result.vatReturn
  return (
    <div className="flex flex-col gap-3" data-testid="hmrc-vat-outcome-receipt">
      <p className="font-medium text-fg">{result.message}</p>
      <GlassPanel padding="sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]" data-testid="hmrc-vat-receipt">
          <dt className="text-fg-muted">Processed by HMRC</dt>
          <dd className="text-fg">{formatDateTime(v.processedAt)}</dd>
          <dt className="text-fg-muted">Form bundle number</dt>
          <dd className="ref-figures text-fg">{v.formBundleNumber ?? '—'}</dd>
          <dt className="text-fg-muted">How to pay</dt>
          <dd className="text-fg" data-testid="hmrc-vat-how-to-pay">
            <HowToPay indicator={v.paymentIndicator} direction={direction} box5={v.boxes.box5} />
          </dd>
          <dt className="text-fg-muted">Charge reference</dt>
          <dd className="ref-figures text-fg">{v.chargeRefNumber ?? '—'}</dd>
        </dl>
      </GlassPanel>
      {payNow && (
        <div className="flex flex-wrap items-center gap-3">
          <WriteButton variant="primary" icon={CreditCard} loading={payNow.paying} onClick={payNow.onPay} aria-label={`Pay now: ${payNow.label}`} title={payNow.label} data-testid="hmrc-vat-receipt-pay-now">
            Pay now
          </WriteButton>
          <span className="text-[13px] text-fg-muted">{payNow.label}.</span>
        </div>
      )}
      {result.deadlineNote && <p className="text-[13px] text-fg-muted">{result.deadlineNote}</p>}
      {result.receiptDocumentId !== null && <p className="text-[13px] text-fg-muted">The receipt is kept with the client’s documents.</p>}
    </div>
  )
}
