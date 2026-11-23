# AETERNA CRM — End-User Licence Agreement

> **DRAFT — for a solicitor's review before release.** This draft was written by the development team from the product decisions in `recovered-from-claude-chat/RELEASE_PLAN.md` (one licence per firm, £175 a year, 60-day trial, 3 days' grace, read-only after; manual updates; no cloud). It is not legal advice and has not been reviewed by a solicitor. Points a solicitor should settle, and facts only the owner can confirm, are marked **[REVIEW]**. To be published at https://bitopi.co.uk/aeterna-crm/terms **[REVIEW: the URL]** once every marker is settled; `docs/legal/PUBLISHING.md` says how.

**Between:** Bitopi (the "Vendor") **[REVIEW: the legal name, company number and registered address of the contracting entity]**, and the accountancy practice that installs or uses the software (the "Firm").

**Effective:** when the Firm installs the software, or enters a licence key, whichever comes first.

## 1. What is licensed

1.1 "The Software" is AETERNA CRM, the desktop application for Windows (and, when released, macOS), including its updates, documentation and the installer.

1.2 The Software is licensed, not sold. The Vendor keeps all rights in it that this agreement does not expressly grant.

## 2. The licence

2.1 **Trial.** On first installation on a computer the Software may be used in full, free of charge, for 60 days (the "Trial"). The Trial is granted once per firm and per computer; removing and reinstalling the Software does not start a new Trial.

2.2 **Licensed use.** On payment of the licence fee the Vendor issues a licence key naming the Firm and the period it covers (normally 12 months). During that period the Firm may install and use the Software on any number of computers owned or controlled by the Firm, for the Firm's own practice management, by the Firm's partners, employees and contractors.

2.3 **One firm.** A licence key is for the named Firm only. It may not be given to, or used by, another firm, trading entity or person outside the Firm. The licensed Firm's name is shown throughout the Software and on its reports and exports.

2.4 **Grace and read-only.** For 3 days after the licence period ends the Software keeps working in full. Then it becomes read-only: the Firm's data stays viewable, searchable, printable and exportable, and backups, user accounts, licence entry and most settings keep working, but no record can be added, changed or deleted until a new key is entered, and nothing is sent to HMRC (only disconnecting from HMRC and saving its call log keep working). The Firm is never locked out of its data.

2.5 **Renewal.** A renewal key extends the licence from the day after the current period ends, so renewing early loses nothing. A renewal after a lapse covers a full period from its issue date **[REVIEW: confirm the renewal rule the Vendor wants]**.

2.6 **Fees.** The licence fee is £175 a year per firm, exclusive of VAT **[REVIEW: VAT status]**, payable in advance. The Vendor may change the fee for future periods on 60 days' notice.

2.7 **Refunds.** **[REVIEW: refund policy — the release plan leaves it open. Suggested: a full refund within 14 days of first purchase if the key is withdrawn; none thereafter.]**

## 3. What the Firm may not do

The Firm may not: (a) copy the Software except for installation and backup; (b) reverse engineer, decompile or disassemble it, or circumvent its licence, integrity or anti-tamper measures, except where law expressly allows; (c) modify it or make derivative works; (d) rent, lease, lend, sell, sublicense or otherwise provide it to any third party; (e) use it to provide services to third parties as a bureau; (f) remove or alter any notice, name or mark in it; (g) share a licence key outside the Firm.

## 4. The Firm's data

4.1 All data the Firm enters into the Software (clients, records, documents, communications) belongs to the Firm. The Vendor claims no rights in it.

4.2 The Software keeps the Firm's data on the Firm's own computers, in an encrypted database. The Vendor has no access to it and does not receive copies of it. The Firm alone is responsible for backups, for keeping the recovery sheet and vault passphrase safe, and for who has access to its computers and user accounts.

4.3 The Software contacts third-party services only when the Firm turns them on: HMRC (through the Firm's own agent services account), Companies House (with the Firm's own API key), the Firm's chosen email provider, and the download of the optional local assistant. The Firm's use of those services is under their own terms. See the Privacy notice (https://bitopi.co.uk/aeterna-crm/privacy **[REVIEW: the URL]**).

4.4 **HMRC data.** When the Firm connects to HMRC, the Software keeps in the Firm's encrypted database what HMRC returns about the Firm's clients: agent authorisations; VAT obligations, liabilities, payments, penalties and customer information; the VAT returns filed through the Software with HMRC's receipts; the status of payments started from it; Income Tax data, read only (status, businesses, obligations and, for a main agent, HMRC's calculations, account and penalties); HMRC's answers as sent; and a log of every call. HMRC's sign-in tokens and the HMRC credentials are sealed a second time inside the database and are never passed to the Software's screens. HMRC data is exported with the client's record and deleted with the client, except that a client with a VAT return filed (or attempted) through the Software cannot be deleted, so that the record of what was sent to HMRC is kept. With every VAT and Income Tax call the Software sends HMRC the fraud-prevention data HMRC requires (about the computer and the person making the call, never about clients); it goes to HMRC only. The Vendor receives none of this data. The Privacy notice, section 3, sets it out in full, with how long each part is kept.

4.5 **HMRC sign-in details.** The Software never stores, fills in or reads an HMRC user ID or password: the Firm signs in on HMRC's own pages, in the computer's browser. The Software's vault, which the Firm may switch on to keep a client's government sign-ins with that client's written permission, is never read or used by the HMRC connection.

4.6 The Firm is the controller of any personal data it processes with the Software, and is responsible for complying with data-protection law in doing so. The Vendor processes no personal data on the Firm's behalf through the Software **[REVIEW: confirm no processor relationship arises; support correspondence is covered by the Privacy notice]**.

## 5. The HMRC connection

5.1 **What it needs.** The trial connects only to HMRC's test service (the sandbox). HMRC's live service needs an entered licence key and the HMRC credentials the Vendor supplies with it (the "HMRC block"). The HMRC block is issued for the Firm's licence only; the Firm may not extract, copy or use it outside the Software, or give it to anyone else, and the Vendor may replace or withdraw it with the licence key (clause 9.2) or when HMRC requires.

5.2 **HMRC's terms.** The Firm connects through its own agent services account and must keep to HMRC's terms for agents and for software. The Vendor's access to HMRC's live service depends on HMRC's approval, and HMRC may change, limit or withdraw its services. Income Tax is offered read-only, and only once HMRC allows it; the Software files nothing for Income Tax. The Vendor does not warrant that HMRC's services will be available, or that HMRC will accept a call.

5.3 **Filing and paying.** A VAT return is sent only when a manager or partner confirms it, after recording the client's approval and ticking HMRC's declaration; a sent return cannot be called back. The Firm is responsible for its figures and for having the client's approval. *Pay now* opens HMRC's own payment page; the Software never takes card or bank details and never moves money.

5.4 **Security incidents.** If the Firm suspects that HMRC data or the HMRC credentials have been exposed, it tells the Vendor at once (info@bitopi.co.uk, 07555 221010), so that the Vendor can report to HMRC within 72 hours as HMRC's terms require; the Firm decides, as controller, whether to report to the Information Commissioner's Office within 72 hours **[REVIEW: the incident duties of each party]**.

5.5 **Responsible individual.** The Vendor's individual responsible for the Software's security and data protection is **[REVIEW: the responsible individual's name and role, to be named by the owner (A7)]**.

## 6. Updates and support

6.1 Updates are released as full installers on the Vendor's download page. Installing an update keeps the Firm's data. The Firm decides when to install one; the Vendor may make a new version a condition of support.

6.2 Support is by email (info@bitopi.co.uk) and telephone (07555 221010) on working days, for the licensed version and the one before it **[REVIEW: support hours and response targets, if any are promised]**.

6.3 Nothing in the Software is monitored remotely; the Vendor learns of a problem only when the Firm reports it.

## 7. Warranty

7.1 The Vendor warrants that, for 90 days from first licensed use, the Software will perform substantially as described in its documentation when used as directed. The Firm's remedy is correction of the fault or, if that is not practicable, a refund of the licence fee for the unused period, on return of the licence.

7.2 Except as set out above, the Software is provided as is. The Vendor does not warrant that it is error-free, that it meets the Firm's particular requirements, or that its calculations (including deadlines and due dates worked out from statutory rules) are correct in every case. **The Firm remains responsible for its own compliance obligations and for checking every filing date, figure and submission against the official source.**

## 8. Liability

8.1 Nothing in this agreement limits liability for death or personal injury caused by negligence, for fraud, or for anything that cannot be limited by law.

8.2 Subject to 8.1, the Vendor is not liable for loss of profit, loss of business, loss of or damage to data (the Firm being responsible for backups), penalties or interest arising from a missed filing, or any indirect or consequential loss.

8.3 Subject to 8.1 and 8.2, the Vendor's total liability under or in connection with this agreement in any 12-month period is limited to the licence fees paid by the Firm for that period **[REVIEW: cap level]**.

## 9. Term and ending

9.1 This agreement lasts while the Firm uses the Software. The Firm may end it at any time by uninstalling the Software.

9.2 The Vendor may end it on notice if the Firm breaks clause 3 and does not put it right within 14 days, and may withdraw a licence key that has been shared outside the Firm, used by another firm, or obtained by a payment that is reversed. A withdrawn key stops being accepted by the next release of the Software.

9.3 On ending, the Firm's rights to use the Software end, but the Firm keeps its data: the Software stays usable in read-only form for viewing and exporting it.

## 10. General

10.1 Third-party components in the Software (Electron, Chromium, Node.js, React, the Inter and Source Serif typefaces, and others) are under their own open-source licences, included in the installed application.

10.2 This agreement is the whole agreement between the parties about the Software and replaces any earlier understanding. Changes must be in writing.

10.3 This agreement is governed by the law of England and Wales, and the courts of England and Wales have exclusive jurisdiction **[REVIEW: jurisdiction, given Scottish or Northern Irish firms]**.

10.4 Questions: info@bitopi.co.uk, 07555 221010.

---

*Draft v0.2, for review: adds the HMRC connection. Not yet in force.*
