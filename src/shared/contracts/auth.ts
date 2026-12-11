/**
 * Sign-in, sessions, people, invitations, the firm's details and first-run
 * setup. Owned by the auth domain.
 *
 * The session lives in the main process, bound to the window that signed in;
 * the renderer never holds a token. The rules both processes share (password
 * and username rules, idle choices, invitation codes, the firm's reference
 * checks) live in src/shared/domain/auth.ts, imported from there, so the
 * screens check as you type and the main process checks again before saving;
 * this file passes on their types and holds the request and response shapes
 * and the channels.
 */
import type { FirmDetails, FirmField, SetupStepId, SignInOutcome } from '../domain/auth'
import type { Actor, Role } from '../domain/roles'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type * from '../domain/auth'

// ── Status and sign-in ──────────────────────────────────────────────────────

export interface AuthStatus {
  /** Nobody can sign in yet: a new installation, so the first-run wizard shows. */
  setupNeeded: boolean
  /** The first-run wizard has been finished (or a practice existed before it). */
  setupComplete: boolean
  signedIn: boolean
  /** The person signed in on this window, or null. */
  actor: Actor | null
  /** The practice's name from Settings → Firm, or null before setup. */
  firmName: string | null
  /**
   * Set only while the practice's data is closed on this PC after the last
   * sign-out (07 §53.10): the sign-in screen then shows one quiet line under
   * the form. Absent while the data is open (the few seconds after a sign-out,
   * or with `keep-open`), and the screen is today's.
   */
  practiceData?: PracticeDataStatus
}

/**
 * The practice's data while it is closed (07 §53.5, §53.10). "Closed", never
 * "locked": the PC still holds the key until stage 2 (OD-94). The main process
 * judges the backup when it answers; the screen only words what it is given.
 */
export interface PracticeDataStatus {
  /**
   * 'off' while automatic backups are turned off; 'overdue' when the
   * automatic backup is over a day late; otherwise 'on'.
   */
  automaticBackup: 'on' | 'off' | 'overdue'
  /** When the last automatic backup was made (ISO 8601 UTC), or null before the first. */
  lastAutomaticBackupAt: string | null
}

export interface SignInInput {
  username: string
  password: string
  /**
   * The code from the person's authenticator app, when their second factor
   * is on: the screen sends the password again with it, after an answer
   * that asked for it (SignInResult.secondFactor).
   */
  code?: string
}

/** A person whose password is temporary (a partner reset it): they choose a new one before anything else. */
export interface PasswordChangeNeeded {
  username: string
  name: string
  /** Their second factor is on, so choosing the new password asks for a code too. */
  secondFactor?: boolean
}

/** The password was right and the person's second factor is on: the code is needed before a session starts. */
export interface SecondFactorNeeded {
  username: string
  name: string
}

export interface SignInResult extends AuthStatus {
  /**
   * Set when the password was right but temporary. No session was started:
   * the person chooses a new password with auth.completePasswordChange.
   */
  passwordChange?: PasswordChangeNeeded
  /** Set when the password was right but a code from the authenticator app is needed. No session was started. */
  secondFactor?: SecondFactorNeeded
}

export interface CompletePasswordChangeInput {
  username: string
  /** The temporary password the partner set. */
  currentPassword: string
  newPassword: string
  /** The authenticator app's code, when the person's second factor is on. */
  code?: string
}

export interface SignOutInput {
  /** 'idle' when the idle warning ran out (the session is recorded as ended for that). */
  reason?: 'idle'
}

/** The signed-in window's session, for the idle warning and password re-entry. */
export interface SessionInfo {
  signedInAt: string
  /** The last time the person used the app (input, not background reads). */
  lastActiveAt: string
  /** Minutes without use before sign-out. */
  idleMinutes: number
  /** Until when the password was last confirmed (auth.reauth or sign-in), or null. */
  reauthUntil: string | null
}

export interface ReauthInput {
  password: string
}

export interface ReauthResult {
  /** Protected actions are open until then (ISO 8601 UTC). */
  until: string
}

// ── Invitations (accepted on this PC) ───────────────────────────────────────

export interface InviteCodeInput {
  /** As typed: case, spaces and dashes don't matter. */
  code: string
}

export interface InvitePreview {
  name: string
  email: string | null
  role: Role
  firmName: string | null
  invitedBy: string | null
  expiresAt: string
  /** A username that is free, made from the name: 'jane.smith'. */
  suggestedUsername: string
}

export interface AcceptInviteInput {
  code: string
  name: string
  username: string
  password: string
}

export interface DevFirstUser {
  username: string
  name: string
}

// ── Your sign-in ────────────────────────────────────────────────────────────

export interface SignInEvent {
  id: number
  at: string
  username: string
  outcome: SignInOutcome
  /** A plain sentence when there is more to say ('Locked after 5 wrong passwords in a row'). */
  detail: string | null
}

export interface IdlePolicy {
  /** The practice's setting (a partner chooses it in Settings → People): the default and the longest allowed. */
  practiceMinutes: number
  /** The person's own, shorter choice, or null to use the practice's. */
  ownMinutes: number | null
  /** What applies: the person's choice when it is shorter, otherwise the practice's. */
  effectiveMinutes: number
}

export interface Account {
  id: number
  username: string
  name: string
  email: string | null
  role: Role
  createdAt: string
  lastSignInAt: string | null
  passwordChangedAt: string | null
  idle: IdlePolicy
  /** The person's own latest sign-in attempts, newest first. */
  recentSignIns: SignInEvent[]
}

export interface ChangePasswordInput {
  currentPassword: string
  newPassword: string
}

export interface SetOwnIdleInput {
  /** One of IDLE_CHOICES no longer than the practice's setting, or null for the practice's. */
  minutes: number | null
}

/**
 * Touch ID on a Mac (OD-133 (b), P9.68i): signing back in after the idle
 * sign-out, for the same person, if they turned it on for themselves on this
 * Mac. Off a Mac `available` is always false (src/main/auth/touch-id.ts).
 */
export interface TouchIdSetting {
  /** A Mac whose macOS can ask for Touch ID now. */
  available: boolean
  /** The person's own choice on this Mac (off by default). */
  on: boolean
}

export interface SetTouchIdInput {
  on: boolean
}

/** Whether the sign-in card offers Use Touch ID beside the password. */
export interface TouchIdOffer {
  offer: boolean
}

// ── The second factor (an authenticator app's code at sign-in) ─────────────

export interface SecondFactorStatus {
  /** Set up and confirmed: signing in asks for a code. */
  on: boolean
  /** Set up but not confirmed with a first code yet. */
  settingUp: boolean
  turnedOnAt: string | null
}

/** A new second factor, before its first code. The secret is shown this once. */
export interface SecondFactorSetup {
  /** The secret to type into the app, in groups of four: 'ABCD EFGH …'. */
  secret: string
  /** The otpauth:// link the app reads from a QR code. */
  otpauthUri: string
  status: SecondFactorStatus
}

export interface SecondFactorCodeInput {
  /** As typed: spaces don't matter. */
  code: string
}

// ── People (partners) ───────────────────────────────────────────────────────

/** Where a person's second factor stands: none, set up but not confirmed with a first code, or on. */
export type SecondFactorState = 'off' | 'setting_up' | 'on'

export interface Person {
  id: number
  username: string
  name: string
  email: string | null
  role: Role
  /** False when a partner has turned their access off. */
  active: boolean
  locked: boolean
  lockedAt: string | null
  /** When a lock lifts by itself (only when no other partner could lift it), else null. */
  selfUnlocksAt: string | null
  /** A partner set a temporary password; they choose their own at next sign-in. */
  mustChangePassword: boolean
  /** Wrong passwords in a row since the last good one. */
  failedSignIns: number
  lastSignInAt: string | null
  createdAt: string
  /** Signed in on this PC right now. */
  signedIn: boolean
  /** Clients they look after day to day, and clients they are the responsible partner for. */
  clients: { assigned: number; responsible: number }
  /** Their second factor at sign-in (never its secret): a partner can turn it off for a lost phone. */
  secondFactor: SecondFactorState
  isYou: boolean
}

export interface PendingInvite {
  id: number
  name: string
  email: string | null
  role: Role
  invitedBy: string | null
  createdAt: string
  expiresAt: string
  expired: boolean
}

export interface PeopleOverview {
  people: Person[]
  /** Invitations not yet used: waiting, or expired in the last 30 days (they can be renewed). */
  invites: PendingInvite[]
  idle: { practiceMinutes: number }
  /** Wrong passwords in a row before an account locks. */
  lockAfter: number
}

export interface DirectoryPerson {
  id: number
  name: string
  role: Role
}

export interface InviteInput {
  name: string
  email?: string | null
  role: Role
  /** One of INVITE_EXPIRY_CHOICES. */
  expiresInDays: number
}

export interface InviteCreated {
  invite: PendingInvite
  /** The code to give the person, 'ABCD-EFGH-JKMN'. Shown once: only a hash is kept. */
  code: string
}

export interface RenewInviteInput {
  id: number
  expiresInDays?: number
}

export interface PersonIdInput {
  id: number
}

export interface SetRoleInput {
  id: number
  role: Role
}

export interface SetAccessInput {
  id: number
  active: boolean
}

export interface ResetPasswordInput {
  id: number
  temporaryPassword: string
}

export interface UpdatePersonInput {
  id: number
  name: string
  email?: string | null
}

/** Something in the practice under a person, which stops them being removed. */
export interface PersonLink {
  /** A plain phrase with the count: '12 clients they look after'. */
  label: string
  count: number
}

export interface RemovalCheck {
  canRemove: boolean
  links: PersonLink[]
  /** Why not, in a sentence, when canRemove is false. */
  reason: string | null
}

export interface SetIdlePolicyInput {
  minutes: number
}

// ── Firm details ────────────────────────────────────────────────────────────

/** What a form sends: the name, and any other field it shows (fields left out keep their value). */
export type FirmInput = { name: string } & Partial<Record<Exclude<FirmField, 'name'>, string | null>>

export interface FirmView {
  /** Null before the firm's details are first saved. */
  details: FirmDetails | null
  /** References kept with a note because they don't pass their check. */
  warnings: Partial<Record<FirmField, string>>
  /** Partners and managers change the firm's details. */
  canEdit: boolean
}

// ── First-run setup ─────────────────────────────────────────────────────────

/** The steps other domains fill, which they can tell the wizard about (registerSetupProbe). */
export type ProbedSetupStep = 'recovery' | 'vault' | 'licence' | 'import'

/**
 * done     its work is done (read from the records wherever that is possible)
 * skipped  the wizard moved past it and its work isn't done
 * passed   the wizard moved past it; the app can't tell whether its work was done
 * todo     not reached yet
 */
export type SetupStepState = 'done' | 'skipped' | 'passed' | 'todo'

export interface SetupStatus {
  complete: boolean
  /** Nobody can sign in yet. */
  firstRun: boolean
  firm: FirmDetails | null
  /** Where the wizard carries on from after a restart. */
  resumeAt: SetupStepId
  steps: Array<{ id: SetupStepId; state: SetupStepState }>
}

export interface FirstPartnerInput {
  /** The firm's name; may be left out once setup.saveFirm has saved the firm's details. */
  firmName?: string
  name: string
  username: string
  email?: string | null
  password: string
}

export interface SetupProgressInput {
  /** The step the wizard is now showing. */
  at: SetupStepId
}

// ── The channels ────────────────────────────────────────────────────────────

export interface AuthContract {
  /** Who is signed in on this window, and whether setup is needed. */
  'auth.status': ChannelSpec<void, AuthStatus>
  'auth.signIn': ChannelSpec<SignInInput, SignInResult>
  /** A temporary password is swapped for the person's own, then they are signed in. */
  'auth.completePasswordChange': ChannelSpec<CompletePasswordChangeInput, AuthStatus>
  'auth.signOut': ChannelSpec<SignOutInput | void, AuthStatus>
  /** The person used the app (the renderer reports input, at most every 30 seconds). */
  'auth.activity': ChannelSpec<void, SessionInfo>
  'auth.session': ChannelSpec<void, SessionInfo>
  /** The password again, for a protected action: opens them for REAUTH_MINUTES on this session. */
  'auth.reauth': ChannelSpec<ReauthInput, ReauthResult>
  /** An invitation code typed on the sign-in screen: who it is for. */
  'auth.checkInvite': ChannelSpec<InviteCodeInput, InvitePreview>
  /** The invited person chooses a username and password, and is signed in. Single use. */
  'auth.acceptInvite': ChannelSpec<AcceptInviteInput, AuthStatus>
  /** Development builds only (refused in an installed copy): the first partner, to fill in the sign-in screen. */
  'dev.firstUser': ChannelSpec<void, DevFirstUser | null>
  /** Mac only: whether this window may sign its person back in with Touch ID after the idle sign-out. False everywhere else. */
  'touchId.offer': ChannelSpec<void, TouchIdOffer>
  /** Mac only: asks macOS for Touch ID and signs the same person back in; refused where touchId.offer is false, or when the prompt fails. */
  'touchId.signIn': ChannelSpec<void, AuthStatus>

  'account.get': ChannelSpec<void, Account>
  'account.changePassword': ChannelSpec<ChangePasswordInput, Account>
  'account.setIdle': ChannelSpec<SetOwnIdleInput, Account>
  /** Whether the person's second factor at sign-in is on, or being set up. */
  'account.secondFactor': ChannelSpec<void, SecondFactorStatus>
  /** Starts setting up the second factor: a new secret, shown this once. Needs the password confirmed (auth.reauth). */
  'account.beginSecondFactor': ChannelSpec<void, SecondFactorSetup>
  /** The first code from the authenticator app turns the second factor on. */
  'account.confirmSecondFactor': ChannelSpec<SecondFactorCodeInput, SecondFactorStatus>
  /** Turns the person's own second factor off, or stops a setup. Needs the password confirmed (auth.reauth). */
  'account.turnOffSecondFactor': ChannelSpec<void, SecondFactorStatus>
  /** Touch ID after the idle sign-out on this Mac: whether it can be offered, and the person's own choice. */
  'touchId.setting': ChannelSpec<void, TouchIdSetting>
  /** Turns it on (needs the password confirmed, auth.reauth; a Mac where macOS can ask) or off, on this Mac. */
  'touchId.setChoice': ChannelSpec<SetTouchIdInput, TouchIdSetting>

  'people.list': ChannelSpec<void, PeopleOverview>
  /** Active people by name, for choosing who does something (any signed-in person). */
  'people.directory': ChannelSpec<void, DirectoryPerson[]>
  'people.invite': ChannelSpec<InviteInput, InviteCreated>
  'people.renewInvite': ChannelSpec<RenewInviteInput, InviteCreated>
  'people.cancelInvite': ChannelSpec<PersonIdInput, PeopleOverview>
  'people.update': ChannelSpec<UpdatePersonInput, Person>
  'people.setRole': ChannelSpec<SetRoleInput, Person>
  'people.setAccess': ChannelSpec<SetAccessInput, Person>
  'people.unlock': ChannelSpec<PersonIdInput, Person>
  /** Needs the partner's password confirmed in the last REAUTH_MINUTES (auth.reauth). */
  'people.resetPassword': ChannelSpec<ResetPasswordInput, Person>
  'people.removalCheck': ChannelSpec<PersonIdInput, RemovalCheck>
  'people.remove': ChannelSpec<PersonIdInput, PeopleOverview>
  'people.setIdlePolicy': ChannelSpec<SetIdlePolicyInput, PeopleOverview>
  /** A partner turns off someone's second factor (a lost phone). Needs the partner's password confirmed (auth.reauth). */
  'people.turnOffSecondFactor': ChannelSpec<PersonIdInput, PeopleOverview>

  'firm.get': ChannelSpec<void, FirmView>
  'firm.update': ChannelSpec<FirmInput, FirmView>

  /** The wizard's state: anyone while nobody can sign in, then partners. */
  'setup.status': ChannelSpec<void, SetupStatus>
  /** Only while nobody can sign in: the firm's details, from the wizard's first step. */
  'setup.saveFirm': ChannelSpec<FirmInput, SetupStatus>
  /** Only while nobody can sign in: creates the first partner (saving the firm's name if given) and signs them in. */
  'setup.createFirstPartner': ChannelSpec<FirstPartnerInput, AuthStatus>
  /** Where the wizard is, so it carries on there after a restart. */
  'setup.progress': ChannelSpec<SetupProgressInput, SetupStatus>
  /** A partner finishes the first-run wizard. */
  'setup.finish': ChannelSpec<void, AuthStatus>
}

export const authChannels = {
  'auth.status': { kind: 'read', auth: 'public' },
  'auth.signIn': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'auth.completePasswordChange': { kind: 'write', auth: 'public', allowWhenReadOnly: true },
  'auth.signOut': { kind: 'write', auth: 'public', allowWhenReadOnly: true, audited: false },
  'auth.activity': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'auth.session': { kind: 'read' },
  'auth.reauth': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'auth.checkInvite': { kind: 'read', auth: 'public' },
  'auth.acceptInvite': { kind: 'write', auth: 'public', allowWhenReadOnly: true },
  'dev.firstUser': { kind: 'read', auth: 'public' },
  'touchId.offer': { kind: 'read', auth: 'public' },
  'touchId.signIn': { kind: 'write', auth: 'public', audited: false },

  'account.get': { kind: 'read' },
  'account.changePassword': { kind: 'write', allowWhenReadOnly: true },
  'account.setIdle': { kind: 'write', allowWhenReadOnly: true },
  'account.secondFactor': { kind: 'read' },
  'account.beginSecondFactor': { kind: 'write', allowWhenReadOnly: true },
  'account.confirmSecondFactor': { kind: 'write', allowWhenReadOnly: true },
  'account.turnOffSecondFactor': { kind: 'write', allowWhenReadOnly: true },
  'touchId.setting': { kind: 'read' },
  'touchId.setChoice': { kind: 'write' },

  'people.list': { kind: 'read' },
  'people.directory': { kind: 'read' },
  'people.invite': { kind: 'write', allowWhenReadOnly: true },
  'people.renewInvite': { kind: 'write', allowWhenReadOnly: true },
  'people.cancelInvite': { kind: 'write', allowWhenReadOnly: true },
  'people.update': { kind: 'write', allowWhenReadOnly: true },
  'people.setRole': { kind: 'write', allowWhenReadOnly: true },
  'people.setAccess': { kind: 'write', allowWhenReadOnly: true },
  'people.unlock': { kind: 'write', allowWhenReadOnly: true },
  'people.resetPassword': { kind: 'write', allowWhenReadOnly: true },
  'people.removalCheck': { kind: 'read' },
  'people.remove': { kind: 'write', allowWhenReadOnly: true },
  'people.setIdlePolicy': { kind: 'write', allowWhenReadOnly: true },
  'people.turnOffSecondFactor': { kind: 'write', allowWhenReadOnly: true },

  'firm.get': { kind: 'read' },
  'firm.update': { kind: 'write', allowWhenReadOnly: true },

  'setup.status': { kind: 'read', auth: 'public' },
  'setup.saveFirm': { kind: 'write', auth: 'public', allowWhenReadOnly: true },
  'setup.createFirstPartner': { kind: 'write', auth: 'public', allowWhenReadOnly: true },
  'setup.progress': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'setup.finish': { kind: 'write', allowWhenReadOnly: true }
} as const satisfies ChannelTable<AuthContract>
