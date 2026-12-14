/**
 * The DEVELOPMENT signing key's public half. Copies run from source (npm
 * run dev, the smoke test), not an installed copy (installedCopy), trust it
 * as well as public-keys.ts, so the team can issue test keys locally:
 *
 *   npm run licence -- issue --dev --firm "Made Up Accountants Ltd"
 *
 * Its private half is committed, on purpose, in
 * tools/licence-generator/dev/development-signing-key.json: anyone can sign
 * with it, so an installed copy never trusts it (trustedKeysFor in boot.ts
 * only adds it to a run from source), and the vendor tool never writes it into
 * public-keys.ts. Its signing-key id, 15, is kept for it: `init` refuses it.
 */
export const DEVELOPMENT_KEY_ID = 15
export const DEVELOPMENT_PUBLIC_KEY = 'M1vGf_rd469OA0h4dsJKAtOyRP2joSD-3WRitzn0GIc'
