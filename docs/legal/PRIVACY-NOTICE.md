# AETERNA CRM — Privacy notice

> **DRAFT — for a solicitor's review before release.** Written by the development team from how the software actually works. It is not legal advice. Points a solicitor should settle, and facts only the owner can confirm, are marked **[REVIEW]**. To be published at https://bitopi.co.uk/aeterna-crm/privacy **[REVIEW: the URL]** once every marker is settled; `docs/legal/PUBLISHING.md` says how.

**Effective from:** **[REVIEW: the date of publication]**.

This notice explains what AETERNA CRM does with information, and what Bitopi (the vendor) **[REVIEW: the legal name, company number and registered address of the vendor]** does with the little it receives. It is written for the accountancy practices (firms) that use the software, and for the people whose details those firms keep in it.

## The short version

- **The data is kept where the firm puts it, and never with Bitopi.** AETERNA CRM is a desktop application with no Bitopi cloud service behind it. The practice's data — clients, records, documents, communications, references and sign-ins — is kept in an encrypted database on the computer where the software is installed, and in the encrypted backups the firm makes, wherever the firm chooses to keep them, which may be a cloud folder (section 2). Bitopi cannot see it, does not receive it, and has no way to reach it.
- **The software does not phone home.** It makes no connection to Bitopi. It does not check for updates, does not report usage or crashes, and does not send analytics. Licence keys are checked on the computer itself.
- **It connects to other services only when the firm turns them on**, and then only to those services: HMRC (through the firm's own agent services account), Companies House, the firm's own email provider, and the download of the optional local assistant.
- **HMRC data stays with the firm too.** What HMRC returns about the firm's clients is kept in the same encrypted database, and the software never stores anyone's HMRC sign-in details (section 3).
- **Bitopi receives information only when a firm contacts it**: to buy or renew a licence, or for support.

## 1. Who is responsible for what

**The firm** that uses AETERNA CRM is the controller of the personal data it keeps in it (its clients, their contacts, officers, employees and so on), under UK GDPR and the Data Protection Act 2018. The firm decides what is recorded, who in the firm may see it, how long it is kept, and how it is backed up.

**Bitopi** is the controller only of the information firms send it directly (section 6). Bitopi is not a processor of the firm's data, because the software gives Bitopi no access to it **[REVIEW]**.

## 2. What the software keeps, and where

Everything the firm enters is stored in `%APPDATA%\AETERNA CRM` on each computer (for each Windows account), in an encrypted SQLite database (SQLCipher, AES-256), with stored documents beside it. Particularly sensitive values — National Insurance numbers, Companies House authentication codes, identity-document numbers from AML checks, and stored government sign-ins in the vault — are encrypted a second time inside the database. The encryption key is kept in a file beside the database and on the printed recovery sheet; the vault's passphrase is never stored.

When the firm imports its master workbook, email addresses the import could not match to a client, and logins with no matching client (never their passwords), are kept encrypted for 90 days from the import so a partner can attach each to a client or discard it, then deleted automatically **[REVIEW: the retention period, for the solicitor]**.

**Emails.** When the firm has the software read its mailbox, the emails of its clients, and what it sent them, are kept in each client's conversation, with their files and a copy of the email in the client's folder. Emails from people the firm doesn't know wait to be looked at (below). Emails between the firm's own people, newsletters and emails to people who aren't clients are not kept. No email is tracked: the software adds no picture or link that reports when one is opened.

**Group reminders.** The firm can send one reminder to several clients about work in hand. Each gets an email of their own and doesn't see who else had one. The software keeps whom it was for and whether it arrived, when a mail server says it didn't. A client can ask the firm not to be sent any, and the software then leaves them out.

**People who are not clients.** The firm can record enquiries from people who are not its clients, and hold messages from people it can't place until someone decides what to do with them. Both are kept in the same encrypted database, with the files of a held message encrypted beside it; an enquiry's other files are ordinary files in the firm's own folder for it. An enquiry the firm marks as lost is erased, with its folder, 90 days later, and a held message is deleted after 90 days; the firm can change both periods in Settings. A dismissed message leaves only a reference number and a date, so that it isn't brought in a second time. The audit log never names these people. Backups made earlier keep what they held until the firm removes them **[REVIEW: the periods, and the lawful basis the firm would rely on]**.

The software also keeps on the computer: a start-up log and crash reports (technical details only: times, steps, error messages, with no client records), an audit log of changes to records (who changed what, and the values before and after — kept so the firm can show what was done), sign-in history, and each person's own preferences (such as the colour theme).

Backups contain the database and the documents, encrypted with the same key. They are written where the firm chooses: the app's own folder, another drive, a NAS, a USB drive, or a folder kept by a cloud storage program such as OneDrive, Dropbox, Google Drive or iCloud Drive. Bitopi never receives a backup.

**Backups in a cloud folder.** When the firm puts its backup folder in a cloud folder, the cloud provider holds those backups, encrypted: it holds the firm's client data, though it cannot read it without the key. The provider is then the firm's processor, so the firm should use a business account that comes with a data-processing agreement; a personal account, a consumer account or an account belonging to a member of staff should not hold client data until the firm's adviser has confirmed it **[REVIEW]**. Backups are written once and not changed, so a client whose details are erased stays in older backups, and in the provider's version history and recycle bin, until those are removed; the firm should set how long it keeps backups, and the provider's own retention, to match **[REVIEW: the retention period]**. The working database itself is never kept in a cloud folder.

**When the data is kept in a shared network folder (way 2).** A firm may keep its practice's data in a shared folder on its own NAS (network storage box) or file server, so that its PCs can use it one at a time. The data is then on the firm's NAS or file server, in the same encrypted database, with the stored documents and backups beside it; the key is never written to the shared folder. Who holds it:

| | In a shared network folder |
|---|---|
| Holds the data and the key | Every PC that has used the folder (each with its own key file), and the NAS (the data, encrypted) |
| Can read the practice's data with other tools | Whoever can use any of those PCs' Windows accounts |
| Can put an older or damaged file in place of the data | Those accounts, the NAS's administrator, anyone who can write to the share |
| Roles hold against | People using the app |
| What protects a lost or stolen PC | Disk encryption and the Windows password, on each PC |

The NAS or file server is the firm's own equipment; if someone else runs it for the firm, that party is the firm's processor **[REVIEW]**. As in every way, what the software exchanges with HM Revenue & Customs (section 3) goes from the PC in use directly to HMRC, and never through Bitopi. A template for the firm's own data protection impact assessment of this way is in `docs/legal/DPIA-WAY-2.md`. **[REVIEW: a solicitor is to confirm the wording of this paragraph and table (A12)]**

## 3. HMRC data

When a partner connects the firm's agent services account to HMRC (Settings → HMRC), the software calls HMRC's Making Tax Digital services for the firm's clients. This section says what it keeps, what it sends, and what it never does.

**What the software keeps about each client, from HMRC:**

- **Agent authorisations:** for each service (VAT; Income Tax as the main or a supporting agent), whether the firm is authorised, the requests it has made and the links HMRC gave for the client, and which of the firm's HMRC connections each authorisation is under.
- **VAT:** the client's VAT obligations (periods, due dates and whether HMRC has received the return), liabilities, payments, penalty points and late-payment penalties, HMRC's prompts, and HMRC's customer information (the effective registration date and Flat Rate Scheme). When a person checks a VAT number, the business name and address HMRC's *Check a UK VAT number* returns are kept for confirming the client.
- **VAT returns filed through the software:** the nine boxes, a fingerprint (hash) of what was sent, who confirmed it and when, how and when the client approved the figures, and HMRC's receipt (the processing date, form bundle number and payment details). Draft figures are kept until the return is sent. The receipt is also kept with the client's documents.
- **Payments started from the software:** the amount, HMRC's reference and the status of HMRC's payment journey. Card and bank details are entered on HMRC's own page in the browser; the software never sees them and never moves money.
- **Income Tax, read-only:** the client's Making Tax Digital for Income Tax status for each tax year, their businesses, their obligations (quarterly updates and the tax return), and, where the firm is the main agent, HMRC's in-year calculation, the Self Assessment account balance, payments on account and penalties. The software files nothing for Income Tax.
- **HMRC's own answers**, as HMRC sent them, so that the software can show where a figure came from and read them again after an update. They are never shown as a table.
- **The firm's connection:** the agent reference number, the access granted, when it was granted and who connected it, and HMRC's sign-in tokens.
- **An API log** of every call to HMRC: the time, the person, the client, the service, HMRC's answer code and how long it took. It never holds a token, the content of a request or answer, a VAT number or a National Insurance number.

**How it is protected.** All of it is kept in the encrypted database described in section 2, on the firm's own computers, never with Bitopi. HMRC's sign-in tokens and the application's secret are sealed a second time inside the database. They, HMRC's period keys and HMRC's raw answers stay in the part of the software that talks to HMRC; the screens never receive them. Sandbox (test) data is kept apart from live data and never shown as real. Who in the firm may see and do what is set by role and enforced by the software itself, not only on screen (section 5).

**HMRC sign-in details are never stored.** Signing in to HMRC happens on HMRC's own pages, in the computer's browser; the software never fills in, reads or keeps the HMRC user ID or password. HMRC hands back a sign-in token instead, which the software keeps sealed (above) and which lapses after 18 months, or sooner if the firm disconnects or withdraws the authority at HMRC. The software's separate vault, which a firm may switch on to keep a client's government sign-ins with that client's written permission, is never read or used by the HMRC connection.

**Export and deletion.** A client's HMRC data is part of the client's record: it is included when the firm exports that record, and it is deleted when the firm deletes the client. The exception is a VAT return filed (or attempted) through the software: it is the firm's evidence of what was sent to HMRC, so a client with one cannot be deleted, as with any other record of a submission to HMRC. Disconnecting from HMRC forgets that connection's tokens on the computer.

**How long it is kept.** HMRC data about a client is kept while the client is kept, and is updated from HMRC as the firm's connection allows. The API log is kept for 24 months and the record of each sync run for 400 days; of HMRC's raw answers, the software keeps for each client and service only the latest accepted, the latest held and the two before, and the latest answer a partner rejected. Older entries are deleted by age. **[REVIEW: whether these periods suit the firm's own retention policy, which the firm sets]**

**Lawful basis.** The firm is the controller of this data, as of the rest of its client data, and decides the lawful basis for it. For most firms it will be the performance of their engagement with the client and compliance with a legal obligation (Making Tax Digital) **[REVIEW]**.

## 4. What leaves the computer, and when

Nothing leaves the computer unless the firm turns on one of these:

| Service | When | What is sent | Who receives it |
|---|---|---|---|
| **HMRC: connecting** | A partner connects the firm's agent services account. | Nothing from the firm's data: HMRC's sign-in page opens in the computer's browser, and HMRC returns a sign-in token to the software. | HM Revenue & Customs, under its own [privacy notice](https://www.gov.uk/government/organisations/hm-revenue-customs/about/personal-information-charter). |
| **HMRC: the firm's clients** | Once connected: the hourly check of each client's data, a person's *Refresh from HMRC*, an authorisation request, a VAT return a person files, a *Pay now*. | Only what each call needs: the client's VAT number or National Insurance number; for an authorisation request, the client's VAT registration date or postcode as HMRC holds it; the nine boxes of a VAT return a person files; the amount and reference of a payment; and the fraud-prevention data below. | HM Revenue & Customs. |
| **HMRC: fraud-prevention data** | With every call the software makes to HMRC's services, because HMRC requires it by law of software that connects to Making Tax Digital **[REVIEW: cite the regulation]**. | About the computer and the person, never about clients: how the call was made (by a person, or by the background check); an identifier the software makes once for the computer; the computer's local network addresses and network-card (MAC) addresses; the screen size and window size (only on a call a person starts); the time zone; the operating system, its version, and the computer's maker and model; the Windows user name and the person's AETERNA CRM user id; whether the person signed in with a second factor, with a one-way reference to it (only on a call a person starts, and when they did); a one-way fingerprint (hash) of the firm's licence key; and the product's name and version. Nothing that cannot be read is made up. | HM Revenue & Customs only. |
| **HMRC: Check a UK VAT number** | A person checks a VAT number, for example when taking a client on. | The VAT number. | HM Revenue & Customs. |
| **Companies House** | The firm enters its own Companies House API key. Then: searches the firm makes, look-ups of a client company's profile, officers, people with significant control and filing history, and a daily check of every live client company. | Company numbers and the search terms typed, with the firm's API key. | Companies House (part of the Department for Business and Trade), under its own [terms and privacy policy](https://www.gov.uk/government/organisations/companies-house). |
| **Email** | The firm sets up sending through its own provider (SMTP, or Microsoft 365 by signing in). By default, email opens in the person's own mail app instead. | The emails the firm's staff write and choose to send, to the addresses they choose, with any of the client's files they attach. | The firm's email provider, under the firm's agreement with it. |
| **Reading a mailbox** | A partner adds one of the firm's mailboxes. Then: shortly after somebody signs in, every hour while somebody is signed in, and when a person asks. | The mailbox's user name and password, to the mail server the partner names, over an encrypted connection. Emails come back; nothing on the server is changed. | The firm's email provider, under the firm's agreement with it. |
| **The local assistant** | A manager installs the optional assistant (Ollama) on the computer. | One download of the assistant software and its model, from ollama.com. After that the assistant runs entirely on the computer; nothing about clients is sent anywhere, and the assistant is never given a client's references or NI number. | Ollama, for the download only. |
| **Links** | A person opens a link in the software (a gov.uk page, HMRC's sign-in or payment page, the Companies House register, Bitopi's website, an email or WhatsApp address). | The link is handed to the computer's browser or mail app. | That website or app. The software opens only links on a short allow-list. |

The spelling checker's dictionary ships with the software, so the spelling checker never goes online either.

## 5. Who in the firm can see what

Each person in the firm signs in with their own account, with an optional second factor (a code from an authenticator app). Partners see everything; managers see every client; staff see only the clients assigned to them. For HMRC, only a partner connects or disconnects the firm and changes the HMRC settings, only a manager or partner files a VAT return (with their password entered again), and only managers and partners see the HMRC settings and the API log. The audit log records every change with the person who made it. The firm's partners manage accounts, and the software signs people out after a period without use.

## 6. What Bitopi receives, and why

Bitopi receives personal data only when a firm contacts it:

- **Buying or renewing a licence:** the firm's name, the contact's name, email address and telephone number, the payment details needed to take payment **[REVIEW: how payment is taken and by whom]**, and the licence keys issued. Bitopi keeps a register of the keys it has issued, with the firm's name and the period covered, for as long as the firm is a customer and for 6 years afterwards for accounting and legal purposes **[REVIEW: retention]**. Lawful basis: performance of the contract, and legal obligation for the accounting records.
- **Support:** whatever the firm chooses to send — the message, the copy's version and system details the support form offers to include (never client records), and any log or screenshot the firm attaches. Bitopi asks firms to leave clients' details out of support messages. Support correspondence is kept for 2 years **[REVIEW]**. Lawful basis: performance of the contract, and Bitopi's legitimate interest in fixing faults.

Bitopi receives none of the HMRC data in section 3, and no copy of the fraud-prevention data, which goes to HMRC alone. Bitopi registers the software with HMRC and supplies the HMRC credentials it needs with the firm's licence; HMRC's developer service may show Bitopi, as the registered developer, whether the fraud-prevention data the software sends meets HMRC's specification **[REVIEW: confirm what HMRC's production report shows the developer]**.

Bitopi does not sell, share or trade this information, and uses no third-party analytics on it. It is kept on Bitopi's own systems and email **[REVIEW: name any processor, e.g. the email provider or a payment provider]**.

**The person responsible.** The individual responsible at Bitopi for the security of the software and for data protection is **[REVIEW: the responsible individual's name and role, to be named by the owner (A7)]**.

## 7. The firm's responsibilities

Because the data stays with the firm, the firm is responsible for: keeping its computers and Windows accounts secure; making backups and keeping the recovery sheet and vault passphrase safe; deciding how long to keep client data and removing it when no longer needed (the software keeps former clients' records until the firm deletes them, erases lost enquiries and undecided messages after the periods the firm sets, and AML records for the retention period the firm sets); answering data-subject requests about the data it holds; its own privacy notice to its clients, which should say that the firm uses software that exchanges their data with HMRC; keeping its HMRC connection under the firm's own agent services account and disconnecting it when no longer needed; and, if it suspects that HMRC data has been exposed, telling Bitopi at once, so that Bitopi can report to HMRC within 72 hours as HMRC's terms require, and deciding whether to report to the Information Commissioner's Office within 72 hours **[REVIEW: the incident duties of each party]**.

## 8. People's rights

Anyone whose details a firm keeps in AETERNA CRM should contact that firm, which holds the data. Anyone whose details Bitopi holds (section 6) may ask Bitopi to see, correct or delete them, or object to their use, by emailing info@bitopi.co.uk; Bitopi answers within a month. Anyone whose details HMRC holds should contact HMRC about them. A complaint can be made to the Information Commissioner's Office (ico.org.uk).

## 9. Changes

This notice is included with each release of the software and published at https://bitopi.co.uk/aeterna-crm/privacy **[REVIEW: the URL]**. Material changes are noted in the release's "What's new".

**Contact:** Bitopi, info@bitopi.co.uk, 07555 221010 **[REVIEW: postal address; whether a Data Protection Officer is required (unlikely)]**.

---

*Draft v0.3, for review: adds the HMRC connection, and the shared network folder (way 2).*
