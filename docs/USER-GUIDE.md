# AETERNA CRM — user guide

For everyone in the practice. Installing the app, upgrading it and uninstalling it are in [INSTALLING.md](INSTALLING.md); backups, people, the vault, the licence and the Companies House key are in [ADMIN-GUIDE.md](ADMIN-GUIDE.md), for partners and managers; the HMRC connection, the client file's HMRC tab and filing a VAT return are in [HMRC.md](HMRC.md).

AETERNA CRM keeps everything about the practice's clients on the practice's own computer: the clients and their registers, deadlines, HMRC submissions, AML checks, tasks, invoices and work in progress, communications, references and the vault. Nothing is kept in the cloud, and the database is encrypted.

## 1. The first start: the setup wizard

A new installation opens on the setup wizard. Six steps set the practice up on this computer; after that, the sidebar and Go to… (Ctrl K) reach every screen.

| Step | What it does | Can it wait? |
|---|---|---|
| **Your firm** | The firm's name and contact details, for reports, exports and the recovery sheet. Only the name is needed. | No |
| **First partner** | Your own account: a username and a password. You are signed in straight away. | No |
| **Recovery sheet** | Saves or prints the encryption key, so a backup can be restored on another computer. | Yes — a reminder stays at the top of the app until it is done |
| **Vault passphrase** | Sets up the vault for clients' government sign-ins and codes. | Yes — Settings → Vault |
| **Trial or licence** | Shows the 60-day free trial, or takes a licence key. | Yes — Settings → Licence |
| **Import** | Imports the master client workbook. | Yes — Settings → Import |

When the first-run question is switched on (from P9.10), a new installation first asks **"Does your practice already use AETERNA CRM?"**. *Yes* brings the practice onto this PC from a backup file and its recovery sheet. That suits replacing a PC, or a second PC that only needs to look: work done on this PC afterwards stays on this PC and does not go back to the other one. *No* sets up a new practice, with the workbook brought in straight after your partner account if you choose.

Stopping part-way is fine: sign in as the partner and the wizard carries on from the first step not done. **Moving to a new computer?** The wizard's first screen has *Restore from a backup*: that brings the practice back from a backup and its recovery sheet instead of setting up afresh.

## 2. Signing in and out

Each person has a username and a password. Sign out is at the foot of the sidebar. The app signs out by itself after 30 minutes without use (a partner can choose another time), with a warning a minute before, and it locks after repeated wrong passwords until a partner unlocks it. Some actions — printing the recovery sheet, opening the vault — ask for your password again.

Your own password: Settings → Your sign-in. The same place can add a second factor, a six-digit code from an authenticator app asked for after your password; if you lose your phone, a partner can turn it off for you in Settings → People. HMRC wants it for filing: see [HMRC.md](HMRC.md), *The second factor at sign-in*.

## 3. Finding your way

### The sidebar

| Group | Entry | What it holds |
|---|---|---|
| Your day | **Home** | Today's figures: deadlines due, tasks, money owed, backups and the licence, each opening the screen behind it |
| | **Tasks** | Tasks grouped by when they are due: overdue, today, the next 7 days, later |
| | **Calendar** | Deadlines and tasks by month |
| Clients | **Clients** | The client list (current clients to start with; *No longer clients* and *Everyone* list the rest) and each client's file |
| | **Communications** | Emails, calls and meetings with clients; templates |
| Compliance | **Deadlines** | Every open deadline, with filters by due date, kind and who looks after the client |
| | **HMRC** | HMRC submissions logged, with the reference HMRC gave and what HMRC said |
| | **AML** | Each client's AML checks: due diligence, the risk level and when the next review is due |
| | **Risk** | Every client ranked by what needs attention, with the reasons |
| Money | **Billing** | Invoices, receipts and what is owed |
| | **Work in progress** | Unbilled time |
| | **Forecast** | Deadlines, work and money over the months ahead |
| | **Reports** | The practice report and exports |
| The practice | **Security** | The practice's protection in one place: backups, the recovery sheet, the vault, the audit log and sign-ins |
| | **Settings** | Appearance, your sign-in, firm details, people, email, backups, licence, notifications, vault, Companies House, the assistant, import |

Screens with no entry of their own — Activity, Onboarding gaps, Practice details, the Licence, About and help — open from the screens that lead to them, from the bell, and from Go to…. About and help is at the foot of the sidebar.

### Go to… (Ctrl K, or ⌘K on a Mac)

Type part of a client's name, code, trading name or company number, a reference, a task or a deadline, or the name of a screen, then press Enter.

### The menu

Press Alt to show it on Windows. **File** has Settings and Exit; **Edit** the usual editing commands; **View** has Go to…, zoom and full screen; **Help** has these guides, contacting support and the download page.

### Keyboard and accessibility

Tab and Shift Tab move between controls, with an outline showing where you are; Space or Enter presses a button; the arrow keys move along tabs and table rows; Escape closes a dialog and the keyboard goes back to where it was. Every control has a name a screen reader can read, and messages are read out as they appear. Settings → Appearance has Day, Night and Auto, the colour themes, Effects (Lite for a modest PC), Reduce motion and Reduce transparency.

## 4. Clients and the client file

**The client list** shows current clients first, with the search looking through everyone. Open a client to see the client file: everything about them in tabs — Overview, Contacts, Registers (payroll, workplace pensions, Self Assessment, income sources, linked clients and other names), Deadlines, Work, AML, Communications, Documents, References, Companies House, HMRC and Issues.

- **References** (UTR, VAT number, company number, NI number, PAYE and Accounts Office references) are checked as you type. One that fails its check is kept as you typed it, with a note, and flagged under Issues; the flag closes by itself once it is corrected.
- **Sensitive values** — NI numbers, Companies House authentication codes, ID document numbers — are sealed in the database and shown only when asked for.
- **Clients you no longer act for** (Former client, Ceased, Dissolved) stay on file in full but drop out of everyday work: deadlines, risk, forecasts and reminders leave them out; what they still owe stays in Billing. To take a client back on, give them a current status.
- **The HMRC tab**, once a partner has connected the practice to HMRC: the client's authorisation, VAT periods, liabilities, payments and penalties, Income Tax status, **Prepare VAT return…** and **Pay now** ([HMRC.md](HMRC.md) §5 to §7).
- **Quick actions** on the file start an email, log a call or add a task for that client.

## 5. Deadlines, tasks and the calendar

Deadlines are worked out for each client from the statutory rules — accounts and confirmation statements at Companies House, corporation tax, VAT returns, PAYE, Self Assessment and the rest — from the dates on the client's registers, and kept up to date as those change. Compliance → Deadlines lists every open one; Home, Calendar, Forecast and Reports count from the same list, so their numbers agree.

- Filter by due date (overdue, this week, this month, a quarter), kind, and who looks after the client; filed deadlines are under Done.
- Mark a deadline filed from its row or from the client file. HMRC submissions are logged under Compliance → HMRC with the reference HMRC gave; a VAT return filed from the client's HMRC tab is logged there by itself. For clients HMRC feeds, HMRC's own periods and dates keep their VAT and Income Tax deadlines right ([HMRC.md](HMRC.md) §3).
- Tasks have a due date, a priority and an assignee, and can be linked to a deadline or a client. Mark one done from any list; Undo is offered for a moment.
- Notifications (the bell) tell you about deadlines and AML reviews coming due, and about anything that needs a look.

## 6. AML checks

Each client's due-diligence standing is on Compliance → AML and on the client file's AML tab: checked, due for review, overdue, or no check yet, with the risk level. Record a check with the documents seen and the outcome; reviews come due by the risk level and are reminded through the bell. Data issues found anywhere — a reference that fails, a check overdue, an import finding — are listed under Data issues and on each client's Issues tab, where they can be resolved or waived with a note.

## 7. Billing and work in progress

- **Invoices** take their number when issued and never reuse one. A draft can be changed; an issued invoice can be credited. Receipts settle the oldest invoices first.
- **Owed** shows what is outstanding and how much is overdue, in aged buckets; the same figures are on Home.
- **Work in progress** is unbilled time, valued at each person's rate; bill it onto an invoice when ready.
- Invoices print and save as PDF through Billing.

## 8. Communications and documents

Communications keeps emails, calls and meetings with each client. Email opens in your mail app by default; a partner or manager can set up sending through the practice's own provider in Settings → Email. Templates merge the client's details and invoice figures. Documents are stored with the client and included in every backup. A document opens as a read-only copy marked as from the internet, so Office shows it in Protected View with its macros blocked; changes to that copy aren't kept, so save it elsewhere and add it again.

## 9. Reports and the forecast

Reports has the practice report (as a PDF, named for the licensed firm) and the exports. Forecast shows deadlines, work and money over the months ahead, by month and by person. The optional local assistant, when a manager has set it up, writes a briefing on Forecast and on each client's Overview; it runs on this computer and is never given a client's references.

## 10. When something isn't right

- **A notice at the top of the screen** says what needs attention: a backup that failed, the licence ending, the database locked or not saving, the recovery sheet not yet saved.
- **Try again** appears on any screen that couldn't load.
- **A backup from the earlier build of AETERNA CRM** (the one this app replaced) can't be restored here: its files are laid out differently, and the app says so when you choose one. The supported route is the master client workbook: a partner or manager imports it in Settings → Import, or in the setup wizard's Import step.
- **Import corrections** (a partner) holds what an import kept back: open it from the import's done panel, from Settings → Import (**Open Import corrections**), from the report's *Held for later*, or with *Go to…*. Its tabs are Email addresses, History, Logins, Data issues and Left out. A held email address is shown masked; **Show** asks for your password again (once every 5 minutes) and the look is recorded in the audit log. Held email addresses and logins are kept for 90 days from the import, to attach to a client or discard, and then deleted automatically.
- **About and help** (the foot of the sidebar, or Help → Guides and help) has the short guides, what's new, and a support form that writes an email to info@bitopi.co.uk with this copy's version and system, for your mail app. Or ring 07555 221010.
