# Keeping records up to date — invoices, work, filings, deadlines and conversations

Everything the practice records can be changed after it is made, from the screen that shows it. Each change goes in the audit log with what it was before.

The records the practice must keep — invoices, receipts, HMRC submissions, AML checks, work in progress and documents — are deleted only by a partner. Even then, cancelling an invoice or marking work *Completed* is usually the better choice, because the record stays.

Staff change the records of the clients assigned to them. Partners and managers change everyone's.

## Clients the practice no longer acts for — Clients → All clients

A client whose status is **Former client**, **Ceased** or **Dissolved**, or whose company Companies House lists as dissolved, is a *no longer* client. Nothing about them is removed or changed: their record, registers, documents, invoices and history all stay, and their file opens as before.

What changes is everyday work. Deadlines, Risk, Forecast, the Companies House check, onboarding gaps, AML reviews and Home's figures leave them out. Every screen uses the same rule, so the figures agree. What they still owe stays in Billing until it is paid or written off.

On the client list:
- **Current**, **No longer clients** and **Everyone** at the top choose which clients are listed, with how many each holds. The list starts on *Current*.
- The search looks through every client: name, client code, trading name, other names, email and company number. When it finds clients in the list not shown, it says how many, with **Show everyone**.
- Choosing a status in *All statuses* (Ceased, say) lists those clients whichever of the three is chosen.
- Their due dates are shown as dates, not as overdue.

Go to… and every client picker still find them, marked *Former client*, *Ceased* or *Dissolved*. On an equally good match, a current client comes first.

To take a client back on, give them a current status (Active, say). Clients given *Ceased* or *Inactive* by an earlier version keep that status: *Ceased* now counts as no longer a client, and *Inactive* stays current.

## References that fail their check

UTRs, VAT numbers, company numbers, National Insurance numbers, PAYE and Accounts Office references, and the other references the app knows are checked as they are typed. The practice's rule is to keep and flag, never refuse:
- a reference that fails its check is saved as it was typed, with the reason shown beside it;
- it is flagged under *Issues found in the data* on the client's file, naming the reference and where it is, but not repeating a UTR or National Insurance number;
- when it is corrected, or cleared, the flag closes by itself. If the workbook import had raised an issue about the same kind of reference, that closes too once nothing on the client fails that check;
- the client record never takes a failing UTR or PAYE reference from a register.

This applies on the client record, the payroll and Self Assessment registers, partners and trustees, *More references* and clients pasted from a spreadsheet. The practice's own references (Practice details) are kept with the reason beside them, without an issue. Only an empty reference, or one longer than any reference, is refused.

## Invoices — Billing → Invoices and payments

**New invoice** asks for:
- the client;
- the **invoice number**. Left blank, the app gives the next number after the last invoice: *INV-0042* is followed by *INV-0043*, and *DA/2026/099* by *DA/2026/100*;
- the amount before VAT, with VAT added at 20% or typed in;
- the invoice date and the due date (14 days later, unless changed);
- what it is for.

**Change** opens an invoice to correct any of that, and to say where it stands:
- **Open** — still owed;
- **Paid** — on a date (today unless you choose another), and how it was paid;
- **Cancelled** — no longer owed.

The rules:
- An invoice number is used once. *INV-7* and *inv-7* count as the same number. Two older invoices that already share a number can still be changed; only a new or changed number is checked.
- The due date can't be before the invoice date. The date paid can't be in the future.
- An invoice with money received against it stays with its client. Moving it to another client is refused.
- Cancelling an invoice with money received against it frees that money. It pays the client's other open invoices, oldest first, and anything left over is a credit for the client.
- *Paid* settles an invoice whether or not a receipt covers it. To record money as it arrives, add a receipt on the client's record (*£ AR*) instead.

The figures at the top — invoiced, received and owed — work out what is owed in the same way as every other screen. *Open*, *Overdue*, *Paid*, *Cancelled* and *All* choose which invoices are listed; *Find* searches clients, numbers and what each invoice was for.

## Work in progress — Billing → Work in progress

Each job has a client, what the work is, who is doing it, a deadline, where it stands (*Not started*, *Waiting on client*, *In progress*, *Ready for review*, *Completed*) and notes.

- The list shows the work on the go, soonest deadline first. Late work is marked.
- *Completed* and *All* show the rest.
- Who is doing it must be someone with an account here. A name from before that has no account stays until it is changed.

## Submissions to HMRC — Compliance → HMRC and AML

**Log a submission** records:
- what was submitted: VAT return, CT600, SA100, SA800, SA900, payroll, P11D, CIS return or something else;
- the date submitted (today unless changed — never in the future) and who submitted it (you, unless changed);
- the tax year and the period;
- how it was submitted;
- HMRC's receipt reference, the submission or correlation ID and the IRmark;
- the outcome, HMRC's response and notes.

**The deadline this files.** A new submission can close the client's deadline at the same time:
- the app chooses the open deadline that matches the return (a VAT return closes the VAT deadline, and so on);
- you can choose another, or *None of these*;
- that deadline is marked filed on the date submitted, with HMRC's reference.

**Change** corrects a submission later — for example, to record HMRC's acknowledgement.

## AML checks — Compliance → HMRC and AML

Each client has one check under the Money Laundering Regulations 2017. It records:
- **the risk**: low, medium or high. Choosing *high* ticks *Enhanced due diligence needed*. A high-risk client must have it (regulation 33), so the app won't save one without it.
- **customer due diligence**: whether it is complete, and the date. The date is asked for when it is first ticked.
- **identity**: two identity documents and a proof of address, each with *Seen and checked*;
- **screening**: whether the politically exposed person and sanctions checks are done;
- **the source of funds and wealth**, and notes;
- **the next review.** The usual time is a year for high risk, two for medium and three for low, counted from the due diligence date. A button sets it.

Reviews past their date are counted at the top and marked in red.

**Clients with no check yet** are listed under the table. Press a name to start that client's check. Choosing a client that already has a check opens it, so it is never overwritten by a blank one.

## Deadlines — Compliance → Deadlines and the client file

Each deadline in the list has:
- **Mark filed**: the date filed (today unless changed) and the reference HMRC or Companies House gave;
- **Not needed**: when there is nothing to file.

Either way, the deadline leaves the list, and Home's figures with it.

A deadline that comes from a due date on the client record (shown as *Date from the client record*) is closed by recording a filed period for that date. The client record itself isn't changed. When Companies House checks move the date on, the next deadline appears.

**On the client file**, the *Deadlines* panel lists everything open for that client, from both places. There you can also:
- **add a deadline** the workbook didn't bring in: its kind, its period or tax year, and when it is due. One deadline per period, as the import keeps them;
- **change** a deadline's status, due date, period, reference or notes;
- see the deadlines **filed and closed**, and **open one again**. Opening it again clears the date it was filed.

**Who a deadline is with** is the client's person, unless a partner or manager gives it to someone else.

## Contacts — the client file

The people at the client: their name, the kind of contact (director, payroll, bookkeeper and so on), their role, email and phone.
- One of them can be the client's **main contact**. Making someone the main contact makes the previous one not.
- **Companies House identity verification** is recorded for each person: whether they hold a personal code, or are verified and on which date.
- A contact needs a name or an email address. An email or phone number is checked when it is typed or changed. One that came with an import and looks odd stays until it is changed.

## Issues found in the data — the client file

Problems found when the workbook was imported or checked, and references saved that fail their check (see *References that fail their check*, above): two VAT numbers, a mistyped UTR, a row that didn't match a client. Most say what to do. Work through them:
- **I'm looking at it**, then **Resolved**. Anyone who works on the client can do this.
- **Accept the risk** is for partners and managers. They also handle the issues that aren't about one client.

Resolved issues are kept, with who resolved them and when, and can be opened again.

## The client file's registers — payroll, pensions, Self Assessment, links and other names

Below Contacts, the client file has a panel for each of these, and the links at the top of the file jump to them. Anyone who works on the client can change them; every change goes in the audit log with the values before and after.

### Payroll

- **A PAYE scheme**: the employer PAYE reference (like `123/AB45678`), the Accounts Office reference, how often they pay, where the scheme stands (running, not started yet, dormant, closed) and the client's payroll contact, chosen from their contacts. Both references are checked as they are typed; one that fails its check is saved as typed and flagged under Issues until it is corrected. A client can't have the same PAYE reference twice.
- **A payroll year** under a scheme: the tax year (like `2025-26`), how many employees, and notes. One line per tax year.
- The first PAYE reference saved that passes its check fills the client record's PAYE reference if it was empty. It never overwrites one.
- Removing a scheme removes its years with it.

### Workplace pensions

- The provider, The Pensions Regulator's letter code (10 digits; each employer has its own, so the same code can't be recorded for two clients), the duties start date, the date of the last declaration of compliance and where it stands, and the last payment date.
- **Re-declaration deadlines.** With a duties start date, the app adds the next re-declaration of compliance to the client's deadlines. It is due within five months of the third anniversary of the duties start date, then of each re-enrolment date three years on. A re-declaration whose date passed in the last six months is added too, marked *not known*, so someone confirms it was made.
- The rule assumes each re-enrolment used the anniversary, as The Pensions Regulator recommends. A practice can move its re-enrolment date by up to three months either way: check the dates against the Regulator's letters and change a deadline's due date if needed.
- **Changing the duties start date** archives the open re-declaration deadlines made from the old date (with a note saying why) and adds the new ones. Changing it back restores the archived ones. **Removing the pension** archives them. Deadlines already filed are never touched.

### Self Assessment

- **The registration**, one per client: the UTR (checked as it is typed), what the business does, how the return is filed (our agent gateway, another agent, the client's own gateway, software filing; more than one can apply), the first and last tax years on file, and where the registration stands.
- A UTR that fails its check is saved as typed and flagged under Issues. One that passes fills the client record's UTR if it was empty. If the two differ, the panel says so.
- **Sources of income**, one line each: self-employment, property, partnership, employment, company director, CIS subcontractor, pension or other, with a few words of detail.

### Linked clients

- Two clients can be linked: *director of*, *shareholder of*, *connected to*, *spouse / partner* and *group member*.
- A link reads from both sides. "Director of Alpha Ltd" on Jo Bloggs's file is "Jo Bloggs is a director of this client" on Alpha Ltd's. *Connected to*, *spouse / partner* and *group member* read the same both ways.
- A client can't be linked to itself, or to the same client the same way twice. Staff see a link to a client they don't work on as *a client you don't work on*, with its client code but not its name.

### Other names

- A client's other names: *also known as* (a maiden name, say), *trading as*, or *former name* (a company's old name).
- Go to… and every client picker find a client by any of them, as well as by name, code, trading name and company number.
- A name the client already has, as its own or another, isn't added twice.

## Services, partners and trustees — the client's panel

**Services** lists what the practice provides to the client: the fee, how often, when it is next due and who does it. *Add a service*, change one, or remove one. A service the practice no longer provides can be kept on record instead: untick *The practice provides this now*. Only partners and managers choose who does the work.

**Partners** (partnerships, LLPs and limited partnerships) and **Trustees** (trusts and estates) list the people behind the client:
- each person's role;
- their share (partners and beneficiaries);
- for partners, their capital account, which can be below zero, and their UTR;
- for a trust's people, their date of birth;
- their National Insurance number;
- when they joined and left.

UTRs and National Insurance numbers are checked. A mistyped one is kept as typed and flagged under Issues with the person's name; the flag closes when it is corrected, or when the person is taken off the list.

The current partners' shares can't come to more than 100%, nor can the current beneficiaries'. Someone who has left doesn't count.

## Communications — Clients → Communications

One conversation per client:
- the emails and WhatsApp messages sent;
- the calls, meetings and notes logged.

Choose a client on the left. A red number beside a name is follow-ups due today or overdue.

**Whole practice**, at the top of the list, shows:
- the follow-ups overdue or due in the next week, each with *Done*;
- the latest messages and calls for every client.

**Write a message:**
- **Template.** Choose one. A client with its own version of a template gets that version.
- **Suggest one.** The app picks the template that suits the client now, and says why. It checks, in this order:
  1. a filing overdue;
  2. fees overdue;
  3. a deadline due in the next 45 days;
  4. information still missing from the client's file;
  5. a new client who hasn't had a welcome letter.
- **Placeholders** such as `{client_name}` are filled in from the client's record. `{amount_owed}` and `{amount_overdue}` come from its invoices and receipts. Anything still in braces is listed, for you to fill in.
- **Email to** offers the address on the client record, then each contact's.
- **WhatsApp to** offers the numbers the same way. A UK number written as *07700 900123* is sent to WhatsApp as *447700900123*. A number written with *+* or *00* keeps its own country code.
- **Sending.** The email button sends through the mail app, or from the app, as Settings → General → Email says. WhatsApp opens with the message filled in, for you to send from there. *Email and WhatsApp* does both, email first.

Every message is recorded in the client's conversation.

**Log a call or meeting** records:
- what it was (a phone call, meeting, email, letter or note to file);
- how, when, and who it was;
- what was said or agreed;
- an optional date to follow up.

Each entry can be changed. *Follow-up done* clears its reminder, and *Delete* removes it. *Remove* takes a message out of the client's log; it doesn't recall the message itself.

*Everything*, *Messages*, *Calls and meetings* and *Follow-ups* choose what the conversation shows. The client file's *Conversation* button opens a client's conversation here.

### The Fee Payment Reminder template

A new built-in template, for chasing fees. It uses `{amount_overdue}` and `{amount_owed}`. It appears on an existing installation too, beside your own wording of the others. Change its wording in Communications → Templates.
