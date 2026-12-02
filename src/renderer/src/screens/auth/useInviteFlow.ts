/**
 * Joining the practice with an invitation code: state and actions for
 * InviteFlowView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the auth domain.
 *
 * Two steps:
 *  - the code: `auth.checkInvite` with the code as typed (in capitals, and
 *    kept when the person comes back to it), checked first with
 *    `normaliseInviteCode` so a code of the wrong shape says so without
 *    asking; a refusal is shown under the box, and typing clears it;
 *  - the details, once the code is checked: who the invitation is for, the
 *    name and the username it offers (both changeable) and a password typed
 *    twice, checked first with `usernameProblem` and `passwordProblem`;
 *    `auth.acceptInvite` signs the person in, invalidating through
 *    SESSION_QUERIES, remembers the username on this PC and clears the
 *    sign-out notice. A refusal about a field other than the code shows under
 *    it; any other is shown above Create my account.
 *
 * Each step starts afresh each time it is shown, as when each was its own
 * component: the details start from the invitation just checked, Use a
 * different code goes back to the code with no problem shown, and a refusal
 * of the details that arrives after it is dropped.
 *
 *   const flow = useInviteFlow(onBack)
 *   <InviteFlowView {...flow} />
 */
import { useState } from 'react'
import type { InvitePreview } from '@shared/contracts/auth'
import { normaliseInviteCode, passwordProblem, usernameProblem } from '@shared/domain/auth'
import { SESSION_QUERIES } from '@renderer/components/session/useIdleWarning'
import { useApiMutation } from '@renderer/lib/api'
import { rememberUsername, setSignOutNotice } from '@renderer/stores/session'

/** The code step, drawn until the code is checked. */
export interface InviteCodeStep {
  /** As typed, in capitals; kept when the person comes back from the details. */
  code: string
  /** Typing in the box; clears the problem. */
  setCode: (value: string) => void
  /** Under the box: the code's shape is wrong, or the main process refused it. */
  error: string | null
  /** Check the code (and Enter in the box). */
  submit: () => void
  /** The code is being checked. */
  checking: boolean
  /** Back to the sign-in page. */
  back: () => void
}

/** The details step, drawn once the code is checked. */
export interface InviteDetailsStep {
  /** Who the invitation is for, who sent it, and when it expires. */
  preview: InvitePreview
  name: string
  setName: (value: string) => void
  username: string
  setUsername: (value: string) => void
  password: string
  setPassword: (value: string) => void
  /** The password typed again. */
  again: string
  setAgain: (value: string) => void
  /** Problems by field (`name`, `username`, `password`, `again`), and `form` for one about none of them. */
  errors: Record<string, string>
  /** Create my account (and Enter in the form). */
  submit: () => void
  /** The account is being made. */
  creating: boolean
  /** Use a different code: back to the code step, the code kept as typed. */
  back: () => void
}

export interface InviteFlowState {
  codeStep: InviteCodeStep
  /** The details step once the code is checked; null while the code step is shown. */
  details: InviteDetailsStep | null
}

export function useInviteFlow(onBack: () => void): InviteFlowState {
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [preview, setPreview] = useState<InvitePreview | null>(null)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  /** The details step afresh, for the invitation just checked. */
  const openDetails = (found: InvitePreview): void => {
    setName(found.name)
    setUsername(found.suggestedUsername)
    setPassword('')
    setAgain('')
    setErrors({})
    setPreview(found)
  }

  const check = useApiMutation('auth.checkInvite', { onSuccess: (data) => openDetails(data), onError: (err) => setCodeError(err.message) })
  const accept = useApiMutation('auth.acceptInvite', {
    invalidates: SESSION_QUERIES,
    onSuccess: (_data, req) => {
      rememberUsername(req.username)
      setSignOutNotice(null)
    }
  })

  const submitCode = (): void => {
    if (!normaliseInviteCode(code)) {
      setCodeError('An invitation code has 12 letters and numbers, like ABCD-EFGH-JKMN.')
      return
    }
    setCodeError(null)
    check.mutate({ code })
  }

  const submitDetails = (): void => {
    const found: Record<string, string> = {}
    if (!name.trim()) found.name = 'Enter your name.'
    const u = usernameProblem(username)
    if (u) found.username = u
    const p = passwordProblem(password, { username, name })
    if (p) found.password = p
    else if (password !== again) found.again = 'The two passwords don’t match.'
    setErrors(found)
    if (Object.keys(found).length > 0) return
    // The refusal is handled per call, so one that arrives after Use a different code is dropped (backToCode resets the mutation).
    accept.mutate(
      { code, name: name.trim(), username: username.trim(), password },
      { onError: (err) => setErrors(err.field && err.field !== 'code' ? { [err.field]: err.message } : { form: err.message }) }
    )
  }

  const backToCode = (): void => {
    accept.reset()
    setCodeError(null)
    setPreview(null)
  }

  return {
    codeStep: {
      code,
      setCode: (value) => {
        setCode(value.toUpperCase())
        setCodeError(null)
      },
      error: codeError,
      submit: submitCode,
      checking: check.isPending,
      back: onBack
    },
    details: preview
      ? {
          preview,
          name,
          setName,
          username,
          setUsername,
          password,
          setPassword,
          again,
          setAgain,
          errors,
          submit: submitDetails,
          creating: accept.isPending,
          back: backToCode
        }
      : null
  }
}
