/**
 * Words the Security overview uses, as plain functions (no React) so they
 * are tested on their own.
 */
import { plural } from '@renderer/lib/format'

/** The idle sign-out in words: 'signs you out after 30 minutes without use'. */
export function idleWords(minutes: number): string {
  if (minutes <= 0) return 'never signs you out by itself'
  return `signs you out after ${minutes >= 60 && minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute')} without use`
}

/** 'Everyone can sign in' facts in one sentence: who, by role, and how many are signed in now. */
export function peopleSentence(p: { total: number; partners: number; managers: number; staff: number; signedInNow: number }): string {
  const who = `${plural(p.total, 'person', 'people')}: ${plural(p.partners, 'partner')}, ${plural(p.managers, 'manager')} and ${plural(p.staff, 'member', 'members')} of staff.`
  const now = p.signedInNow === 0 ? 'Nobody is signed in now.' : p.signedInNow === 1 ? '1 is signed in now.' : `${p.signedInNow.toLocaleString('en-GB')} are signed in now.`
  return `${who} ${now}`
}
