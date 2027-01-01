/**
 * The practice's mailboxes: their words and limits (block 11D, 08 §7;
 * OD-150). The messages domain's; it extends messages.ts.
 *
 * A mailbox is read by IMAP with a user name and a password (an app password,
 * where the provider asks for one), or, one of Microsoft 365, through
 * Microsoft's own sign-in (block 11I, 08 §7.6), which takes no password from
 * the app. The app reads its Inbox and Sent folders and changes nothing on the
 * server.
 */

/** How a mailbox is read. */
export const MAIL_SERVICES = ['imap', 'microsoft365'] as const
export type MailService = (typeof MAIL_SERVICES)[number]

/** tls: TLS from the start (usually port 993); starttls: a plain connection upgraded to TLS (usually 143). Never without. */
export const MAIL_SECURITIES = ['tls', 'starttls'] as const
export type MailSecurity = (typeof MAIL_SECURITIES)[number]

export const MAIL_SECURITY_LABELS: Record<MailSecurity, string> = { tls: 'TLS (usually port 993)', starttls: 'STARTTLS (usually port 143)' }
export const MAIL_PORTS: Record<MailSecurity, number> = { tls: 993, starttls: 143 }

/** The two folders that are read: what came, and what was sent. */
export const MAIL_FOLDERS = ['inbox', 'sent'] as const
export type MailFolderRole = (typeof MAIL_FOLDERS)[number]

export const MAILBOX_LIMITS = { name: 60, address: 254, host: 253, username: 254, password: 1024, mailboxes: 10 } as const

/** How far back a new mailbox is read, in days before today: from now on, or a while back. */
export const READ_BACK_DAYS = [0, 7, 30, 90] as const
export type ReadBackDays = (typeof READ_BACK_DAYS)[number]
