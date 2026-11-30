/**
 * The Licence screen: state and actions for LicenceScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * licence domain.
 *
 * The channels:
 *  - `licence.status` (through useLicenceStatus()): where the licence
 *    stands, the notices that apply now, and whether this copy can check
 *    keys.
 *  - `licence.keys`: the keys entered on this PC and its machine code, read
 *    once the licence has been read (as the screen did before the split).
 *
 * The screen saves nothing itself: the key box (KeyEntry, through
 * useKeyEntry()) enters a key and invalidates through LICENCE_QUERIES.
 *
 * Also here: the header's words for where the licence stands, the firm's
 * own name (shown while no key names the firm), whether the key box is
 * offered (to partners and managers, on a copy that can check keys), the
 * email to Bitopi about buying or renewing, and copying the machine code.
 *
 *   const s = useLicenceScreen()
 *   <LicenceScreenView {...s} keyEntry={s.keyBox && <KeyEntry development={s.keyBox.development} />} />
 */
import type { LicenceKeyRecord, LicenceStatus } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import { licenceLabel } from '@shared/domain/licence-keys'
import { SUPPORT_EMAIL } from '@shared/product'
import { useCanEnterKeys, useLicenceStatus } from '@renderer/components/licence/useLicence'
import { toast } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useAuthStatus } from '@renderer/stores/session'

/** The header's subtitle until the licence has been read. */
const READING_SUBTITLE = 'The licence, its validity and key entry'

/** Why something couldn't be read, with Try again. */
export interface LicenceScreenProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface LicenceScreenState {
  /** The header's subtitle: where the licence stands once read, what the screen is for before. */
  subtitle: string
  /** Why the licence couldn't be read; null otherwise. */
  problem: LicenceScreenProblem | null
  /** The licence, once read (null while it is read, or when it couldn't be). */
  licence: LicenceStatus | null
  /** The firm's own name (Settings → Firm details), shown while no key names the firm. */
  firmName: string | null
  /** The key box's props while this person enters keys (partners and managers) and this copy can check them; null otherwise. */
  keyBox: { development: boolean } | null
  /** The keys entered on this PC, newest first, once read. */
  keys: { list: readonly LicenceKeyRecord[]; canEnterKeys: boolean } | null
  /** Why the keys couldn't be read; null otherwise. */
  keysProblem: LicenceScreenProblem | null
  /** This PC's machine code, once read. */
  machineCode: string | null
  /** Email Bitopi about buying or renewing, naming whose licence it is. */
  emailSupport: () => void
  /** Copy the machine code, saying whether it worked. */
  copyMachineCode: () => void
}

/** Where the licence stands, in the header's words. */
function subtitleFor(s: LicenceStatus): string {
  if (s.state === 'trial') return s.licensedTo && s.pendingFrom ? `On the free trial; licensed to ${s.licensedTo} from ${formatCivilDate(s.pendingFrom)}` : 'On the free trial'
  if (s.state === 'trial_expired') return 'The free trial has ended'
  if (s.state === 'grace') return s.licensedTo ? `The licence for ${s.licensedTo} has ended: grace until ${formatCivilDate(s.graceEndsOn)}` : 'The licence has ended'
  if (s.state === 'expired') return s.licensedTo ? `The licence for ${s.licensedTo} has ended` : 'The licence has ended'
  return licenceLabel(s)
}

/** The email to Bitopi, its subject naming the licence holder, or the firm while no key names one. */
function supportMailto(licensedTo: string | null, firmName: string | null): string {
  const holder = licensedTo ? licensedTo : firmName
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`AETERNA CRM licence${holder ? ` for ${holder}` : ''}`)}`
}

async function copyCode(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code)
    toast.success('Machine code copied')
  } catch {
    toast.error('The machine code couldn’t be copied', { description: 'Select it and copy it with Ctrl+C instead.' })
  }
}

export function useLicenceScreen(): LicenceScreenState {
  const status = useLicenceStatus()
  const firmName = useAuthStatus().data?.firmName ?? null
  const canEnter = useCanEnterKeys()
  const licence = status.isError ? null : (status.data ?? null)
  const keys = useApiQuery('licence.keys', undefined, { enabled: licence !== null })
  const machineCode = keys.data?.machineCode ?? null

  return {
    subtitle: licence ? subtitleFor(licence) : READING_SUBTITLE,
    problem: status.isError ? { error: status.error, retry: () => void status.refetch(), retrying: status.isFetching } : null,
    licence,
    firmName,
    keyBox: licence?.configured && canEnter ? { development: licence.development } : null,
    keys: keys.data ? { list: keys.data.keys, canEnterKeys: keys.data.canEnterKeys } : null,
    keysProblem: keys.isError ? { error: keys.error, retry: () => void keys.refetch(), retrying: keys.isFetching } : null,
    machineCode,
    emailSupport: () => void window.open(supportMailto(licence?.licensedTo ?? null, firmName)),
    copyMachineCode: () => {
      if (machineCode) void copyCode(machineCode)
    }
  }
}
