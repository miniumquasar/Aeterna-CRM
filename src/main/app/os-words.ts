/**
 * The operating system's own words, for the main-process messages that name
 * the computer or its user accounts (block 9G, OD-132). On a Mac a message
 * says "this Mac" and "another Mac user account"; every other platform keeps
 * the words those messages always had, "this PC" and "another Windows
 * account", byte for byte, so nothing a Windows user reads changes.
 *
 * Each function takes the platform as an argument (the running one by
 * default), so a test asks for either wording without a Mac:
 *
 *   otherAccount('darwin')   'another Mac user account'
 *   thisComputer('win32')    'this PC'
 *
 * Used by the database key's locked message (src/main/db/key-file.ts) and
 * the audit key's locked notice (src/main/access/audit-key.ts). The app's
 * other "PC" and "Windows" wording waits for the Mac wording sweep
 * (docs/06_Plan.md, the parked list).
 */

/** The account that isn't this one: "another Mac user account" on a Mac, "another Windows account" everywhere else. */
export function otherAccount(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'another Mac user account' : 'another Windows account'
}

/** This computer: "this Mac" on a Mac, "this PC" everywhere else. */
export function thisComputer(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'this Mac' : 'this PC'
}
