/**
 * Trusted licence signing keys, and withdrawn licence keys.
 *
 * Written by the vendor tool; never edit it by hand:
 *   npm run licence -- trust-file --write
 * Only PUBLIC keys belong here: the private key never leaves the computer
 * licences are issued from. A withdrawn key stops working on a firm's PCs once
 * they install a release built with it listed here.
 *
 * Signing key id 0 is the vendor's production key, made with `init` on
 * 27 October 2026; installed copies accept licence keys signed with it. The
 * development key (tools/licence-generator/dev/) is never written here; only
 * copies run from source trust it.
 *
 * Rotating: "init --key-id 1", ship both ids, issue new keys under 1, give
 * every firm a replacement key under 1, and only then drop id 0 (keys signed
 * with a dropped id stop counting, including ones already entered).
 */
export const TRUSTED_KEYS: Readonly<Record<number, string>> = {
  0: 'ROXwuGuMM11822uu5DUkAHPhJ5jqHUsM_NpiBmSwQ-8'
}

/** Withdrawn keys (refunds, replaced keys, leaks), as `${signingKeyId}:${serial}`. */
export const REVOKED: ReadonlySet<string> = new Set<string>([])
