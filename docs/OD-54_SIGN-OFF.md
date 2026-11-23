# OD-54 — Sign-off of the statutory readings the deadline rules use

**For:** a qualified accountant at the practice (ACA, ACCA, CTA or equivalent).
**Why:** AETERNA CRM works out accounts, Corporation Tax and confirmation statement deadlines from the readings below. P7.27 is built only once they are signed off (`docs/06_Plan.md`, OD-54). Each worked-out date names the section it rests on, and a manager can change any date by hand, with a reason. Later periods are still worked out by the rules, and *Undo the override* returns a date to them (07 §36.6).
**Status:** signed off by the owner, a qualified person, on 23 November 2026, agreeing every row as written except three corrections: row 12's 30-month example (the second CT600 is due 31 Mar 2029, not 30 Sep 2028); row 12's reading gains FA 1998 Sch 18 para 14(1)(d) (never before 3 months after HMRC's notice to file was served, used when that date is recorded; P7.46b, P7.46c); and row 14 cites CTA 2009 s10(1)(c), not s10(1)(d). The signed copy is kept offline by the owner and is not committed.
**This sheet is not legal advice.** It sets out how the software reads the law, so that a qualified person can confirm or correct it.

For each row, tick **Agree** or write the correction. The examples are the engine's expected results (07 §36.7). Please check them too.

| # | Section | How the app reads it | Worked example | Agree | Correction |
|---|---|---|---|---|---|
| 1 | CA 2006 s442(2) | A private company's accounts are due 9 months after the end of the period of account | Not the first period, extended 1 Apr 2026 – 30 Jun 2027: due **31 Mar 2028** | ☑ | |
| 2 | CA 2006 s442(3) | A company's **first** period longer than 12 months, whether set at incorporation, extended or shortened: accounts are due on the later of 9 months from the first anniversary of incorporation and 3 months after the period end | Incorporated 1 Jan 2026, first period extended to 30 Jun 2027: due **1 Oct 2027** | ☑ | |
| 3 | CA 2006 s442(4) | A period shortened by a notice under s392: due on the later of the normal date and 3 months from the notice | Shortened to 1 Apr – 31 Dec 2026 by notice on 15 Oct 2026: due **30 Sep 2027**. Incorporated 15 Apr 2026, first period 15 Apr 2026 – 30 Apr 2027 (s391(4)) shortened to 31 Mar 2027 by notice on 1 Sep 2027: the normal date is 9 months after the end, 31 Dec 2027 (s442(2): the shortened period is not over 12 months), later than 3 months from the notice (1 Dec 2027), so due **31 Dec 2027**. The same, by notice on 1 Dec 2027: due **1 Mar 2028** (3 months from the notice is later). Both notices come before the unshortened period's deadline, 15 Jan 2028 (s392(4); s442(3)) | ☑ | |
| 4 | CA 2006 s390(3) | When the directors make the accounts up to a date within 7 days either side of the accounting reference date, the period is treated as ending on the reference date for working out the due date | Reference date 31 Mar, accounts made up to 4 Apr: worked from **31 Mar** | ☑ | |
| 5 | CA 2006 s391(5) | Only the first accounting reference period, as set at incorporation, is the "first period" in the s391 sense; later changes are made under s392 | — | ☑ | |
| 6 | CA 2006 s392(1)–(2) | A period may be shortened with no minimum length | — | ☑ | |
| 7 | CA 2006 s392(5) | A period may not be extended beyond 18 months; the app refuses it unless a partner records the administration exception | A change to 1 Apr 2026 – 31 Dec 2027 (21 months) is refused without the exception | ☑ | |
| 8 | CA 2006 s392(3) | A period may not be extended again within 5 years of the end of an earlier extended period; the app refuses it unless a partner records an exception (aligning with a subsidiary or parent undertaking, administration, or the Secretary of State's approval), with evidence | — | ☑ | |
| 9 | CA 2006 s392(4) | A notice for a previous period given after that period's filing deadline is invalid, with no override; the app points to "the year end was recorded wrongly" or to recording Companies House's period instead | — | ☑ | |
| 10 | CA 2006 s853A | The next confirmation statement's review period runs from the confirmation date actually used, so a statement filed early moves the next one | Anniversary 15 Mar, made up on 1 Nov 2026: next due **15 Nov 2027**, nothing on 15 Mar 2028 | ☑ | |
| 11 | CTA 2009 s10(1)(a) | A Corporation Tax accounting period is at most 12 months. A longer period of account splits into 12-month CT periods from its start, the last taking the remainder | 1 Apr 2026 – 30 Sep 2028 (30 months, administration): CT periods end **31 Mar 2027, 31 Mar 2028, 30 Sep 2028** | ☑ | |
| 12 | FA 1998 Sch 18 para 14(1) | The CT600 for each CT period is due on the latest of: 12 months after that CT period ends; 12 months after the period of account ends, if that period is 18 months or less; 30 months from its start, if longer; and 3 months after the date HMRC's notice to deliver a company tax return (CT603) was served (para 14(1)(d)). The app uses the (d) limb only when the notice's served date is recorded on the accounting period; without it the limb is ignored, as it can only make a date later | Extended 1 Apr 2026 – 30 Jun 2027: both CT600s due **30 Jun 2028**. The 30-month example in row 11: **30 Sep 2028, 31 Mar 2029, 30 Sep 2029** (the second CT period ends 31 Mar 2028, and 12 months after it, 31 Mar 2029, is later than 30 months from the start) | ☑ | Corrected by the owner, 23 Nov 2026: the second CT600 of the 30-month example is due 31 Mar 2029, not 30 Sep 2028; the reading gains para 14(1)(d), used when the notice's served date is recorded |
| 13 | CT payment (TMA 1970 s59D) | Corporation Tax is payable 9 months and 1 day after each CT period ends (not a large company paying by instalments) | Row 12's first example: payments **1 Jan 2028** and **1 Apr 2028**. Row 11's: **1 Jan 2028, 1 Jan 2029, 1 Jul 2029** | ☑ | |
| 14 | CTA 2009 s10(1)(c) and s12 | A CT period ends when trading stops, or the day before winding up begins, and **never** on a strike-off or dissolution date. Accounts and confirmation statements carry on until the company is dissolved, usually as dormant | Trading stops 30 Jun 2027: the final CT period ends **30 Jun 2027**; Companies House filings continue | ☑ | Corrected by the owner, 23 Nov 2026: the citation is s10(1)(c) (the company ceases to trade), not s10(1)(d), which is about UK residence; the reading is unchanged |

Row 13 states the engine's existing CT payment rule, for completeness. It isn't one of OD-54's listed readings.

**Anything else the reviewer wants the rules to handle differently:**

&nbsp;

&nbsp;

| | |
|---|---|
| Name | |
| Qualification and membership number | |
| Signature | |
| Date | |

Return a scan or photo of this sheet, or the corrections typed out, to the owner. The owner records it under OD-54 (owner action A17), and P7.27 is then built to the signed readings. Never commit the signed copy if it holds personal details: record only that it was signed, on what date, and the corrections.
