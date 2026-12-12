/**
 * The VAT return dialog, its state and actions (07 §30.3, §25.4, §30.7;
 * C9.15; OD-36, OD-51): choose the period, enter the nine boxes with the
 * live checks, review them, record the client's approval, tick the agent
 * declaration, confirm it's you, send, and HMRC's answer. Every call and
 * every piece of state is here; VatReturnView.tsx only draws what this
 * returns, and VatReturnDialog.tsx joins the two (CLAUDE.md, State
 * Separation).
 *
 *   const r = useVatReturn({ clientId, obligationId, onClose })
 *   if (r.step === 'enter') r.setBox('box1', 125_000)
 *
 * - The periods come from `hmrcVat.returnForm`: open obligations whose end
 *   has passed, by their dates; a period with a return `sending` or
 *   `unknown` can't be chosen (TAX_PERIOD_NOT_ENDED and a second sending are
 *   prevented, not just reported). A manager or partner may ask HMRC whether
 *   such a return arrived (`hmrcVat.checkReturn`); a partner may send anyway
 *   (`override`, with the password, 07 §28).
 * - Boxes 3 and 5 are worked out from boxes 1, 2 and 4 (box 3 = 1 + 2,
 *   box 5 = |3 − 4|), and every box is checked as it is typed with the
 *   shared rules (`checkVatReturnBoxes`: HMRC's ranges, whole pounds for 6
 *   to 9), so a return HMRC would refuse for its boxes is caught here.
 * - The draft (the boxes and the approval, as far as each is entered) is
 *   kept in the encrypted database (OD-68 (a)): a period starts from the
 *   draft `hmrcVat.returnForm` sends, and is saved through
 *   `hmrcVat.saveDraft` a moment after a box or the approval is left, before
 *   Review, and when the dialog closes. So a restart keeps it and a manager
 *   on another PC opens what a member of staff prepared. A save that fails
 *   says why in main's words and keeps what was typed on screen. It is never
 *   sent to HMRC, and main removes it once HMRC accepts the return.
 *   On a Mac the window's close button shows its unsaved dot while
 *   something typed isn't saved yet (useDocumentEdited, P9.73q).
 * - The client's approval (date, method, optional document from the client
 *   file) is required before the declaration, because the declaration says
 *   the client "approved the information" (OD-51).
 * - The agent declaration is shown verbatim as main gives it, with its
 *   version, which filing passes back; Submit is enabled only once it is
 *   ticked. Staff prepare; filing is a manager's or a partner's, with the
 *   password entered again (`ensureRecentReauth`, and `withReauth` should
 *   main still ask).
 * - Once sent it can't be cancelled: the dialog can't be closed while
 *   "Sending the return to HMRC…" shows. HMRC's answer is accepted
 *   (receipt), refused (its code as a sentence) or unknown (no automatic
 *   resend; the period stays blocked until the check settles).
 *   ReceiptView.tsx draws the answer. The refusal's code is explained with
 *   the shared table (`explainHmrcError`), and whether the figures can be
 *   corrected and sent again comes with it. **Pay now** on the receipt
 *   (`hmrcPay.start`, 07 §25.1 Initiate payment, OD-38) is offered when box
 *   5 is VAT to pay and HMRC didn't say Direct Debit: it opens HMRC's own
 *   page for box 5 and follows HMRC's status on the schedule main gives.
 * - Amending a return already sent has no API: the dialog explains VAT
 *   Notice 700/45 instead (KB §E4).
 */
import { useEffect, useRef, useState } from 'react'
import type { HmrcConnectionRef, HmrcEnvironmentName, HmrcPaymentStatus, HmrcVatPeriodChoice, HmrcVatReturnDraftInfo, HmrcVatReturnForm, HmrcVatSaveDraftInput, HmrcVatSubmitInput, HmrcVatSubmitResult } from '@shared/contracts/hmrc'
import { compareDates, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { explainHmrcError } from '@shared/domain/hmrc/errors'
import { VAT_BOXES, VAT_BOX_LABELS, box3For, box5For, checkVatReturnBoxes, vatReturnDirection, type VatBox, type VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { toast } from '@renderer/stores/toast'
import { ReauthCancelled, ensureRecentReauth, withReauth } from '@renderer/components/session/reauth'
import { ApiCallError, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useDocumentEdited } from '@renderer/lib/useDocumentEdited'
import { CLIENT_VAT_QUERIES } from './useClientVat'

/** The steps of 07 §30.3, with the dialog's own loading and problem states. */
export type VatReturnStep =
  | 'loading'
  | 'problem'
  /** No return can be prepared: no usable VAT number, or no period ready. */
  | 'unavailable'
  | 'choose'
  | 'enter'
  | 'review'
  | 'approval'
  | 'declaration'
  /** Waiting for the password to be entered again. */
  | 'confirm'
  | 'submitting'
  | 'receipt'
  | 'refused'
  | 'unknown'
  /** VAT Notice 700/45: correcting a return already sent. */
  | 'amend'

/** The boxes the person types; boxes 3 and 5 are worked out. */
export const VAT_ENTERED_BOXES: readonly VatBox[] = ['box1', 'box2', 'box4', 'box6', 'box7', 'box8', 'box9']
export const VAT_DERIVED_BOXES: readonly VatBox[] = ['box3', 'box5']

/** Boxes 1 to 4 may be below zero (a credit); box 5 never is. */
export const vatBoxAllowsNegative = (box: VatBox): boolean => box !== 'box5'

/** "Box 1", for labels. */
export const vatBoxName = (box: VatBox): string => `Box ${box.slice(3)}`

export { VAT_BOX_LABELS }

/** The ways a client usually approves the figures; 'Other' takes the person's words. */
export const VAT_APPROVAL_METHODS = ['Email', 'Signed the printout', 'In a meeting', 'By phone', 'Other'] as const
export type VatApprovalMethod = (typeof VAT_APPROVAL_METHODS)[number]

/** The amending explanation (VAT Notice 700/45; KB §E4). */
export const VAT_AMENDING_TEXT: readonly string[] = [
  'HMRC’s software interface has no way to change a VAT return once it has been sent, so a mistake is corrected in one of two ways (VAT Notice 700/45).',
  'Correct it on the next return: when the net value of the errors is £10,000 or less, or up to 1% of the next return’s box 6 (to a maximum of £50,000), and none was deliberate, add it to box 1 or box 4 of the next return.',
  'Tell HMRC in writing: for anything larger, or deliberate, send form VAT652 or a letter to HMRC’s VAT Error Correction Team instead. Don’t also put it on a return.',
  'Either way, errors can be corrected for periods ending up to 4 years ago. Keep a note of the correction with the client’s records.'
]

/** What the dialog says while a period can't be chosen (07 §30.3). */
export const VAT_PERIOD_BLOCKED_TEXT = 'A return for this period may already be with HMRC; we’re checking.'

/** How long after a box or the approval is left its draft is saved (OD-68). */
export const VAT_DRAFT_SAVE_DELAY_MS = 1000

/** What an unknown outcome says (07 §30.3). */
export const VAT_UNKNOWN_TEXT = 'We didn’t hear back from HMRC. We’re checking whether the return arrived.'

export type VatApprovalField = 'approvedOn' | 'method' | 'methodOther' | 'documentId'

/** HMRC's refusal code, explained: what happened and what to do. */
export interface VatRefusalExplanation {
  /** HMRC's code as received, e.g. `VAT_TOTAL_VALUE`; null when none was kept. */
  code: string | null
  sentence: string
  next: string
  /** The figures can be corrected and the return sent again (not a duplicate or an insolvent trader). */
  canCorrect: boolean
}

/** Pay now from the receipt: offered when box 5 is VAT to pay and HMRC didn't say Direct Debit. */
export interface VatReceiptPayNow {
  /** "Open HMRC's payment page (you will be paying)". */
  label: string
  paying: boolean
  onPay: () => void
}

/** Pay now's words until main's are read (`hmrcPay.journeys`). */
const PAY_NOW_WORDS = 'Open HMRC’s payment page (you will be paying)'

/** The refusal of a return explained, from the code kept on it (or HMRC's message when none was). */
export function explainVatRefusal(result: HmrcVatSubmitResult): VatRefusalExplanation {
  const code = result.vatReturn.refusalCode
  if (!code) return { code: null, sentence: result.message, next: 'Check the figures and the client’s record, then send the return again.', canCorrect: true }
  const e = explainHmrcError(code)
  return { code: e.code, sentence: e.sentence, next: e.next, canCorrect: e.action === 'correct_submission' }
}

const PAYMENT_FINAL: ReadonlySet<HmrcPaymentStatus> = new Set(['Completed', 'Failed'])

export interface UseVatReturnArgs {
  clientId: number
  /** The period to start on, when the dialog is opened from one (Prepare VAT return… on a period row). */
  obligationId?: number | null
  onClose: () => void
}

/** A period as the dialog lists it. */
export interface VatReturnPeriodRow extends HmrcVatPeriodChoice {
  chosen: boolean
  /** A partner may send for it anyway (it is blocked and they may override). */
  canSendAnyway: boolean
}

export interface VatReturnState {
  step: VatReturnStep
  clientName: string
  environment: HmrcEnvironmentName | null
  problem: unknown
  retry: () => void
  /** Why no return can be prepared (step 'unavailable'). */
  unavailableReason: string | null

  periods: VatReturnPeriodRow[]
  period: HmrcVatPeriodChoice | null
  choosePeriod: (obligationId: number) => void
  /** A partner sending while an earlier attempt's outcome isn't known. */
  override: boolean
  sendAnyway: (obligationId: number) => void
  /** Asks HMRC whether a blocked period's return arrived (managers and partners). */
  checkPeriod: (obligationId: number) => void
  checkingPeriodId: number | null
  canCheck: boolean

  /** Each box in pence; boxes 3 and 5 are worked out, null until their boxes are entered. */
  boxes: Record<VatBox, number | null>
  setBox: (box: VatBox, pence: number | null) => void
  /** A typing mistake the box itself reported (MoneyInput), or null. */
  setBoxTypingError: (box: VatBox, message: string | null) => void
  /** The sentence under each box: a typing mistake or a broken rule. */
  boxErrors: Partial<Record<VatBox, string>>
  /** Box 5 is VAT to pay, a repayment, or nothing. */
  direction: 'pay' | 'reclaim' | 'nil' | null
  /** The draft kept for the period: who prepared it and when it was last saved; null when none is kept. */
  draftNote: { preparedBy: string | null; savedAt: string } | null
  /** Why the last save of the draft failed, in main's words; what was typed stays on screen. */
  draftSaveError: string | null
  /** A box or the approval was left: the draft is saved a moment later. */
  fieldLeft: () => void

  approvedOn: CivilDate | null
  setApprovedOn: (d: CivilDate | null) => void
  method: VatApprovalMethod | ''
  setMethod: (m: VatApprovalMethod) => void
  methodOther: string
  setMethodOther: (v: string) => void
  documentId: number | null
  setDocumentId: (id: number | null) => void
  /** The client file's documents, newest first, for the optional approval document. */
  documents: Array<{ id: number; label: string }>
  approvalErrors: Partial<Record<VatApprovalField, string>>
  today: CivilDate
  /** How the client approved, in words ("Email", or the person's own for Other), for the declaration step. */
  approvalMethodText: string

  declaration: { text: string; version: string } | null
  declarationTicked: boolean
  setDeclarationTicked: (v: boolean) => void
  /** The person may file (a manager or partner); staff prepare only. */
  canFile: boolean
  /** The agent services accounts a return can be filed under. */
  connections: HmrcConnectionRef[]
  connectionId: number | null
  setConnectionId: (id: number) => void
  /** Submit can be pressed: the declaration is ticked and there is a connection to file under. */
  submitEnabled: boolean
  /** A sentence about the step as a whole: a refusal of the request, a missing tick. */
  stepError: string | null

  next: () => void
  back: () => void
  submit: () => void
  showAmending: () => void

  /** HMRC's answer (steps 'receipt', 'refused', 'unknown'). */
  result: HmrcVatSubmitResult | null
  /** Box 5 as sent is VAT to pay, a repayment, or nothing (step 'receipt'). */
  resultDirection: 'pay' | 'reclaim' | 'nil' | null
  /** The refusal explained (step 'refused'). */
  refusal: VatRefusalExplanation | null
  /** Pay now on the receipt; null when it isn't offered. */
  payNow: VatReceiptPayNow | null
  /** Asks HMRC again whether an unanswered return arrived. */
  checkOutcome: () => void
  checkingOutcome: boolean
  /** The dialog may be closed: not while the password is asked for or the return is being sent. */
  closable: boolean
  close: () => void
}

const EMPTY_BOXES: Record<VatBox, number | null> = { box1: null, box2: null, box3: null, box4: null, box5: null, box6: null, box7: null, box8: null, box9: null }

/** The entered boxes with 3 and 5 worked out once the boxes they use are there. */
export function withWorkedOutBoxes(entered: Partial<Record<VatBox, number | null>>): Record<VatBox, number | null> {
  const b = { ...EMPTY_BOXES }
  for (const box of VAT_ENTERED_BOXES) b[box] = entered[box] ?? null
  b.box3 = b.box1 !== null && b.box2 !== null ? box3For(b.box1, b.box2) : null
  b.box5 = b.box3 !== null && b.box4 !== null ? box5For(b.box3, b.box4) : null
  return b
}

/**
 * The boxes as a draft keeps them: a box that breaks its own rule (out of
 * HMRC's range, pence where whole pounds are needed) is left empty, since
 * main refuses it and the dialog already says so under the box.
 */
export function draftBoxesOf(entered: Partial<Record<VatBox, number | null>>): Record<VatBox, number | null> {
  const bad = new Set(checkVatReturnBoxes(withWorkedOutBoxes(entered)).filter((p) => p.kind !== 'missing').map((p) => p.box))
  if (bad.size === 0) return withWorkedOutBoxes(entered)
  const kept: Partial<Record<VatBox, number | null>> = { ...entered }
  for (const box of bad) kept[box] = null
  const b = withWorkedOutBoxes(kept)
  for (const p of checkVatReturnBoxes(b)) if (p.kind !== 'missing') b[p.box] = null
  return b
}

const complete = (b: Record<VatBox, number | null>): b is VatReturnBoxes => VAT_BOXES.every((box) => b[box] !== null)

const isApprovalField = (f: string | undefined): boolean => f !== undefined && f.startsWith('approval')
const isBoxField = (f: string | undefined): boolean => f !== undefined && f.startsWith('box')

export function useVatReturn({ clientId, obligationId: startOn = null, onClose }: UseVatReturnArgs): VatReturnState {
  const form = useApiQuery('hmrcVat.returnForm', { clientId })
  const docs = useApiQuery('documents.list', { clientId })
  const invalidates = [...CLIENT_VAT_QUERIES, 'hmrcVat.returnForm', 'deadlines.forClient'] as const
  const submitMutation = useApiMutation('hmrcVat.submit', { invalidates: [...invalidates] })
  const checkMutation = useApiMutation('hmrcVat.checkReturn', { invalidates: [...invalidates] })
  const payStart = useApiMutation('hmrcPay.start', { invalidates: ['hmrcPay.journeys'] })
  const payCheck = useApiMutation('hmrcPay.check', { invalidates: ['hmrcPay.journeys'] })
  const saveMutation = useApiMutation('hmrcVat.saveDraft', { invalidates: ['hmrcVat.returnForm'] })

  const [step, setStep] = useState<Exclude<VatReturnStep, 'loading' | 'problem' | 'unavailable'>>('choose')
  const [obligationId, setObligationId] = useState<number | null>(startOn)
  const [override, setOverride] = useState(false)
  const [checkingPeriodId, setCheckingPeriodId] = useState<number | null>(null)
  const [entered, setEntered] = useState<Partial<Record<VatBox, number | null>>>({})
  const [typingErrors, setTypingErrors] = useState<Partial<Record<VatBox, string>>>({})
  const [showMissing, setShowMissing] = useState(false)
  /** The draft as the database holds it, from the form or the last save. */
  const [savedDraft, setSavedDraft] = useState<HmrcVatReturnDraftInfo | null>(null)
  /** The period and draft the fields were last filled from. */
  const [loadedFrom, setLoadedFrom] = useState<{ obligationId: number; updatedAt: string | null } | null>(null)
  /** Something was typed since the last save. */
  const [dirty, setDirty] = useState(false)
  // On a Mac, the close button's dot while something typed isn't saved yet (P9.73q, M-097).
  useDocumentEdited(dirty)
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null)
  const [approvedOn, setApprovedOnState] = useState<CivilDate | null>(null)
  const [method, setMethodState] = useState<VatApprovalMethod | ''>('')
  const [methodOther, setMethodOtherState] = useState('')
  const [documentId, setDocumentIdState] = useState<number | null>(null)
  const [approvalErrors, setApprovalErrors] = useState<Partial<Record<VatApprovalField, string>>>({})
  const [serverBoxError, setServerBoxError] = useState<string | null>(null)
  const [ticked, setTicked] = useState(false)
  const [connectionChoice, setConnectionChoice] = useState<number | null>(null)
  const [stepError, setStepError] = useState<string | null>(null)
  const [result, setResult] = useState<HmrcVatSubmitResult | null>(null)
  const [checkingOutcome, setCheckingOutcome] = useState(false)
  const [paying, setPaying] = useState(false)
  const payTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saving = useRef(false)
  const saveAgain = useRef(false)
  /** What a save sends, as of the last render; null when there is nothing to save. */
  const toSave = useRef<HmrcVatSaveDraftInput | null>(null)
  const saveNowRef = useRef<() => void>(() => undefined)
  // Pay now's words and HMRC's status schedule, once there is a receipt to pay from.
  const pay = useApiQuery('hmrcPay.journeys', { clientId }, { enabled: step === 'receipt' })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (payTimer.current) clearTimeout(payTimer.current)
      // A save still waiting for its moment is made as the dialog goes.
      if (saveTimer.current) saveNowRef.current()
    }
  }, [])

  const f: HmrcVatReturnForm | undefined = form.data
  const environment = f?.environment ?? null
  const today = todayInLondon()
  const period = f?.periods.find((p) => p.obligationId === obligationId) ?? null
  const boxes = withWorkedOutBoxes(entered)
  const connected = (f?.connections ?? []).filter((c) => c.status === 'connected').map(({ id, arn }) => ({ id, arn }))
  const connectionId = connectionChoice !== null && connected.some((c) => c.id === connectionChoice) ? connectionChoice : (connected[0]?.id ?? null)
  const canFile = f?.canFile ?? false

  // The live checks: a typing mistake first, then the shared box rules ('missing' only once Next was pressed).
  const boxErrors: Partial<Record<VatBox, string>> = {}
  for (const p of checkVatReturnBoxes(boxes)) {
    if (p.kind === 'missing' && !showMissing) continue
    if (p.kind === 'missing' && VAT_DERIVED_BOXES.includes(p.box)) continue
    boxErrors[p.box] ??= p.message
  }
  for (const box of VAT_ENTERED_BOXES) if (typingErrors[box]) boxErrors[box] = typingErrors[box]
  if (serverBoxError && Object.keys(boxErrors).length === 0) boxErrors.box1 = serverBoxError

  const method_ = method === 'Other' ? methodOther.trim() : method
  const approvalMethodText = method_

  /** Fills the fields from a period's draft, or empties them when it has none. */
  const restore = (d: HmrcVatReturnDraftInfo | null): void => {
    const kept = d?.approval.method ?? null
    const known = VAT_APPROVAL_METHODS.find((m) => m !== 'Other' && m === kept)
    const from: Partial<Record<VatBox, number | null>> = {}
    for (const box of VAT_ENTERED_BOXES) from[box] = d?.boxes[box] ?? null
    setEntered(from)
    setApprovedOnState(d?.approval.approvedOn ?? null)
    setMethodState(known ?? (kept ? 'Other' : ''))
    setMethodOtherState(known || !kept ? '' : kept)
    setDocumentIdState(d?.approval.documentId ?? null)
    setSavedDraft(d)
    setDirty(false)
    setDraftSaveError(null)
    setTypingErrors({})
    setShowMissing(false)
    setApprovalErrors({})
    setServerBoxError(null)
    setTicked(false)
  }

  // A period starts from the draft the form sends. A later reading of the form
  // replaces the fields only when it brings a different draft and nothing has
  // been typed since the last save, so what is on screen is never lost to it.
  const sentDraft = period?.draft ?? null
  if (f && obligationId !== null && (loadedFrom?.obligationId !== obligationId || loadedFrom.updatedAt !== (sentDraft?.updatedAt ?? null))) {
    const another = loadedFrom?.obligationId !== obligationId
    setLoadedFrom({ obligationId, updatedAt: sentDraft?.updatedAt ?? null })
    if (another || (!dirty && result === null && (sentDraft?.updatedAt ?? null) !== (savedDraft?.updatedAt ?? null))) restore(sentDraft)
  }

  // A draft can be saved for a period that can be chosen, until the return is on its way.
  const savable = !!f && period !== null && loadedFrom?.obligationId === period.obligationId && !period.blocked && result?.state !== 'accepted' && step !== 'confirm' && step !== 'submitting' && step !== 'receipt'
  const draftInput: HmrcVatSaveDraftInput | null =
    savable && dirty && period ? { clientId, obligationId: period.obligationId, boxes: draftBoxesOf(entered), approval: { approvedOn, method: method_ || null, documentId } } : null

  const saveNow = async (): Promise<void> => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (saving.current) {
      saveAgain.current = true
      return
    }
    const input = toSave.current
    if (!input) return
    saving.current = true
    toSave.current = null
    if (mounted.current) setDirty(false)
    try {
      const d = await saveMutation.mutateAsync(input)
      if (mounted.current) {
        setSavedDraft(d)
        setDraftSaveError(null)
      }
    } catch (err) {
      // Main's sentence; what was typed stays in the fields and is tried again.
      if (mounted.current) {
        setDirty(true)
        setDraftSaveError(errorMessage(err))
      }
    } finally {
      saving.current = false
      if (saveAgain.current) {
        saveAgain.current = false
        if (mounted.current) saveSoon(0)
      }
    }
  }

  const saveSoon = (wait = VAT_DRAFT_SAVE_DELAY_MS): void => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => saveNowRef.current(), wait)
  }

  useEffect(() => {
    toSave.current = draftInput
    saveNowRef.current = () => void saveNow()
  })

  const choosePeriod = (id: number): void => {
    const p = f?.periods.find((x) => x.obligationId === id)
    if (!p || p.blocked) return
    void saveNow()
    setObligationId(id)
    setOverride(false)
    setStepError(null)
  }

  const sendAnyway = (id: number): void => {
    const p = f?.periods.find((x) => x.obligationId === id)
    if (!p || !p.blocked || !f?.canOverride) return
    void saveNow()
    setObligationId(id)
    setOverride(true)
    setStepError(null)
  }

  const checkPeriod = async (id: number): Promise<void> => {
    setCheckingPeriodId(id)
    try {
      const r = await checkMutation.mutateAsync({ obligationId: id, connectionId })
      if (!mounted.current) return
      if (r.settled.length > 0) toast.success('HMRC has the return', { description: 'The return sent from here arrived, so the period is filed.' })
      else if (!r.blocked) toast.success('The period can be chosen', { description: 'HMRC doesn’t hold a return for it, so one can be sent.' })
      else toast.info('Still checking with HMRC', { description: r.blockedMessage ?? VAT_PERIOD_BLOCKED_TEXT })
      void form.refetch()
    } catch (err) {
      toast.error('HMRC couldn’t be asked just now', { description: errorMessage(err) })
    } finally {
      if (mounted.current) setCheckingPeriodId(null)
    }
  }

  const approvalProblems = (): Partial<Record<VatApprovalField, string>> => {
    const e: Partial<Record<VatApprovalField, string>> = {}
    if (!approvedOn) e.approvedOn = 'Enter the date the client approved these figures.'
    else if (compareDates(approvedOn, today) > 0) e.approvedOn = 'The client can’t have approved the figures after today.'
    if (!method) e.method = 'Choose how the client approved the figures.'
    else if (method === 'Other' && !methodOther.trim()) e.methodOther = 'Say how the client approved the figures.'
    else if (method === 'Other' && methodOther.trim().length > 200) e.methodOther = 'Keep this to 200 characters or fewer.'
    return e
  }

  const next = (): void => {
    setStepError(null)
    if (step === 'choose') {
      if (!period) {
        setStepError('Choose the period the return is for.')
        return
      }
      if (period.blocked && !override) {
        setStepError(period.blockedMessage ?? VAT_PERIOD_BLOCKED_TEXT)
        return
      }
      setStep('enter')
      return
    }
    if (step === 'enter') {
      setShowMissing(true)
      setServerBoxError(null)
      const broken = checkVatReturnBoxes(boxes).length > 0 || VAT_ENTERED_BOXES.some((b) => typingErrors[b])
      if (broken) return
      void saveNow()
      setStep('review')
      return
    }
    if (step === 'review') {
      setStep('approval')
      return
    }
    if (step === 'approval') {
      const e = approvalProblems()
      setApprovalErrors(e)
      if (Object.keys(e).length > 0) return
      void saveNow()
      setTicked(false)
      setStep('declaration')
      return
    }
    if (step === 'declaration') void submit()
  }

  const back = (): void => {
    setStepError(null)
    if (step === 'enter') setStep('choose')
    else if (step === 'review') setStep('enter')
    else if (step === 'approval') setStep('review')
    else if (step === 'declaration') setStep('approval')
    else if (step === 'amend') setStep('choose')
    else if (step === 'refused' && (!result || explainVatRefusal(result).canCorrect)) {
      setTicked(false)
      setStep('enter')
    }
  }

  const submit = async (): Promise<void> => {
    if (step !== 'declaration' || !f || !period || !canFile) return
    if (!ticked) {
      setStepError('Tick the declaration to confirm the client approved the return.')
      return
    }
    if (connectionId === null) {
      setStepError('No agent services account is connected. A partner connects one in Settings → HMRC.')
      return
    }
    if (!complete(boxes) || !approvedOn || !method_) return
    const input: HmrcVatSubmitInput = {
      clientId,
      obligationId: period.obligationId,
      connectionId,
      boxes,
      approval: { approvedOn, method: method_, documentId },
      declaration: { confirmed: true, version: f.declaration.version },
      ...(override ? { override: true } : {})
    }
    const action = 'file this VAT return with HMRC'
    setStep('confirm')
    if (!(await ensureRecentReauth({ action }))) {
      if (!mounted.current) return
      setStep('declaration')
      setStepError('The password wasn’t confirmed, so nothing was sent.')
      return
    }
    if (!mounted.current) return
    setStep('submitting')
    try {
      const r = await withReauth(() => submitMutation.mutateAsync(input), { action })
      if (!mounted.current) return
      // Main removed the draft with the acceptance.
      if (r.state === 'accepted') setSavedDraft(null)
      setResult(r)
      setStep(r.state === 'accepted' ? 'receipt' : r.state)
    } catch (err) {
      if (!mounted.current) return
      // A refusal of the request itself: nothing reached HMRC, so the person can put it right.
      const message = err instanceof ReauthCancelled ? 'The password wasn’t confirmed, so nothing was sent.' : errorMessage(err)
      const field = err instanceof ApiCallError ? err.field : undefined
      if (isApprovalField(field)) {
        const sub = field?.split('.')[1]
        setApprovalErrors(sub === 'documentId' ? { documentId: message } : sub === 'method' ? { [method === 'Other' ? 'methodOther' : 'method']: message } : { approvedOn: message })
        setStep('approval')
      } else if (isBoxField(field)) {
        setServerBoxError(message)
        setStep('enter')
      } else if (field === 'obligationId') {
        setStepError(message)
        setStep('choose')
        void form.refetch()
      } else {
        setStepError(message)
        setStep('declaration')
      }
    }
  }

  const checkOutcome = async (): Promise<void> => {
    if (!period) return
    setCheckingOutcome(true)
    try {
      const r = await checkMutation.mutateAsync({ obligationId: period.obligationId, connectionId })
      if (!mounted.current) return
      const settled = r.settled.find((x) => x.obligationId === period.obligationId)
      if (settled && result) {
        setSavedDraft(null)
        setResult({ ...result, state: 'accepted', vatReturn: settled, message: 'HMRC has the return: it arrived after all.' })
        setStep('receipt')
      } else if (!r.blocked) {
        toast.info('HMRC doesn’t hold a return for this period', { description: 'Nothing arrived, so the return can be sent again.' })
      } else {
        toast.info('Still checking with HMRC', { description: r.blockedMessage ?? VAT_PERIOD_BLOCKED_TEXT })
      }
    } catch (err) {
      toast.error('HMRC couldn’t be asked just now', { description: errorMessage(err) })
    } finally {
      if (mounted.current) setCheckingOutcome(false)
    }
  }

  /** Looks at HMRC's status of a Pay now journey on main's schedule until it is final, or the schedule runs out. */
  const followPayment = (journeyId: number, schedule: readonly number[], at = 0): void => {
    if (payTimer.current) clearTimeout(payTimer.current)
    const wait = schedule[at]
    if (wait === undefined) return
    payTimer.current = setTimeout(() => {
      void (async () => {
        try {
          const r = await payCheck.mutateAsync({ id: journeyId })
          if (!mounted.current) return
          if (!r.heldByHmrc || PAYMENT_FINAL.has(r.journey.status)) {
            if (r.changed && r.journey.status === 'Completed') toast.success('Payment made at HMRC', { description: 'HMRC says the payment was completed.' })
            else if (r.changed && r.journey.status === 'Failed') toast.error('The payment didn’t go through', { description: 'HMRC says the payment failed. Nothing was taken; Pay now can be tried again.' })
            return
          }
        } catch {
          if (!mounted.current) return
        }
        followPayment(journeyId, schedule, at + 1)
      })()
    }, wait)
  }

  const resultBoxes = result?.vatReturn.boxes ?? null
  const resultDirection = step === 'receipt' && resultBoxes ? vatReturnDirection(resultBoxes.box3, resultBoxes.box4) : null
  const payable = step === 'receipt' && resultDirection === 'pay' && resultBoxes !== null && resultBoxes.box5 > 0 && result?.vatReturn.paymentIndicator !== 'DD' && (f?.vatNumber.usable ?? false)

  const startPayment = async (): Promise<void> => {
    if (!payable || !resultBoxes || paying) return
    setPaying(true)
    try {
      const r = await payStart.mutateAsync({ clientId, regime: 'Vat', amountPence: resultBoxes.box5 })
      if (!mounted.current) return
      if (r.opened) {
        toast.success('HMRC’s payment page is open', { description: r.message })
        followPayment(r.journey.id, pay.data?.pollScheduleMs ?? [])
      } else {
        toast.error('HMRC’s payment page wasn’t opened', { description: r.message })
      }
    } catch (err) {
      toast.error('Pay now couldn’t be started', { description: errorMessage(err) })
    } finally {
      if (mounted.current) setPaying(false)
    }
  }

  const closable = step !== 'confirm' && step !== 'submitting'

  const common = {
    clientName: f?.clientName ?? '',
    environment,
    problem: form.error,
    retry: () => void form.refetch(),
    unavailableReason: null as string | null,
    periods: (f?.periods ?? []).map((p) => ({ ...p, chosen: p.obligationId === obligationId, canSendAnyway: p.blocked && (f?.canOverride ?? false) })),
    period,
    choosePeriod,
    override,
    sendAnyway,
    checkPeriod: (id: number) => void checkPeriod(id),
    checkingPeriodId,
    canCheck: canFile && connectionId !== null,
    boxes,
    setBox: (box: VatBox, pence: number | null) => {
      if (VAT_DERIVED_BOXES.includes(box)) return
      setEntered((e) => ({ ...e, [box]: pence }))
      setDirty(true)
      setServerBoxError(null)
    },
    setBoxTypingError: (box: VatBox, message: string | null) =>
      setTypingErrors((e) => {
        if (message) return { ...e, [box]: message }
        if (!(box in e)) return e
        const { [box]: _gone, ...rest } = e
        return rest
      }),
    boxErrors,
    direction: boxes.box3 !== null && boxes.box4 !== null ? vatReturnDirection(boxes.box3, boxes.box4) : null,
    draftNote: savedDraft && result?.state !== 'accepted' ? { preparedBy: savedDraft.preparedBy?.name ?? null, savedAt: savedDraft.updatedAt } : null,
    draftSaveError,
    fieldLeft: () => {
      if (dirty) saveSoon()
    },
    approvedOn,
    setApprovedOn: (d: CivilDate | null) => {
      setApprovedOnState(d)
      setDirty(true)
      setApprovalErrors(({ approvedOn: _gone, ...rest }) => rest)
    },
    method,
    setMethod: (m: VatApprovalMethod) => {
      setMethodState(m)
      setDirty(true)
      setApprovalErrors(({ method: _a, methodOther: _b, ...rest }) => rest)
    },
    methodOther,
    setMethodOther: (v: string) => {
      setMethodOtherState(v)
      setDirty(true)
      setApprovalErrors(({ methodOther: _gone, ...rest }) => rest)
    },
    documentId,
    setDocumentId: (id: number | null) => {
      setDocumentIdState(id)
      setDirty(true)
      setApprovalErrors(({ documentId: _gone, ...rest }) => rest)
    },
    documents: (docs.data?.documents ?? []).filter((d) => d.present).map((d) => ({ id: d.id, label: `${d.fileName} (${d.categoryLabel})` })),
    approvalErrors,
    today,
    approvalMethodText,
    declaration: f?.declaration ?? null,
    declarationTicked: ticked,
    setDeclarationTicked: (v: boolean) => {
      setTicked(v)
      setStepError(null)
    },
    canFile,
    connections: connected,
    connectionId,
    setConnectionId: setConnectionChoice,
    submitEnabled: ticked && canFile && connectionId !== null,
    stepError,
    next,
    back,
    submit: () => void submit(),
    showAmending: () => {
      setStepError(null)
      setStep('amend')
    },
    result,
    resultDirection,
    refusal: step === 'refused' && result ? explainVatRefusal(result) : null,
    payNow: payable ? { label: pay.data?.payNowLabel ?? PAY_NOW_WORDS, paying, onPay: () => void startPayment() } : null,
    checkOutcome: () => void checkOutcome(),
    checkingOutcome,
    closable,
    close: () => {
      if (!closable) return
      void saveNow()
      onClose()
    }
  }

  if (form.isPending) return { ...common, step: 'loading' }
  if (form.isError) return { ...common, step: 'problem' }
  if (step === 'choose' && f) {
    if (!f.vatNumber.usable) return { ...common, step: 'unavailable', unavailableReason: f.vatNumber.problem ?? 'The client’s record holds no VAT number HMRC’s Making Tax Digital service takes. Add it to the record first.' }
    if (f.periods.length === 0) return { ...common, step: 'unavailable', unavailableReason: 'No VAT period is ready for a return: HMRC holds no open period for this client that has ended. Use Refresh from HMRC on the tab to read HMRC’s periods again.' }
  }
  return { ...common, step }
}
