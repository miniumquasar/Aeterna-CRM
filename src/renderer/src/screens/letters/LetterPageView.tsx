/**
 * A letter as it will read on paper: its headings, paragraphs and lists, the
 * table of services and fees, and the place to sign. It is drawn from the
 * same parts as the PDF (letterBlocks() in src/shared/domain/letters.ts,
 * src/main/intake/letters/html.ts). Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1). Owned by the intake domain.
 */
import { SERVICE_FEE_PER } from '@shared/domain/clients'
import { feeTotals, feeWords, letterBlocks, type LetterBlock, type LetterLine } from '@shared/domain/letters'
import { formatMoney } from '@renderer/lib/format'

export interface LetterPageProps {
  title: string
  body: string
  lines: readonly LetterLine[]
  plusVat: boolean
  /** Whose signature it asks for. */
  signedBy: string
}

export function LetterPage({ title, body, lines, plusVat, signedBy }: LetterPageProps): JSX.Element {
  return (
    <article className="hairline flex flex-col gap-3 rounded-xl border px-6 py-5 text-sm leading-6 text-fg" aria-label="How the letter reads" data-testid="letter-page">
      <h3 className="font-display text-lg font-semibold leading-6">{title}</h3>
      {letterBlocks(body).map((block, i) => (
        <Block key={i} block={block} lines={lines} plusVat={plusVat} signedBy={signedBy} />
      ))}
    </article>
  )
}

function Block({ block, lines, plusVat, signedBy }: { block: LetterBlock } & Omit<LetterPageProps, 'title' | 'body'>): JSX.Element {
  if (block.kind === 'heading') return <h4 className="mt-2 text-[15px] font-semibold leading-6">{block.text}</h4>
  if (block.kind === 'paragraph') return <p className="whitespace-pre-line break-words">{block.lines.join('\n')}</p>
  if (block.kind === 'point') {
    return (
      <p className="flex gap-2.5">
        <span className="tabular min-w-6 shrink-0">{block.mark}</span>
        <span className="min-w-0 break-words">{block.text}</span>
      </p>
    )
  }
  if (block.kind === 'signature') {
    return (
      <div className="mt-4 flex max-w-sm flex-col gap-5">
        {['Signed', 'Name', 'Date'].map((what) => (
          <span key={what} className="hairline border-b pb-1 text-xs text-fg-muted">
            {what}
          </span>
        ))}
        <span className="text-xs text-fg-muted">For {signedBy}</span>
      </div>
    )
  }
  const totals = feeTotals(lines)
  return (
    <table className="w-full text-left">
      <caption className="sr-only">Services and fees</caption>
      <thead>
        <tr className="hairline border-b text-xs text-fg-muted">
          <th scope="col" className="py-1.5 pr-4 font-medium">
            Service
          </th>
          <th scope="col" className="py-1.5 text-right font-medium">
            {plusVat ? 'Fee, plus VAT' : 'Fee'}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="hairline border-b align-top">
            <td className="py-2 pr-4">
              <span className="block font-medium">{l.label}</span>
              {l.about && <span className="block whitespace-pre-line text-[13px] leading-5 text-fg-muted">{l.about}</span>}
            </td>
            <td className="tabular whitespace-nowrap py-2 text-right">{feeWords(l)}</td>
          </tr>
        ))}
        {lines.length === 0 && (
          <tr>
            <td colSpan={2} className="py-2 text-fg-muted">
              No services yet
            </td>
          </tr>
        )}
      </tbody>
      {lines.length > 1 && totals.length > 0 && (
        <tfoot>
          <tr className="align-top font-semibold">
            <td className="py-2 pr-4">Together</td>
            <td className="tabular whitespace-nowrap py-2 text-right">
              {totals.map((t) => (
                <span key={t.frequency} className="block">
                  {formatMoney(t.feePence)} {SERVICE_FEE_PER[t.frequency]}
                </span>
              ))}
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  )
}
