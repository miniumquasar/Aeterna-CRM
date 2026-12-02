# AETERNA CRM — DPIA template: the practice's data in a shared network folder (way 2)

> **DRAFT — a template, for a solicitor's review before release (A12).** It is not legal advice. A practice completes it for itself, as the controller of its clients' data, before it keeps its practice's data in a shared network folder. Fill in every **[FIRM]** marker; points a solicitor should settle are marked **[REVIEW]**.

**Firm:** **[FIRM]**  **Completed by:** **[FIRM]**  **Date:** **[FIRM]**  **Next review:** **[FIRM]**

## 1. What is being done

The firm keeps its AETERNA CRM data (clients, records, documents, communications, references, sign-ins, HMRC data and the audit log) in a shared folder on its own NAS or file server, reached over SMB by the firm's PCs. **One PC at a time** uses the data; the software enforces that with a lease on the folder. The database is encrypted (SQLCipher, AES-256); each PC that has used the folder keeps the key in its own PC folder, never on the share. The software exchanges data with HM Revenue & Customs (Making Tax Digital) and, if the firm turns it on, Companies House, from the PC in use; Bitopi receives none of it (privacy notice, sections 3, 4 and 6).

- NAS or file server (make, model, location): **[FIRM]**
- Who administers it, and whether that is a third party (a processor): **[FIRM]**
- The PCs that will use the folder: **[FIRM]**
- Categories of people and data, including special category or criminal-offence data (for example from AML checks): **[FIRM]**
- Lawful basis: **[FIRM]** **[REVIEW]**

## 2. Why a DPIA

The firm decides whether a DPIA is required (UK GDPR, Article 35). Keeping a whole practice's client data, including National Insurance numbers and HMRC data, on shared storage reached by several PCs is worth assessing even where it is not strictly required. **[REVIEW]**

## 3. Who is trusted

| | In a shared network folder |
|---|---|
| Holds the data and the key | Every PC that has used the folder (each with its own key file), and the NAS (the data, encrypted) |
| Can read the practice's data with other tools | Whoever can use any of those PCs' Windows accounts |
| Can put an older or damaged file in place of the data | Those accounts, the NAS's administrator, anyone who can write to the share |
| Roles hold against | People using the app |
| What protects a lost or stolen PC | Disk encryption and the Windows password, on each PC |

## 4. The limits of this way, and the risks

| Limit (as the software states it) | Risk to people | Measure | Likelihood / severity after the measure |
|---|---|---|---|
| **One PC at a time.** A second PC shows "In use on *PC-NAME*… One PC at a time can use the practice's data." The folder is let go a few seconds after the last person signs out there. | Low: work waits; no data is exposed. | Staff told to sign out when they finish. | **[FIRM]** |
| **A connection lost in the middle of a save can damage the file.** A Wi-Fi drop or a NAS power cut breaks the share's promise that a write has reached the disk. A PC that loses the share closes the data at once. | Loss of availability or integrity of client records. | Wired PCs; a UPS for the NAS; nightly backups to another disk; the NAS's snapshots on. | **[FIRM]** |
| **Slower than a local disk.** Every change waits for the NAS. | None to people. | A busy office uses another way. | **[FIRM]** |
| **The NAS's administrator, and anything that can write to the share, can replace the file.** Each PC refuses data older than the newest it has seen; beyond that it can't tell. | Integrity: an older or altered file put in place. | A share only the practice's people can reach; two-factor sign-in for the NAS's administrator; QuickConnect and other remote access off unless the firm's IT has secured them. | **[FIRM]** |
| **A sync program running on the NAS itself** that copies the live folder can't be seen from a PC. | Integrity, and a copy outside the firm's control. | No NAS sync or cloud backup app watching the live folder; back up the NAS's backup folder instead. | **[FIRM]** |
| **Every PC that has used the folder holds the key.** | Confidentiality, if a PC is lost or stolen. | Disk encryption (BitLocker or FileVault) and a Windows password on every PC; the steps for a lost PC (section 5). | **[FIRM]** |
| **Roles hold against people using the app**, not against someone who can use a PC's Windows account. | Confidentiality, within the firm. | Each person has their own Windows account; screens lock when left. | **[FIRM]** |

Other risks the firm identifies: **[FIRM]**

## 5. A lost or stolen PC

The steps of the admin guide (`docs/ADMIN-GUIDE.md`, section 10a):

1. Note when and where it was lost, and whether its disk was encrypted and its Windows account had a password.
2. Change the NAS password of every account that PC used, and remove its access to the share.
3. Change the AETERNA CRM password of everyone who signed in on it.
4. Decide, with the firm's adviser, whether the loss is a personal data breach that must be reported to the Information Commissioner's Office. A reportable breach must be reported to the ICO **within 72 hours** of the firm becoming aware of it. Record the decision either way.
5. If HMRC data may have been exposed, tell Bitopi at once, so that Bitopi can report to HMRC as HMRC's terms require.

Who in the firm carries these out: **[FIRM]**

## 6. Retention and erasure

The live data, the stored documents and the backups on the NAS are kept as the firm's retention policy says: **[FIRM]**. A client erased in the software stays in older backups and in the NAS's snapshots until those are removed; set their retention to match. **[REVIEW]**

## 7. Outcome

- Residual risk, and whether the ICO must be consulted before processing (Article 36): **[FIRM]** **[REVIEW]**
- Approved by (a partner): **[FIRM]**  **Date:** **[FIRM]**
- Data protection lead's advice, and whether it was followed: **[FIRM]**

---

*Template v0.1, for review: way 2, the shared network folder.*
