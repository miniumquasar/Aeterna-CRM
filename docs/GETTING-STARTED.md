# Getting started — setting up, importing clients, finding your way

Installing the app on Windows, upgrading it and uninstalling it are in [INSTALLING.md](INSTALLING.md).

A new installation opens on the setup wizard. Six steps set the practice up on this computer; after that, the sidebar and Go to… (Ctrl K, or ⌘K on a Mac) reach every screen.

## 1. The setup wizard

It appears once, on a new installation. A practice that was already in use before this version never sees it.

| Step | What it does | Can it wait? |
|---|---|---|
| **Your firm** | The firm's name and contact details, for reports, exports and the recovery sheet. Only the name is needed. | No |
| **First partner** | Your own account: a username and a password of at least 10 characters. You are signed in straight away. | No |
| **Recovery sheet** | Saves or prints the encryption key, so a backup can be restored on another computer. Your password is asked for again. | Yes — a yellow reminder stays at the top of the app until it is done |
| **Vault passphrase** | Sets up the vault for clients' stored logins and codes, with its one chance to print the passphrase sheet. | Yes — set it up later in Settings → Practice details |
| **Licence** | Shows the 60-day free trial, or takes a licence key. | Yes — Settings → Licence |
| **Your clients** | Imports the master client workbook (section 2). | Yes — Settings → Import |

**Stopping part-way is fine.**
- Before the partner account exists, the wizard starts again at the step it reached. The firm's details are kept.
- After it, sign in as that partner: the wizard carries on from the first step not done.
- *Finish setting up later* opens the app for now; the wizard comes back at the partner's next sign-in until it is finished.

**Moving to a new computer?** The wizard's first screen has *Restore from a backup*. That brings the practice back from a backup and its recovery sheet, instead of setting up afresh.

### The vault passphrase sheet

The app never stores the vault passphrase — not on disk, not in any backup. Right after the vault is set up, while the passphrase is still on screen, *Print the passphrase sheet…* prints it once:
- straight to a printer, never to a file;
- checked against the vault first, so a mistyped passphrase is never put on paper;
- in groups of four, with spaces and look-alike characters pointed out.

Once you press *Continue* (or *Done* in Practice details), the app has forgotten it. Seal the sheet in an envelope in the safe, apart from the recovery sheet.

## 2. Importing the master workbook

Settings → Import, for partners and managers (the wizard's last step is the same screen).

1. **Choose the file.** The app recognises the master client workbook by its sheets. It only reads the file; the workbook isn't changed or moved.
2. **Check the report.** Nothing has changed yet. The report shows:
   - how many records would be new, changed, already the same, linked, or kept as they are;
   - how clients were matched to ones already here (by an earlier import, company number, UTR or exact name);
   - data issues found in the workbook, with examples;
   - every value here that differs from the workbook — the value here is kept;
   - due dates worked out from the statutory rules, and where the workbook differs.

   *Save the report…* keeps a copy to read or pass on.
3. **Import.** A partner presses Import. It all goes in, or none of it does.

**Authentication codes, Companies House personal codes and login IDs** are included by default. They are stored encrypted, like the rest of the database. The workbook's passwords are not part of this import: a partner or manager loads them into the vault from Settings → Practice details → *Passwords from the master workbook*.

**Undoing an import.** Earlier imports are listed under the report; the most recent one can be undone. Undoing removes every record it added and puts back every value it changed. It is refused when work has been added or changed since — a task, a document, an edited record, or an onboarding item someone marked — because undoing would lose that work too. The message lists what is in the way. The onboarding checks the app makes by itself never stop an undo.

## 3. Finding your way

### The sidebar

| Group | Entry | Inside it |
|---|---|---|
| Work | **Home** | Today's figures, the next deadlines and recent activity |
| | **Tasks** | Tasks by when they are due: overdue, today, the next 7 days, later |
| | **Calendar** | Every open deadline by month, worked from the keyboard or the mouse |
| Clients | **Clients** | *All clients* (current clients to start with; *No longer clients* and *Everyone* list the rest) · *Client file* (everything held about one client) |
| | **Communications** | *Conversations* (messages, calls and meetings) · *Templates* |
| | **Companies House** | Search the register |
| Compliance | **Compliance** | *Deadlines* (every open deadline, by person) · *HMRC and AML* · *Onboarding gaps* · *References and logins* |
| | **Risk** (Sentinel) | Every client ranked by what needs attention, with the reasons |
| Practice | **Billing** | *Invoices and payments* · *Work in progress* |
| | **Reports** | |
| | **Forecast** (Oracle) | Deadlines, work and money over the months ahead, by month and by person |
| | **Activity** (Pulse) | *Today* (health, Companies House changes, the day's changes) · *Notifications* |
| System | **Settings** | *General* · *People* (partners and managers) · *Practice details* · *Data* · *Import* · *Licence* |
| | **Security** (Fortress) | *Overview* (the database, licence, backups, recovery sheet, vault, audit seals, sign-ins) · *Audit log* (partners and managers) |

About and help is at the foot of the sidebar: short guides, what's new, and a support form that writes an email for your mail app. The title bar has Go to…, the AI assistant and the notifications bell; the number on the bell, and beside *Activity*, is how many notifications need attention.

- [ACTIVITY.md](ACTIVITY.md) covers Activity, notifications, Risk and the Companies House checks.
- [FORECAST.md](FORECAST.md) covers Forecast.
- [SECURITY.md](SECURITY.md) covers Security: the vault passphrase, the audit log and its seals, and sign-in history.
- [ASSISTANT.md](ASSISTANT.md) covers setting up the AI assistant on this computer, and what it is given.
- [ACCESSIBILITY.md](ACCESSIBILITY.md) covers using the app from the keyboard, with a screen reader, and with less movement.

The arrow keys move between tabs once one has focus.

### Go to… (Ctrl K, or ⌘K on a Mac)

Type part of a client's name, client code, trading name, company number or one of their other names (a maiden name, a former company name), or the name of a screen ("templates", "wip", "workbook"), then press Enter. A client opens in its client file.

### Home

The figures come from the practice's own records: clients, overdue deadlines, deadlines in the next 30 days, tasks due today, work in progress, and money owed (with how much is overdue). Each figure opens the screen behind it — the two deadline figures open Compliance → Deadlines on what they counted, and the numbers agree with it. A deadline in the list opens that client's file. Staff see their own clients; partners and managers see the whole practice.

### The client file

Opened from:
- a client's row in the client list (the folder button);
- the client's panel (*Client file*);
- Go to…;
- Home's deadline list;
- Compliance → Deadlines.

The links at the top jump to each part. Its deadlines, contacts and data issues are worked on there, and so are payroll (PAYE schemes and payroll years), workplace pensions (with their re-declaration deadlines), the Self Assessment registration and sources of income, linked clients and other names. The record and every register are shown below them, and *Conversation* opens the client's messages and calls. [RECORDS.md](RECORDS.md) covers changing invoices, work, HMRC submissions, AML checks, deadlines, contacts, the client file's registers, services, partners and trustees, and Communications.

## 4. Signing out

*Sign out* is at the foot of the sidebar, beside *Change password*. The window starts afresh on the sign-in screen, so the next person sees nothing of the last person's screens, searches or lists.

The app also signs out by itself after a time without use — 30 minutes until a partner chooses another in Settings → People — with a warning a minute before. [PEOPLE.md](PEOPLE.md) covers people, invites, roles, signing out, assigning clients and the deadline worklist.
