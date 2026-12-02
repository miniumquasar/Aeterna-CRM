# HMRC

AETERNA CRM connects to HMRC through the practice's own agent services account. Once a partner has connected it, each client's VAT periods, liabilities, payments and penalties, and their Making Tax Digital for Income Tax status, come from HMRC; VAT returns are filed from the client file; and HMRC's own periods and dates keep the deadline list right. Nothing is sent to HMRC unless the practice connects, and what is sent is only what each request needs: a client's VAT number or National Insurance number, the figures of a return a person files, and the fraud-prevention headers HMRC requires on every call.

This guide is for the partners and managers who set the connection up (sections 1 to 4) and for everyone who uses it on the client file (sections 5 to 7). The second factor at sign-in follows section 7. Section 8 lists what the owner has to do with HMRC outside the app, and section 9 is the place for the terms-of-use evidence pack HMRC asks to see. The other guides: [ADMIN-GUIDE.md](ADMIN-GUIDE.md) and [USER-GUIDE.md](USER-GUIDE.md).

## Where it stands

- **Sandbox first.** The connection works against HMRC's test service (the *sandbox*). HMRC's live service (*production*) is switched on only after HMRC has approved the software for VAT (Making Tax Digital) and the production pilot has run. Until then, everything below describes what the sandbox shows.
- **Release 1:** authorisation (Agent Authorisation), VAT (Making Tax Digital), Check a UK VAT number, Pay now (Initiate payment), and the sync with its checks.
- **Release 2: Income Tax, read-only.** Built and shown in the sandbox; in production only after HMRC's Software Developer Support Team confirms access. Filing Income Tax through HMRC is not offered.
- **Not from HMRC.** Corporation Tax, PAYE, P11D and CIS have no HMRC interface for software of this kind, so their deadlines stay worked out by the app's rules. Accounts and confirmation statements come from Companies House ([COMPANIES-HOUSE.md](COMPANIES-HOUSE.md)).
- **Not on screen yet.** *Sync every client now* and *Check this VAT number* at onboarding work in the app's main process but have no button yet; the hourly sync and the client file's *Refresh from HMRC* cover the first in the meantime.

## 1. Before connecting

- **An agent services account.** HMRC asks agents to authorise software with their agent services account user ID, not an old Government Gateway agent ID. The connect button shows this reminder above it.
- **A partner.** Only a partner connects, reconnects or disconnects, with their password entered again.
- **A licence, for production.** The free trial connects to the sandbox only. For HMRC's live service the practice needs an entered licence key and the **HMRC block** that comes with it.
- **The HMRC block.** The vendor issues the application's production credentials sealed inside a block of text sent with the licence key. A partner pastes the whole block into Settings → HMRC → *The HMRC block*; the app checks it belongs to this practice's licence and keeps the secret sealed in the encrypted database. The credentials are then shown as "Supplied with your licence. They can't be changed here." A new licence key comes with a new block, pasted the same way.

## 2. Settings → HMRC (managers and partners)

Managers see everything here; only a partner changes anything, with their password entered again. From top to bottom:

- **The header:** the environment badge (**Sandbox** amber, **Production** green) and the connected agent services account.
- **The connection card,** one for each agent services account the practice connects: *Connected*, *Needs reconnecting* or *Not connected*; the agent reference number (a letter, ARN and seven digits); the scopes granted; "Authority ends on {date}", 18 months after connecting; who connected and when.
  - **Connect to HMRC** opens HMRC's sign-in in the PC's own browser. The app never fills in or reads HMRC's pages. Sign in with the agent services account user ID and grant the access asked for; the page says "Finish signing in to HMRC in your browser" and updates itself when HMRC hands back.
  - **Reconnect** does the same for a connection HMRC no longer accepts, or before its authority ends.
  - **Disconnect** forgets the connection's HMRC tokens on this PC. The authority stays in place at HMRC until it ends or is withdrawn on HMRC's *Manage authority* page, linked under the button.
- **Credentials and environment.** In an installed copy, the credentials are the ones supplied with the licence. A partner switches between the sandbox and production; sandbox data is kept apart and never shown as real.
- **HMRC may update deadlines.** See section 3.
- **The report and coverage:** what the last sync did, client by client, with the checks that the counts add up, and the clients missing a latest or next period.
- **Diagnostics:**
  - **Test connection** asks HMRC's Hello World service whether it can be reached, whether the application's credentials work and whether the connection's sign-in works.
  - **Check the fraud-prevention headers** checks that this PC can collect each header HMRC requires and, in the sandbox, asks HMRC's test service to check them. In production, HMRC's Developer Hub has the result.
  - Deprecation notices, when HMRC says an API version the app uses is being retired, with the dates.
  - Calls to HMRC today, and how many HMRC answered "too many requests".
- **The API log:** every call the app has made to HMRC, with its time, the person, the client, the API, HMRC's status and error code; never a token, a request or answer body, a VAT number or a National Insurance number. Filter it by days, API, status, error code and client, and **Save as CSV…**.
- **Sandbox tools** appear only in a copy run from source, for a partner, against the sandbox: test users, test scenarios, and answering an authorisation request as the client would. An installed copy shows nothing there and calls nothing.

## 3. HMRC and the deadlines: shadow mode, the pilot and held changes

The deadline list works without HMRC, from each client's record and the app's rules. Once a client's VAT or Income Tax is fed by HMRC, HMRC's periods and dates take over up to the latest period HMRC holds; beyond it the rules still project, and a projected deadline becomes HMRC's when HMRC opens the period. A return HMRC shows as received closes its deadline with the date HMRC received it.

HMRC is let change deadlines in three steps, each a partner's decision:

1. **Off (shadow mode)** to begin with. Each look works out what HMRC *would* change and shows it under **What HMRC would change**, client by client, without writing anything. A partner marks each difference as explained. Shadow mode can be signed off once it has run for at least 14 days and 10 looks.
2. **Pilot clients.** A partner signs off shadow mode for some clients and adds them to the pilot; HMRC then updates those clients' deadlines only.
3. **Every client.** Once shadow mode is signed off for every client, HMRC may update every fed client's deadlines.

Switching the environment, connecting a different agent reference number, or a change to how the app reads HMRC's answers puts the setting back to off.

**Held changes.** If a look would close or move too many deadlines at once, for a client or across the run, the change is held. Nothing in it is written until a partner accepts or rejects it; managers see held changes but can't decide them.

What HMRC never does on its own:

- It never deletes a deadline it confirmed. When HMRC stops answering for a client, its open deadlines stay, marked *HMRC, stale*, and a person decides.
- It never changes the client's VAT stagger, registration date, Flat Rate Scheme or services, or adds a service: those are suggestions on the client file, applied by a person (section 5).
- Periods HMRC holds from before the practice took the client on are shown as HMRC's record from before the practice's time, and left out of the practice's figures.

## 4. When the sync runs, and what it tells you

- **The hourly look.** The first look starts a few minutes after the app opens and fetches whatever was last fetched over an hour ago; after that, each hour, whatever was fetched over four hours ago. A look stops at 600 calls or 60 minutes and carries on at the next. It paces itself at about one call a second, keeping room for what a person asks for.
- **After a filing,** HMRC is asked again until it shows the return received.
- **Nothing runs** while the licence is read-only, while the connection needs reconnecting, without the data folder's lease on a shared folder, or when the database's health check fails.
- **Notifications.** Managers are told when a sync run finishes and when a client's HMRC data goes stale (counted in working days the app was open). Partners and managers are told when the connection needs reconnecting and 60, 30 and 7 days before its authority ends. Partners are told of a held change and of an API version HMRC is retiring. The client's assignee is told of HMRC's VAT prompts (late returns, penalty points) and of a change in the client's authorisation.

### Who may do what

| Action | Staff | Manager | Partner |
|---|---|---|---|
| See a client's HMRC data; *Refresh from HMRC* | Own clients | All | All |
| Request, cancel or check authorisation | Own clients | All | All |
| Confirm the business HMRC returns is the client; choose the filing client for a shared VAT number | — | Yes | Yes |
| De-authorise a client | — | — | Yes, password again |
| Prepare a VAT return | Own clients | All | All |
| File a VAT return | — | Yes, password again | Yes, password again |
| Override a return whose outcome is unknown | — | — | Yes, password again |
| Pay now | Own clients | All | All |
| See Settings → HMRC; read and export the API log | — | Yes | Yes |
| Connect, reconnect, disconnect; the HMRC block; the environment; *HMRC may update deadlines*, the pilot, the sign-off and held changes | — | — | Yes, password again |

The app enforces these in its main process, not only on screen.

**While the licence is read-only,** every change sent to HMRC is refused, and so are the settings; only **Disconnect** and the API log's **Save as CSV…** keep working ([ADMIN-GUIDE.md](ADMIN-GUIDE.md) §5).

## 5. The client file's HMRC tab

The tab shows the environment badge, the connected agent services account and "HMRC as at {time}". **Refresh from HMRC** fetches the client's data again, at most every 5 minutes.

- **Authorisation.** One row for each service (VAT; Income Tax as the main or a supporting agent) with HMRC's status, the connection it is under and when it was checked.
  - **Request authorisation** asks which service (and, for Income Tax, main or supporting agent) and the client's known facts: for VAT, the VAT number and the VAT registration date; for Income Tax, the National Insurance number and the postcode *as HMRC holds it*, confirmed in a second step because the record's address may differ. HMRC gives a link for the client, valid for 21 days: **Copy** it, or **Email it to the client** with the practice's template.
  - **Cancel request** withdraws a request still waiting; **De-authorise** (a partner) ends the authorisation at HMRC.
  - If HMRC refuses because a detail doesn't match what it holds (the VAT number, registration date, National Insurance number or postcode), the refusal is shown as a sentence and raised as a data issue on the client.
- **Identity.** Before HMRC's record feeds a client, the tab shows the business HMRC returns for the VAT number; a manager or partner presses **This is the client** once. If the VAT number is on another client too (a VAT group, say), they choose which client files, and the others are flagged as group members.
- **HMRC's suggestions:** where HMRC's record differs from the client's (the VAT stagger, registration date, Flat Rate Scheme, the VAT and MTD services), each difference is offered to apply. Nothing changes until a person applies it, and each change is in the audit log.
- **VAT:**
  - the periods, open and filed, with start, end and due dates, *Received by HMRC {date}*, *Late*, and *Projected* beyond what HMRC holds;
  - liabilities and payments, with **Pay now** (below);
  - penalty points ("2 of 4 points; a £200 penalty at 4"), late-payment penalties and HMRC's prompts;
  - each with when HMRC said so.
- **Income Tax** (read-only): the client's status for this tax year and, once HMRC has set it, the next; their businesses; the quarterly updates and the tax return; and, for the main agent only, HMRC's in-year estimate with HMRC's own disclaimer, the account balance, payments on account and penalties. A supporting agent sees a *Supporting agent* chip and none of the main agent's figures.
- **When there's nothing to show,** the tab says why: not connected (managers get a button to Settings), not authorised (with **Request authorisation**), no VAT number (with a link to the record), the VAT number on another client, or HMRC data gone stale and since when.

## 6. Filing a VAT return

**Prepare VAT return…** is offered on an open VAT period that has ended.

1. **Choose the period.** Only open periods whose end has passed are offered, by their dates. A period whose return may already be with HMRC can't be chosen while the app checks.
2. **Enter the nine boxes.** The checks run as you type: box 3 is boxes 1 and 2 together, box 5 is the difference between boxes 3 and 4, and boxes 6 to 9 are whole pounds. The figures are kept on this PC as a draft until sent.
3. **Review** the boxes and the period.
4. **The client's approval.** Record when and how the client approved these figures, with the document if there is one. It comes first because HMRC's declaration says the client approved them.
5. **The declaration.** HMRC's agent declaration, word for word, with a tick. **Submit** is enabled only once it is ticked.
6. **Confirm it's you.** A manager or partner enters their password again. The return is then sent and can't be called back.

**The receipt** shows HMRC's processing date, the form bundle number, how to pay and the charge reference, with **Pay now**. The deadline is marked filed, the return is logged under Compliance → HMRC with the form bundle number as its reference, and the receipt is kept with the client's documents.

**If HMRC refuses the return,** its reason is shown as a sentence with what to do. **If HMRC doesn't answer,** the app says "We didn't hear back from HMRC. We're checking whether the return arrived.", reads the client's periods again, and never sends the return again by itself. A new return for that period is refused until the check settles, or a partner overrides it.

**Correcting a return** isn't possible through HMRC's interface: correct it on the next return, or tell HMRC in writing, as VAT Notice 700/45 explains. The dialog says so.

## 7. Pay now

**Pay now** ("Open HMRC's payment page (you will be paying)") starts HMRC's own payment journey for a VAT liability or a Self Assessment balance and opens HMRC's page in the browser with the amount filled in. The person paying enters their card or bank details on HMRC's page. The app never sees them and never moves money: it only records HMRC's status (in progress, completed, failed) until the payment shows in HMRC's ledger. Sending the payment link to the client isn't offered until HMRC confirms that agents may.

## When something goes wrong

Every HMRC error is shown as one plain sentence and what to do next; HMRC's own code is kept in the API log and Diagnostics for the supplier.

| You see | What to do |
|---|---|
| HMRC did not accept this connection's sign-in / HMRC no longer accepts this connection | A partner reconnects in Settings → HMRC. |
| This HMRC sign-in is not an agent services account | Connect again with the practice's agent services account user ID. |
| The practice is not authorised at HMRC to act for this client for this service | Use **Request authorisation** on the client's HMRC tab. |
| The postcode / VAT registration date does not match the one HMRC holds | Check the client's record, and the postcode HMRC holds, and try again. |
| HMRC already holds a return for this VAT period | Check the client's filed returns; an accepted return can't be sent again. |
| Box 3 is not the total of boxes 1 and 2 (and the other box checks) | Correct the return and submit it again. |
| HMRC is receiving too many requests just now / HMRC's service is not available just now | Nothing to do; the app tries again later. |
| HMRC could not be reached from this PC | Check the internet connection; the app tries again later. |
| HMRC did not recognise the version of its service the app asked for, or anything that says to tell your software supplier | Contact support (below), quoting the code shown in Diagnostics. |

Support: info@bitopi.co.uk or 07555 221010. Leave clients' details out; the code and the time from the API log are enough.

## The second factor at sign-in

HMRC's fraud-prevention rules ask every VAT and Income Tax call to say how the person signed in, including a second factor if there was one (the `Gov-Client-Multi-Factor` header). The CRM therefore offers an optional second factor: a six-digit code from an authenticator app, asked for after the password.

- **Setting it up.** Each person does their own: Settings → Your sign-in → *Second factor at sign-in* → **Set up a second factor**. Confirm the password, add the key shown (or its setup link) to an authenticator app, and enter the first code to turn it on. The key is shown once; **Start again** makes a new one. *Turn off* asks first and needs the password.
- **What it changes.** From then on, signing in asks for the code, and a temporary password asks for it too. A call to HMRC that the person started carries the `Gov-Client-Multi-Factor` header, but only when they signed in with the code. Someone who signed in with the password only sends no header, and background syncs send none, because no person signed in for them. HMRC allows the omission in the sandbox; before going live the practice should have the second factor on for everyone who files.
- **A lost phone.** A partner turns it off in Settings → People: open the person, then **Turn off second factor** (the partner's password is asked). The person signs in with the password alone and can set it up again.
- **Sandbox.** Nothing is refused in the sandbox for want of the header; owner action A4 asks HMRC to confirm what production needs.

## 8. The owner's actions with HMRC

These are done by the owner outside the app, on the owner's own PC. No client ID, client secret, password or other credential is ever written here, in the repository, in a document or in a chat; the research bundle stays outside the repository. `06_Plan.md` ticks each one with its date (its *Build order* section), and `07_Onboarding_Corrections.md` §32 has them in full, A1's commands included.

| | Action | Done on |
|---|---|---|
| A1 | Make one sandbox API call **before about 11 January 2027**, then at least every 6 months until the weekly sandbox regression runs. HMRC deletes a sandbox application that has made no call for 6 months, with its subscriptions, redirect address and credentials. Generate a fresh secret on the Developer Hub if the old one isn't to hand (keep it in a password manager, delete the old one), check *Create Test User* is subscribed, make the call, then note the date here and set a reminder for 5 months later | |
| A2 | Prune the sandbox subscriptions: unsubscribe Customs Declarations 2.0 and Customs Declarations Information 2.0 (they block production credentials) and the customs, transit, excise, ISA, Relief at Source, IRR, SDES and Pillar 2 APIs; subscribe Hello World 1.0 and keep Create Test User 1.0; keep Agent Authorisation at 2.0; register for Check a UK VAT number 2.0 (HMRC takes about 2 weeks) | |
| A3 | Register the four fallback redirect addresses, `http://localhost:8096/hmrc-callback` to port 8099 | |
| A4 | Write to HMRC's Software Developer Support Team with questions (a) to (j) of 07 §32: production access for the read-only Income Tax view; the rate limit for a desktop product sold to many firms; `Gov-Client-User-IDs` for background calls; the Multi-Factor header; agent use of Initiate payment; `Gov-Vendor-License-IDs` during a trial; uses of Check a UK VAT number; how the VAT obligations dates filter; a per-Windows-user device id; annual-accounting VAT obligations for agents. The answer to (a) decides when Income Tax goes live | |
| A5 | Choose the production application's name: the organisation's, not "Aeterna-CRM", and without "HMRC" | 23 Nov 2026: **Bitopi** (the vendor's name, chosen by the developer at the owner's request) |
| A6 | Publish a product-specific privacy policy and terms on bitopi.co.uk, and publish them again once the HMRC data is added to the drafts in `docs/legal/` | |
| A7 | Name the responsible individual and have the registration evidence ready | 23 Nov 2026: the owner (not named here); the registration evidence is ready when P8.91's form is filled in |
| A8 | Keep the research bundle outside the repository. When development starts against the sandbox, generate a fresh sandbox secret, switch to it and delete the old one | |
| A9 | Count the deadline problems on a copy of the database, as 07 §23.4 sets out, delete the copy, and send the counts without names | |

The last sandbox call (A1): *not yet recorded here*.

## 9. The terms-of-use evidence pack

HMRC's terms of use ask the software to show, before production, how it meets them (07 §25.3, §26.6, §31). This is the evidence, point by point, with where each one lives in the code so that it can be checked (`06_Plan.md` P8.93, OD-34).

### 9.1 Error handling to the specification

- One mapper turns every documented HMRC error code into a plain sentence and a next step: `src/shared/domain/hmrc/errors.ts` (`explainHmrcError`, `primaryHmrcErrorCode`). Every HMRC failure becomes one `HmrcError` (`src/main/integrations/hmrc/http/errors.ts`), whose `message` is that plain sentence, never HMRC's developer text.
- HMRC's own code, message, field paths, HTTP status and `X-CorrelationId` are kept on the error for the retry policy and the API log; HMRC's developer message is shown in Diagnostics only.
- Only the code, message and paths are read from an error body, so a VRN or NINO echoed back by HMRC never travels with the error.
- An unknown code still gets a plain sentence and an action (try again, or contact support with the correlation id), so no person ever sees a raw HMRC body (section *When something goes wrong*).

### 9.2 Encryption at rest

- The whole database is SQLCipher, keyed per practice.
- Inside it, tokens and the client secret are sealed again with `field-crypto`: the refresh token in `hmrc_connections.refresh_token_enc` (migration 1210, with a check that a connected row has one), and the sandbox and production client secrets under the settings keys of `src/main/integrations/hmrc/settings.ts` (`*_client_secret`, `*_client_secret_enc`).
- The renderer never receives a token, the secret (only its last four characters, in development builds), a period key or a raw HMRC body (07 §26.6).

### 9.3 Roles, enforced in the main process

- Who may do what is the table in section 4 (07 §30.7, OD-36): a partner connects and disconnects, a manager or partner files, staff prepare.
- Every HMRC channel checks the role and the client in the main process (`src/main/ipc/hmrc.ts`, through `requireRole` and `assertClientAccess` in `src/main/access/policy.ts`); the renderer's buttons only follow what main says (`canConnect` and the like). `tests/main/access-matrix.test.ts` covers each channel.
- Practices are kept apart by installation: one database per practice.

### 9.4 Export and delete

- HMRC data is part of the client's record: it goes out with the client's export, and is deleted with the client (`ON DELETE CASCADE`).
- The exception is the record of what was sent to HMRC: any VAT return attempt (`vat_returns`, whatever its state) and `hmrc_submission_log` stop a client being deleted, because an attempt left `sending` or `unknown` may still be at HMRC and a refused one's payload hash is the evidence of what was sent (OD-69, migration 1219).
- Disconnect and the API log export stay open while the app is read-only (`01_PRD.md` §6.3).

### 9.5 The accessibility statement

The app's screens are built from one set of design-system components with these properties (`03_UI_Spec.md` §8.1): British English page language; a skip link; a visible focus ring with at least 4.5:1 contrast; full keyboard use (Go to…, roving focus in tabs, tables and choices, Escape closes); modal dialogs with focus trap and return; live regions for toasts, loading and alerts; labelled fields and named roles; money read in words; status never shown by colour alone; reduced motion, reduced transparency and high contrast honoured. The HMRC screens use those same components. What is not yet met is listed openly in `03_UI_Spec.md` §8.2 (GAP-UI-08 to GAP-UI-11) and is to be closed before production.

### 9.6 Clients' HMRC sign-ins: the honest answer

HMRC's terms say software "should not store customers' HMRC sign-in details". The answer given to the production questionnaire is (07 §31 item 4, OD-34):

- The connection to HMRC uses OAuth only: the practice signs in at HMRC, and the app keeps a sealed refresh token, never a password.
- Sign-ins are held only where a client has given written permission, kept separately in the vault, and never used by the software. Whether the vault holds government sign-ins at all is asked at first run, and the answer defaults to off (OD-28 (b′)).
- The HMRC module never reads the vault. `tests/main/integrations/hmrc/boundary.test.ts` (P8.19) fails if any file under `src/main/integrations/hmrc/` imports the vault.

## 10. The weekly sandbox regression (P8.96) and its GitHub secrets

`.github/workflows/hmrc-sandbox.yml` runs `tools/hmrc-sandbox/regression.ts` every Monday at 06:17 UTC, and on demand (Actions → *HMRC sandbox regression* → *Run workflow*, or `gh workflow run hmrc-sandbox.yml`). GitHub runs the weekly schedule only from the repository's default branch. It calls HMRC's **sandbox only** (`https://test-api.service.hmrc.gov.uk`, written in the script and checked before anything is sent; every other host, production's included, is refused). It checks Hello World, validates the app's own fraud headers (`/validate` for the interactive and the batch set, then `validation-feedback` for `vat-mtd`), and, as the test agent, reads the organisation test user's VAT obligations, information and liabilities. It passes when HMRC's verdict is `VALID_HEADERS`, or names only omissions HMRC has agreed. Its calls also keep the sandbox application and the test users alive (A1).

The credentials are GitHub Actions secrets only, never in the repository, a document or a chat (S5.2). The run prints none of them. With none set it prints *sandbox secrets not set (S5.2): skipped* and passes. With only the first two set, it runs the application checks and warns that the agent's reads were skipped. A group that is only partly set fails, and the run names what is missing.

| Secret | Where the value comes from |
|---|---|
| `HMRC_SANDBOX_CLIENT_ID` | Developer Hub → *View all applications* → the sandbox application → *Client ID* |
| `HMRC_SANDBOX_CLIENT_SECRET` | The same application → *Client secrets* → the fresh secret of S5.1 (from the password manager) |
| `HMRC_SANDBOX_AGENT_ARN` | The test **agent** made with *Create Test User* (Developer Hub → *Testing* → *Create test users*, or the API): its agent services account number (`agentServicesAccountNumber`) |
| `HMRC_SANDBOX_ORG_VRN` | The test **organisation** made the same way, with the MTD VAT service: its `vrn` |
| `HMRC_SANDBOX_ORG_VAT_REGISTRATION_DATE` | The same organisation's `vatRegistrationDate` (`YYYY-MM-DD`) |
| `HMRC_SANDBOX_AGENT_REFRESH_TOKEN` | Stored by the connect step below. Never typed or copied by hand |
| `HMRC_SANDBOX_SECRETS_PAT` | GitHub → Settings → Developer settings → *Fine-grained tokens*: only this repository, *Repository permissions → Secrets: Read and write*. HMRC's refresh tokens are single-use, so each run stores the new one back with it |

To add one: the repository's *Settings → Secrets and variables → Actions → New repository secret*, or `gh secret set NAME --repo miniumquasar/Aeterna-CRM`, which asks for the value without showing it.

**The connect step (once, and again whenever the run says the grant has gone).** On the owner's own PC, in a checkout with `npm ci` done and `gh` signed in:

```bash
read -rs HMRC_SANDBOX_CLIENT_ID; export HMRC_SANDBOX_CLIENT_ID
read -rs HMRC_SANDBOX_CLIENT_SECRET; export HMRC_SANDBOX_CLIENT_SECRET
npx tsx tools/hmrc-sandbox/regression.ts connect
```

It prints HMRC's sandbox sign-in address. Open it, sign in as the test **agent** (its user ID and password from *Create Test User*), and grant access. The script stores the refresh token as `HMRC_SANDBOX_AGENT_REFRESH_TOKEN` through `gh secret set`, without printing it. The first weekly run then asks for the agent's authorisation for the organisation, and accepts it in the sandbox if it is missing. The grant lasts 18 months.

If HMRC faults `Gov-Client-Multi-Factor`, the run warns about it. That would answer the 10 November 2026 question about its millisecond timestamp, and the fault is filed as a lettered task against `src/main/integrations/hmrc/fph/collect.ts`.

## 11. The monthly fraud-prevention status check (C13.8)

HMRC's Test Fraud Prevention Headers API works only in the sandbox. In production, the only view of how HMRC rates the headers the app sends is the production application's *Fraud prevention* page on the Developer Hub, which Settings → HMRC → *Diagnostics* links to. HMRC lists each header there as valid, *Missing* or *Invalid*, from the calls of the last weeks.

**Who watches it.** The owner, as the holder of the production application on the Developer Hub, opens that page once a month, in the first week of the month, from the owner's own PC; the responsible individual named under A7 does it when the owner cannot. The practices using the app do not have access to the page and are not asked to check it. Each check is noted in the owner-actions record with its date and the result (all valid, or which headers were flagged), never with a client ID, secret or other credential.

**When a header shows *Missing* or *Invalid*:**

1. Note the header, the API it was seen on (VAT or Income Tax) and the date range HMRC gives.
2. Check whether it is an omission HMRC has agreed in writing (§26.4 of `07_Onboarding_Corrections.md`: Multi-Factor, and License-IDs on the trial, if agreed). If it is, nothing more is done; the note says so.
3. Otherwise compare it with *Check the fraud-prevention headers* in Diagnostics on a PC that makes production calls, and with the omissions in the API log, to see which collector failed or what value was sent.
4. File the fault as a lettered task in `06_Plan.md` against `src/main/integrations/hmrc/fph/` (the collector or `headers.ts`), reproduced in the sandbox with the weekly regression (section 10) or the sandbox Diagnostics, and fix it in the next release. A header that is *Missing* because a collector cannot read it is never filled with a placeholder value.
5. If HMRC has written about the header, or the fault cannot be fixed within a month, write to HMRC's Software Developer Support Team with what was found and when the fix will ship, and note the reply.
6. At the next monthly check, confirm the header shows valid again on calls made after the fix.
