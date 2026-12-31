/**
 * Onboarding a client (block 11G, 08 §9; OD-155): the checklist of a client
 * whose status is Onboarding, making them Active, whom to ask again, and the
 * practice's own list of steps. Owned by the intake domain. The gaps in a
 * client's record have channels of their own (`onboarding.*`, compliance).
 *
 * Every channel here answers `unavailable` while the `onboarding` switch is
 * off (src/shared/files-and-messages.ts). Staff see their own clients'.
 */
import type { PersonRef } from './clients'
import type { CivilDate } from '../domain/dates'
import type { OnboardingState, StepAsked, StepDefinition, StepKind, StepState } from '../domain/onboarding'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export interface OnboardingStepFile {
  id: number
  /** The client's file; null once the app has no such file. */
  fileId: number | null
  name: string
}

export interface OnboardingStep {
  id: number
  key: string
  label: string
  about: string | null
  kind: StepKind
  asked: StepAsked
  required: boolean
  expectedDays: number
  state: StepState
  /** The step it waits for, while that one isn't settled. */
  waitsFor: string | null
  /** The day its turn came; null while it waits for another. */
  openSince: CivilDate | null
  dueOn: CivilDate | null
  stalled: boolean
  /** For `record`: what the client's record still lacks. */
  lacks: string[]
  /** Why it isn't needed. */
  reason: string | null
  settledBy: string | null
  settledAt: string | null
  /** When the client was last asked for it, and how many times they have been. */
  lastAskedOn: CivilDate | null
  timesAsked: number
  files: OnboardingStepFile[]
  /** What a person may say of it now; empty for one that only the record settles. */
  can: StepState[]
}

export interface OnboardingClient {
  id: number
  code: string
  name: string
  assignedTo: PersonRef | null
}

export interface ClientOnboarding {
  id: number
  client: OnboardingClient
  state: OnboardingState
  startedOn: CivilDate
  endedAt: string | null
  /** For one that was ended early: by whom, why, and what was left. */
  override: { by: string | null; reason: string; left: string[] } | null
  steps: OnboardingStep[]
  /** The required steps that still hold the client, by their names. */
  left: string[]
  /** What this person may do now: make the client Active; do so with a reason; or neither, since only a partner may while no AML check is on file, or a manager otherwise. */
  finish: 'ready' | 'reason' | 'partner' | 'manager' | null
  /** Files that came from the client since it started and are on no step, the newest first. */
  arrived: Array<{ fileId: number; name: string; addedAt: string }>
}

/** A client in the list of those being onboarded. */
export interface OnboardingRow {
  client: OnboardingClient
  startedOn: CivilDate
  settled: number
  steps: number
  /** The names of the required steps that are open now, as opposed to waiting for another. */
  open: string[]
  stalled: string[]
  /** Something was received that nobody has looked at. */
  toVerify: number
  ready: boolean
}

/** Somebody to ask again. */
export interface OnboardingChaser {
  client: OnboardingClient
  steps: Array<{ id: number; label: string; about: string | null; openSince: CivilDate; lastAskedOn: CivilDate | null; timesAsked: number }>
}

export interface OnboardingSettings {
  steps: StepDefinition[]
  chaseDays: number
}

export interface SetStepInput {
  id: number
  state: StepState
  /** Why it isn't needed; asked for with `not_needed`. */
  reason?: string | null
}

export interface OnboardingContract {
  /** The clients being onboarded. */
  'clientOnboarding.list': ChannelSpec<void, OnboardingRow[]>
  /** A client's checklist: the open one, or the last there was. Null when there never was one. */
  'clientOnboarding.get': ChannelSpec<{ clientId: number }, ClientOnboarding | null>
  /** Settles a step by hand, or opens it again. Refused for one the app reads off the record, but for *received*. */
  'clientOnboarding.setStep': ChannelSpec<SetStepInput, ClientOnboarding>
  /** Puts files of the client's on a step, which is then received. */
  'clientOnboarding.addFiles': ChannelSpec<{ id: number; fileIds: number[] }, ClientOnboarding>
  'clientOnboarding.removeFile': ChannelSpec<{ id: number }, ClientOnboarding>
  /** Makes the client Active. With steps left it takes a reason and a manager, or a partner while no AML check is on file. */
  'clientOnboarding.finish': ChannelSpec<{ clientId: number; reason?: string | null }, ClientOnboarding>
  /** Whom to ask again, those who have waited longest first. */
  'clientOnboarding.chasers': ChannelSpec<void, OnboardingChaser[]>
  /** Notes that the client was asked for these steps today. */
  'clientOnboarding.asked': ChannelSpec<{ clientId: number; stepIds: number[] }, void>
  'clientOnboarding.settings': ChannelSpec<void, OnboardingSettings>
  /** Changes the practice's list, for checklists that start from now on, and how often clients are asked. */
  'clientOnboarding.saveSettings': ChannelSpec<OnboardingSettings, OnboardingSettings>
}

export const clientOnboardingChannels = {
  'clientOnboarding.list': { kind: 'read' },
  'clientOnboarding.get': { kind: 'read' },
  'clientOnboarding.setStep': { kind: 'write' },
  'clientOnboarding.addFiles': { kind: 'write' },
  'clientOnboarding.removeFile': { kind: 'write' },
  'clientOnboarding.finish': { kind: 'write' },
  'clientOnboarding.chasers': { kind: 'read' },
  'clientOnboarding.asked': { kind: 'write' },
  'clientOnboarding.settings': { kind: 'read' },
  'clientOnboarding.saveSettings': { kind: 'write' }
} as const satisfies ChannelTable<OnboardingContract>
