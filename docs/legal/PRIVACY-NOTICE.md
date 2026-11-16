# AETERNA CRM — Privacy notice

> **DRAFT — for a solicitor's review before release.** Written by the development team from how the software actually works. It is not legal advice. Points a solicitor should settle are marked **[REVIEW]**.

This notice explains what AETERNA CRM does with information, and what Bitopi (the vendor) does with the little it receives. It is written for the accountancy practices (firms) that use the software, and for the people whose details those firms keep in it.

## The short version

- **The data is kept where the firm puts it, and never with Bitopi.** AETERNA CRM is a desktop application with no Bitopi cloud service behind it. The practice's data — clients, records, documents, communications, references and sign-ins — is kept in an encrypted database on the computer where the software is installed, and in the encrypted backups the firm makes, wherever the firm chooses to keep them, which may be a cloud folder (section 2). Bitopi cannot see it, does not receive it, and has no way to reach it.
- **The software does not phone home.** It makes no connection to Bitopi. It does not check for updates, does not report usage or crashes, and does not send analytics. Licence keys are checked on the computer itself.
- **It connects to other services only when the firm turns them on**, and then only to those services: Companies House, the firm's own email provider, and the download of the optional local assistant.
- **Bitopi receives information only when a firm contacts it**: to buy or renew a licence, or for support.

## 1. Who is responsible for what

**The firm** that uses AETERNA CRM is the controller of the personal data it keeps in it (its clients, their contacts, officers, employees and so on), under UK GDPR and the Data Protection Act 2018. The firm decides what is recorded, who in the firm may see it, how long it is kept, and how it is backed up.

**Bitopi** is the controller only of the information firms send it directly (section 5). Bitopi is not a processor of the firm's data, because the software gives Bitopi no access to it **[REVIEW]**.

## 2. What the software keeps, and where

Everything the firm enters is stored in `%APPDATA%\AETERNA CRM` on each computer (for each Windows account), in an encrypted SQLite database (SQLCipher, AES-256), with stored documents beside it. Particularly sensitive values — National Insurance numbers, Companies House authentication codes, identity-document numbers from AML checks, and stored government sign-ins in the vault — are encrypted a second time inside the database. The encryption key is kept in a file beside the database and on the printed recovery sheet; the vault's passphrase is never stored.

The software also keeps on the computer: a start-up log and crash reports (technical details only: times, steps, error messages, with no client records), an audit log of changes to records (who changed what, and the values before and after — kept so the firm can show what was done), sign-in history, and each person's own preferences (such as the colour theme).

Backups contain the database and the documents, encrypted with the same key. They are written where the firm chooses: the app's own folder, another drive, a NAS, a USB drive, or a folder kept by a cloud storage program such as OneDrive, Dropbox, Google Drive or iCloud Drive. Bitopi never receives a backup.

**Backups in a cloud folder.** When the firm puts its backup folder in a cloud folder, the cloud provider holds those backups, encrypted: it holds the firm's client data, though it cannot read it without the key. The provider is then the firm's processor, so the firm should use a business account that comes with a data-processing agreement; a personal account, a consumer account or an account belonging to a member of staff should not hold client data until the firm's adviser has confirmed it **[REVIEW]**. Backups are written once and not changed, so a client whose details are erased stays in older backups, and in the provider's version history and recycle bin, until those are removed; the firm should set how long it keeps backups, and the provider's own retention, to match **[REVIEW: the retention period]**. The working database itself is never kept in a cloud folder.

## 3. What leaves the computer, and when

Nothing leaves the computer unless the firm turns on one of these:

| Service | When | What is sent | Who receives it |
|---|---|---|---|
| **Companies House** | The firm enters its own Companies House API key. Then: searches the firm makes, look-ups of a client company's profile, officers, people with significant control and filing history, and a daily check of every live client company. | Company numbers and the search terms typed, with the firm's API key. | Companies House (part of the Department for Business and Trade), under its own [terms and privacy policy](https://www.gov.uk/government/organisations/companies-house). |
| **Email** | The firm sets up sending through its own provider (SMTP, or Microsoft 365 by signing in). By default, email opens in the person's own mail app instead. | The emails the firm's staff write and choose to send, to the addresses they choose. | The firm's email provider, under the firm's agreement with it. |
| **The local assistant** | A manager installs the optional assistant (Ollama) on the computer. | One download of the assistant software and its model, from ollama.com. After that the assistant runs entirely on the computer; nothing about clients is sent anywhere, and the assistant is never given a client's references or NI number. | Ollama, for the download only. |
| **Links** | A person opens a link in the software (a gov.uk page, the Companies House register, Bitopi's website, an email or WhatsApp address). | The link is handed to the computer's browser or mail app. | That website or app. The software opens only links on a short allow-list. |

The spelling checker's dictionary ships with the software, so the spelling checker never goes online either.

## 4. Who in the firm can see what

Each person in the firm signs in with their own account. Partners see everything; managers see every client; staff see only the clients assigned to them. The audit log records every change with the person who made it. The firm's partners manage accounts, and the software signs people out after a period without use.

## 5. What Bitopi receives, and why

Bitopi receives personal data only when a firm contacts it:

- **Buying or renewing a licence:** the firm's name, the contact's name, email address and telephone number, the payment details needed to take payment **[REVIEW: how payment is taken and by whom]**, and the licence keys issued. Bitopi keeps a register of the keys it has issued, with the firm's name and the period covered, for as long as the firm is a customer and for 6 years afterwards for accounting and legal purposes **[REVIEW: retention]**. Lawful basis: performance of the contract, and legal obligation for the accounting records.
- **Support:** whatever the firm chooses to send — the message, the copy's version and system details the support form offers to include (never client records), and any log or screenshot the firm attaches. Bitopi asks firms to leave clients' details out of support messages. Support correspondence is kept for 2 years **[REVIEW]**. Lawful basis: performance of the contract, and Bitopi's legitimate interest in fixing faults.

Bitopi does not sell, share or trade this information, and uses no third-party analytics on it. It is kept on Bitopi's own systems and email **[REVIEW: name any processor, e.g. the email provider or a payment provider]**.

## 6. The firm's responsibilities

Because the data stays with the firm, the firm is responsible for: keeping its computers and Windows accounts secure; making backups and keeping the recovery sheet and vault passphrase safe; deciding how long to keep client data and removing it when no longer needed (the software keeps former clients' records until the firm deletes them, and AML records for the retention period the firm sets); answering data-subject requests about the data it holds; and its own privacy notice to its clients.

## 7. People's rights

Anyone whose details a firm keeps in AETERNA CRM should contact that firm, which holds the data. Anyone whose details Bitopi holds (section 5) may ask Bitopi to see, correct or delete them, or object to their use, by emailing info@bitopi.co.uk; Bitopi answers within a month. A complaint can be made to the Information Commissioner's Office (ico.org.uk).

## 8. Changes

This notice is included with each release of the software and on the download page. Material changes are noted in the release's "What's new".

**Contact:** Bitopi, info@bitopi.co.uk, 07555 221010 **[REVIEW: postal address; whether a Data Protection Officer is required (unlikely)]**.

---

*Draft v0.1, for review.*
