# A4: the letter to HMRC's Software Developer Support Team

*Draft for the owner (owner action A4, `07_Onboarding_Corrections.md` §32; `06_Plan.md` Stage 0). Written 23 November 2026. Nothing below is sent by the app or by the build.*

## Note for the sender

- **Who sends it.** The owner, as the Developer Hub account holder for the sandbox application, from the owner's own PC. Fill in the four placeholders in the sign-off and nothing else personal. Never add the application ID, client ID, a client secret, a VRN, a NINO, a test user or any client's name: SDST does not need them for these questions, and if they ask for the application, give its name only.
- **Where.** HMRC Developer Hub → **Support** (`https://developer.service.hmrc.gov.uk/devhub-support/start`, checked 23 November 2026): choose **Using an API** ("API access, calls, documentation and guides, examples, payloads or schemas"), sign in, and paste the letter. The page says the team replies within 2 UK working days. If the form limits the length, send it as two requests, (a) to (e) and (f) to (j), each with the subject and introduction, and say "part 1 of 2". If the route has changed, use whatever the Developer Hub's *Support* link offers for API questions.
- **Before sending.** Check the versions below against the Developer Hub's API documentation on the day; a newer version than the one named changes the question, not the design.
- **The answers.** Record each answer, with its date and SDST's reference, against its letter in `07_Onboarding_Corrections.md` §32 (A4), then tick A4 in `06_Plan.md` Stage 0 with the date. Keep SDST's reply outside the repository if it carries any identifier. Each answer settles the items below:

| Question | What the answer settles |
|---|---|
| (a) | **Stage 7** (Income Tax in production, C13.9) and release 2 of OD-31; whether the 2027-28 products need a new market-window request |
| (b) | OD-32: whether the limit is raised (keep (a), the direct desktop connection) or a vendor relay (OD-32 (b), `DESKTOP_APP_VIA_SERVER`) is built before more than about 10 firms are live (§26.7) |
| (c) | OD-39 and the batch header set (C7.9a, §26.4) |
| (d) | OD-33 in production: whether the second factor (C13.5, built under OD-33 (b)) must be on for everyone who starts a call, or may be absent for a person who signed in with the password only; Stage 6 (C13.7) |
| (e) | OD-31's "subject to A4 e": *Send the payment link to the client* (C9.17), and how long a journey is kept |
| (f) | OD-37 and the `Gov-Vendor-License-IDs` row of §26.4 (C7.9): whether the trial may call HMRC at all in production |
| (g) | C9.18 (periodic checks), the 404 row of §27.3, and OD-78 (c) (the Check a UK VAT number name in the identity check) |
| (h) | §27.1, *the window fetched in full*, and the `status=O` call of §27.5 |
| (i) | The `Gov-Client-Device-ID` fallback of §26.4 |
| (j) | The *Annual accounting* row of §27.3 |

- **Not in the ten.** §55.2, §59.4 and OD-110 also wait on A4 for one more arrangement: a person at a second PC in the practice starting an HMRC call through the practice's host PC (`DESKTOP_APP_VIA_SERVER`, task H3 of Phase 10). §32 lists no letter for it. If the owner wants it asked now, add it as (k); a draft is at the end of this file. Until it is answered, such calls stay refused ("File this at the host PC").

---

## The letter

**Subject:** Desktop agent software for small UK accountancy practices (sandbox): ten questions on access, rate limits and fraud prevention headers

Dear Software Developer Support Team,

We are Bitopi, a UK software vendor. We are building **AETERNA CRM**, a practice-management application for small accountancy practices. It is a desktop application installed on the practice's own Windows PCs; each practice keeps its data in its own encrypted database, and there is no vendor server. The practice connects its own agent services account through OAuth in the system browser, and the application then calls HMRC's APIs directly from the practice's PC.

We are using our sandbox application now. For the first production release we intend to use Agent Authorisation 2.0, VAT (MTD) 1.0, Check a UK VAT number 2.0 and Initiate payment 1.0, to keep each client's VAT obligations, liabilities and payments in step with HMRC and to file VAT returns. A later release would add a read-only view of Making Tax Digital for Income Tax. We would be grateful for answers to the questions below, each of which is meant to be answerable on its own.

**(a) Production access for a read-only agent view of MTD Income Tax.**
The Developer Hub pages for the Income Tax APIs show the notice: "HMRC is no longer accepting production credential access requests for new 2026–27 quarterly update products, as the market window for these products has now closed." The banner also appears on the read-only APIs. Our second release would **only read**, as an agent, for authorised clients: Self Assessment Individual Details 2.0, Business Details 2.0 (reads), Obligations 3.0, Individual Calculations 8.0 (in-year estimate), Self Assessment Accounts 4.0 and Business Income Source Summary 3.0. It would not submit quarterly updates or a tax return. Today this is built and tested in the sandbox only.
*We would like to know:* can a product that only reads these APIs on an agent's behalf be given production access now; if not, when and how should we apply for 2027-28; and does a read-only product need to meet the minimum functionality standards for quarterly update software?

**(b) The rate limit for a desktop product sold to many practices.**
The limit is 3 requests per second per application, and one production application serves every installation. Our design: each installation paces itself at about 1 request per second, with bursts of at most 3 when a person acts. A background job looks once an hour and calls only for clients whose last good sync is over four hours old; its first look after start is delayed by 2 minutes plus 0 to 10 minutes taken from the device, so that practices opening at the same time do not call together. Each look stops at 600 calls. A practice with about 300 VAT clients and 100 Income Tax clients makes about 1,100 to 1,300 calls a day; 429 responses back off with full jitter. We expect one practice in a pilot and plan for more than 10 practices after it.
*We would like to know:* is this pattern acceptable; at what point should we ask for the limit to be raised, and is a raise available for a desktop application of this kind; or would you rather we route calls through a vendor server, which would change our connection method to `DESKTOP_APP_VIA_SERVER`?

**(c) `Gov-Client-User-IDs` for background calls.**
Calls a person starts send `DESKTOP_APP_DIRECT`; the hourly background sync, which no person starts, sends `BATCH_PROCESS_DIRECT`. For person-started calls we send `os=<Windows user>&aeterna-crm=<the CRM user's id>`. A background call has no person behind it.
*We would like to know:* for `BATCH_PROCESS_DIRECT`, should `Gov-Client-User-IDs` name the CRM user who connected the agent services account (our proposal), the Windows account the application runs under, or both; and is `BATCH_PROCESS_DIRECT` the right method for this hourly sync?

**(d) `Gov-Client-Multi-Factor` when a person has not set up a second factor.**
The application offers an optional second factor at sign-in (a six-digit TOTP code from an authenticator app). When a person signed in with it, their calls carry `Gov-Client-Multi-Factor` with type `TOTP`. A person who signed in with a password only sends no such header, and background calls send none.
*We would like to know:* in production, is it acceptable to leave the header out for a person who has signed in with a password only, or must every person who starts a VAT or Income Tax call have signed in with a second factor; and if it may be left out, do you need us to record this through your missing-data procedure?

**(e) Initiate payment 1.0 used by an agent.**
Our **Pay now** button starts HMRC's payment journey for a client's VAT liability or Self Assessment balance and opens HMRC's page in the browser with the amount filled in; whoever pays enters their own card details on HMRC's page, and we only record the journey's status. We understand agents may pay VAT through the unauthenticated pay-online route.
*We would like to know:* may an agent's software start a journey for a client in this way; may the agent send the journey's link to the client to pay; and how long does a journey, and its link, stay valid?

**(f) `Gov-Vendor-License-IDs` during a trial.**
We send `aeterna-crm=<SHA-256 hex of the practice's licence key>`. During a free trial there is no licence key.
*We would like to know:* may a trial installation leave this header out, or send a different stable value (for example a hash of the trial's installation id); or should production calls be allowed only once a licence is entered?

**(g) Using Check a UK VAT number 2.0 for a practice's clients.**
We use it on a person's action when a client is taken on, to compare the name and address HMRC returns with the record, optionally with the practice's own VRN as requester to get a consultation number.
*We would like to know:* is this an accepted use; may we also re-check clients' numbers periodically (for example once a year); and when VAT (MTD) 1.0's obligations endpoint returns 404 `NOT_FOUND` for a client, may we use this API to tell a deregistered number from a wrong one?

**(h) How VAT (MTD) 1.0's obligations `from` and `to` filter.**
We call the obligations endpoint for an agent's client with `from` and `to` (at most 366 days apart), and separately with `status=O` and no dates.
*We would like to know:* does a period match `from` and `to` by its start date, its end date, or any overlap with the range; and does `status=O` with no dates return open obligations whose period is older than 366 days?

**(i) `Gov-Client-Device-ID` stored per Windows user.**
We create a UUID once per PC and keep it in a machine-wide location that every Windows user of the PC can read. Where that location cannot be written, we fall back to a value stored for the Windows user (in the user's registry), and log the fallback.
*We would like to know:* is a per-Windows-user identifier acceptable as `Gov-Client-Device-ID` in that case, given that two Windows users of one PC would then send different values?

**(j) Annual accounting VAT obligations for agents.**
*We would like to know:* does VAT (MTD) 1.0's obligations endpoint return the obligations of a client on the Annual Accounting Scheme when called by an agent; if it does, is it one annual obligation, and are the interim payments shown anywhere in VAT (MTD) 1.0?

Thank you for your help. If any question belongs with another team, we would be grateful to be pointed to it.

Yours faithfully,

[Name]
[Role], Bitopi
[Email]
Developer Hub application name: [Developer Hub application name: sandbox]

---

## Optional (k), not in §32 yet

Add it after (j) only if the owner decides to ask now.

**(k) A person at another PC in the same practice.**
Some practices run the application on one host PC, which holds the data and makes every HMRC call; other PCs in the office use it over the local network. Today an HMRC call a person starts is allowed only at the host's own screen.
*We would like to know:* if a person at another PC starts a call that the host makes, should it be sent as `DESKTOP_APP_VIA_SERVER` with that PC's device details; and since the host sees only the other PC's private office address, what should `Gov-Client-Public-IP` and `Gov-Client-Public-Port` contain?
