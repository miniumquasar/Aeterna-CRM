/**
 * IPC handlers for the HMRC integration (07 §26.1, Main process). The rules
 * live in src/main/integrations/hmrc/; each handler checks its input with
 * ./input.ts and names the person signed in.
 *
 * Called from `registerIntegrationsHandlers()` (./integrations.ts), so
 * ./register-all.ts never changes for HMRC. The channels are declared in
 * src/shared/contracts/hmrc.ts and arrive, with their handlers and their
 * access classification, one task at a time (07 §33).
 *
 * Compliance's submission-log channels (`hmrc.list`, `hmrc.get`, `hmrc.save`,
 * `hmrc.delete`) are handled in ./compliance.ts and stay there.
 *
 * Empty for now.
 */
export function registerHmrcHandlers(): void {}
