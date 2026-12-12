/**
 * P9.74q and P9.74r (M-113): the printed invoice, practice report, recovery sheet and vault sheet carry page numbers
 * when printed from a Mac. Their own @page
 * rules gain @bottom-center { content: 'Page ' counter(page) ' of ' counter(pages) } when the platform is 'darwin'
 * (printToPDF honours the page's CSS, preferCSSPageSize). Called with 'win32' (or 'linux') each returns, byte for
 * byte, the HTML the base (3fe6939) returned: the SHA-256 digests below were taken from the base's code.
 *
 * P9.74zc (pass 359's review 3): printed with the app's options, the practice report's fixed footer is not drawn in
 * page 1's bottom margin but at the top of later pages, over the tables. From a Mac the footer's two halves go in the
 * @page rule's @bottom-left and @bottom-right boxes instead, as CSS strings, and the fixed footer is hidden.
 * Every fixture is made up.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { PracticeReport } from '@shared/contracts/analytics'
import type { InvoiceDetail } from '@shared/contracts/work'
import { invoiceHtml } from '@main/records/work/invoice-html'
import { practiceReportHtml } from '@main/records/analytics/practice-report'
import { recoverySheetHtml, type SheetDetails } from '@main/security/recovery-sheet'
import { vaultSheetHtml, type VaultSheetDetails } from '@main/references/vault-sheet'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

/** A made-up issued invoice with two lines, a firm and a licence holder. */
const INVOICE = {
  kind: 'invoice',
  number: 'INV-0042',
  status: 'issued',
  invoiceDate: '2026-11-30',
  dueDate: '2026-12-30',
  reference: 'PO 7 & 8',
  client: { id: 3, code: 'CL0042', name: 'Made Up Trading <Ltd>' },
  clientAddressLines: ['1 Example Street', 'Sampletown', 'AB1 2CD'],
  lines: [
    { description: 'Annual accounts', netPence: 120000, vatRate: 'standard', vatPence: 24000, grossPence: 144000 },
    { description: 'Corporation tax return', netPence: 45000, vatRate: 'standard', vatPence: 9000, grossPence: 54000 }
  ],
  netPence: 165000,
  vatPence: 33000,
  grossPence: 198000,
  owedPence: 98000,
  notes: 'Thank you.',
  creditsInvoice: null,
  firm: {
    name: 'Example Accountants LLP',
    addressLines: ['2 Sample Road', 'Exampleton'],
    email: 'office@example.test',
    phone: '01234 567890',
    website: 'example.test',
    vatNumber: 'GB123456789',
    companyNumber: 'OC123456'
  },
  licenceHolder: 'Example Accountants LLP'
} as unknown as InvoiceDetail

const PRINTED = new Date('2026-12-01T10:30:00Z')

/** A made-up practice report with a row in each table. */
const REPORT = {
  today: '2026-12-01',
  scope: 'practice',
  practice: 'Example Accountants LLP',
  licensedTo: 'Example Accountants LLP',
  preparedFor: 'Pat Partner',
  clients: { live: 12, noLonger: 2, byStatus: [{ key: 'active', label: 'Active', count: 12 }], byType: [{ key: 'limited_company', label: 'Limited company', count: 9 }] },
  deadlines: { overdue: 1, within30: 3, within90: 7, byKind: [{ kind: 'accounts', label: 'Accounts', overdue: 1, within30: 2, within90: 4 }] },
  money: {
    invoicedPence: 1000000,
    receivedPence: 800000,
    owedPence: 200000,
    overduePence: 50000,
    creditPence: 0,
    unbilledWipPence: 30000,
    aged: [{ key: 'current', label: 'Not yet due', pence: 150000 }],
    clientsOwing: 2,
    topOwing: [{ client: { id: 3, code: 'CL0042', name: 'Made Up Trading Ltd' }, owedPence: 98000, overduePence: 0 }]
  },
  work: { openTasks: 5, overdueTasks: 1, unbilledEntries: 4 },
  compliance: { amlNoCheck: 1, amlReviewOverdue: 0, amlHighRisk: 0, onboardingGaps: 2, clientsWithGaps: 1, openIssues: 3, issuesNeedFixing: 1 }
} as unknown as PracticeReport

/** The HTML each returned at the base (3fe6939), as SHA-256 digests. */
const BASE = { invoice: '8d2b8cc0fb3e8b026b50d2ff305755ee6bd3c3dd960f6cf024803e585283b20d', report: 'd07fe10be5e7c301ae6b2575c6304f3c693cb66b70f865261f9d91b3c2382b2c' }

const NUMBERS = "@bottom-center { content: 'Page ' counter(page) ' of ' counter(pages);"

describe('page numbers off a Mac (P9.74q)', () => {
  it.each([['win32'], ['linux']] as const)('the invoice and the practice report are byte-identical to the base’s (%s)', (platform) => {
    expect(sha(invoiceHtml(INVOICE, PRINTED, platform))).toBe(BASE.invoice)
    expect(sha(practiceReportHtml(REPORT, platform))).toBe(BASE.report)
  })
})

/** The @page rule of a page's own style sheet, as written. */
function pageRule(html: string): string {
  const at = html.indexOf('@page {')
  expect(at).toBeGreaterThan(-1)
  let depth = 0
  for (let i = at; i < html.length; i++) {
    if (html[i] === '{') depth++
    if (html[i] === '}' && --depth === 0) return html.slice(at, i + 1)
  }
  throw new Error('unclosed @page')
}

/** WCAG 2's contrast ratio of a #rrggbb colour on white paper. */
function contrastOnWhite(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const lum = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2)
  return 1.05 / (lum + 0.05)
}

describe('page numbers from a Mac (P9.74q)', () => {
  const invoice = invoiceHtml(INVOICE, PRINTED, 'darwin')
  const report = practiceReportHtml(REPORT, 'darwin')

  it('number every page of the invoice in its own @page rule, which keeps its size and margins', () => {
    const rule = pageRule(invoice)
    expect(rule.startsWith('@page { size: A4; margin: 18mm 16mm 20mm; @bottom-center { ')).toBe(true)
    expect(rule).toContain(NUMBERS)
    expect(invoice.match(/@bottom-center/g)).toHaveLength(1)
  })

  it('number every page of the practice report, at the margin’s foot on one line', () => {
    const rule = pageRule(report)
    expect(rule.startsWith('@page { size: A4; margin: 16mm 16mm 20mm; @bottom-center { ')).toBe(true)
    expect(rule).toContain(NUMBERS)
    expect(rule).toContain('vertical-align: bottom; padding-bottom: 3mm; white-space: nowrap;')
    expect(report.match(/@bottom-center/g)).toHaveLength(1)
  })

  it('add nothing else: take the page numbers (and the report’s P9.74zc footer) out and each is byte-identical to the base’s', () => {
    const without = (html: string): string => html.replace(/ @bottom-center \{[^}]*\}/, '')
    expect(sha(without(invoice))).toBe(BASE.invoice)
    // The report's page number has P9.74zc's white-space: nowrap; its footer boxes and the hidden footer come out too.
    const withoutReport = without(report.replace(' white-space: nowrap;', ''))
      .replace(/ @bottom-left \{[^}]*\} @bottom-right \{[^}]*\}/, '')
      .replace(' footer { display: none; }', '')
    expect(sha(withoutReport)).toBe(BASE.report)
  })

  it('print the numbers at WCAG AA contrast or better on white paper', () => {
    for (const html of [invoice, report]) {
      const colour = /@bottom-center \{[^}]*color: (#[0-9a-f]{6});/.exec(pageRule(html))?.[1]
      expect(colour).toBeDefined()
      expect(contrastOnWhite(colour as string)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('follow the platform the app runs on when none is given', () => {
    const numbered = process.platform === 'darwin'
    expect(invoiceHtml(INVOICE, PRINTED).includes('@bottom-center')).toBe(numbered)
    expect(practiceReportHtml(REPORT).includes('@bottom-center')).toBe(numbered)
  })
})

/** A made-up database key's sheet: a key of 64 hex characters, never a real one. */
const RECOVERY: SheetDetails = {
  key: '0123456789abcdef'.repeat(4),
  firmName: 'Example Accountants LLP',
  installId: '9f3c2a1b7e6d5c4b',
  printedBy: 'Pat Partner',
  printedAt: new Date('2026-12-01T10:30:00Z'),
  appVersion: '1.2.3'
}

/** A made-up vault passphrase with spaces and look-alike characters, so every part of the sheet is drawn. */
const VAULT: VaultSheetDetails = { passphrase: 'Made up 0lI| pass phrase', firmName: 'Example Accountants LLP', printedBy: 'Pat Partner', printedAt: '1 Dec 2026, 10:30', keyVersion: 2 }

/** The HTML each sheet returned at the base (3fe6939), as SHA-256 digests taken from the base's code. */
const SHEETS = { recovery: '957e14abef6f0a6cd52cf9728a42bf49fd59364f8c09bee4eb0342f7a7a68a33', vault: '48c15183094797b598cd5f5252be943df465878ccc34fc0d729360f08ed67a9c' }

describe('page numbers on the recovery and vault sheets off a Mac (P9.74r)', () => {
  it.each([['win32'], ['linux']] as const)('both sheets are byte-identical to the base’s (%s)', (platform) => {
    expect(sha(recoverySheetHtml(RECOVERY, platform))).toBe(SHEETS.recovery)
    expect(sha(vaultSheetHtml(VAULT, platform))).toBe(SHEETS.vault)
  })
})

describe('page numbers on the recovery and vault sheets from a Mac (P9.74r)', () => {
  const recovery = recoverySheetHtml(RECOVERY, 'darwin')
  const vault = vaultSheetHtml(VAULT, 'darwin')

  it('number every page in each sheet’s own @page rule, which keeps its size and margins', () => {
    for (const html of [recovery, vault]) {
      const rule = pageRule(html)
      expect(rule.startsWith('@page { size: A4; margin: 16mm 17mm 14mm; @bottom-center { ')).toBe(true)
      expect(rule).toContain(NUMBERS)
      expect(html.match(/@bottom-center/g)).toHaveLength(1)
    }
  })

  it('add nothing else: take the page numbers out and each is byte-identical to the base’s', () => {
    const without = (html: string): string => html.replace(/ @bottom-center \{[^}]*\}/, '')
    expect(sha(without(recovery))).toBe(SHEETS.recovery)
    expect(sha(without(vault))).toBe(SHEETS.vault)
  })

  it('print the numbers at WCAG AA contrast or better on white paper, in the sheet’s own footer grey', () => {
    for (const html of [recovery, vault]) {
      const colour = /@bottom-center \{[^}]*color: (#[0-9a-f]{6});/.exec(pageRule(html))?.[1]
      expect(colour).toBe('#5a5f6b')
      expect(contrastOnWhite(colour as string)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keep the sheets’ content security policy: the numbers are CSS in the page’s own inline style', () => {
    for (const html of [recovery, vault]) {
      expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
      expect(html).not.toMatch(/<script|<link/)
    }
  })

  it('follow the platform the app runs on when none is given', () => {
    const numbered = process.platform === 'darwin'
    expect(recoverySheetHtml(RECOVERY).includes('@bottom-center')).toBe(numbered)
    expect(vaultSheetHtml(VAULT).includes('@bottom-center')).toBe(numbered)
  })
})

/** A margin box's block in an @page rule, as written (its content strings hold no brace here). */
function box(rule: string, name: string): string {
  const found = new RegExp(` @${name} \\{[^}]*\\}`).exec(rule)?.[0]
  expect(found).toBeDefined()
  return found as string
}

describe('the practice report’s footer from a Mac (P9.74zc)', () => {
  const report = practiceReportHtml(REPORT, 'darwin')

  it('puts the licence line and the date in @bottom-left and the report’s title in @bottom-right, on every page', () => {
    const rule = pageRule(report)
    expect(box(rule, 'bottom-left')).toContain('content: "AETERNA CRM · Licensed to Example Accountants LLP · 1 December 2026"; text-align: left;')
    expect(box(rule, 'bottom-right')).toContain('content: "Example Accountants LLP — practice report"; text-align: right;')
    for (const name of ['bottom-left', 'bottom-right']) {
      expect(box(rule, name)).toContain('vertical-align: bottom; padding-bottom: 3mm;')
      expect(contrastOnWhite(/color: (#[0-9a-f]{6});/.exec(box(rule, name))?.[1] as string)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('hides the fixed footer, which printToPDF draws over the tables, after its own rule', () => {
    const fixed = report.indexOf('footer { position: fixed; bottom: -12mm;')
    expect(fixed).toBeGreaterThan(-1)
    expect(report.indexOf(' footer { display: none; }')).toBeGreaterThan(fixed)
  })

  it('a trial copy says so in its footer', () => {
    const rule = pageRule(practiceReportHtml({ ...REPORT, licensedTo: null } as PracticeReport, 'darwin'))
    expect(box(rule, 'bottom-left')).toContain('content: "AETERNA CRM · Free trial copy — not yet licensed · 1 December 2026";')
  })

  it('keeps a practice name’s quotes, backslashes, line breaks and tags inside its CSS string', () => {
    const odd = 'Odd "Quote" \\ Back </style><b>x</b>\nLine'
    const html = practiceReportHtml({ ...REPORT, practice: odd, licensedTo: odd } as PracticeReport, 'darwin')
    const rule = pageRule(html)
    const written = 'Odd \\"Quote\\" \\\\ Back \\3c /style>\\3c b>x\\3c /b> Line'
    expect(box(rule, 'bottom-right')).toContain(`content: "${written} — practice report";`)
    expect(box(rule, 'bottom-left')).toContain(`Licensed to ${written} · 1 December 2026";`)
    // The style sheet ends once, where the page's own </style> is.
    expect(html.split('</style>')).toHaveLength(2)
  })

  it('leaves the fixed footer and the margin boxes as they were off a Mac', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const html = practiceReportHtml(REPORT, platform)
      expect(html).not.toMatch(/@bottom-(left|center|right)/)
      expect(html).not.toContain('footer { display: none; }')
    }
  })
})
