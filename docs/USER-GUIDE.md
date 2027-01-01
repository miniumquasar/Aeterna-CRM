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

**The client list** shows current clients first, with the search looking through everyone. Open a client to see the client file: everything about them in tabs — Overview, Contacts, Registers (payroll, workplace pensions, Self Assessment, income sources, linked clients and other names), Deadlines, Work, AML, Communications, Documents, References, Companies House, HMRC and Issues. Once the practice has client folders, Documents is called Files (§8a).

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

## 8a. Client files

*Client folders are being finished behind a switch and are not yet offered in the released app; this section describes them as they will work.*

Each client has a folder of ordinary files, kept where a partner chose (Settings → Client folders). The **Files** tab on the client file, in the place of Documents, lists what is in it. You can work with those files in the app, in File Explorer or in Finder: it is the same folder.

**Anyone who can open the folder can read the files in it, with or without AETERNA CRM.** Keep a passport, a driving licence or anything else that must not sit in the open *sealed* (below).

**Adding files.** Choose where new files go in the list at the top of the tab (a folder such as *VAT* or *Accounts*, or *Identity document (sealed)*), then:

- **Add files…** and choose them, up to 500 at a time and 200 MB each; or
- drop them on the tab from File Explorer or Finder: a drop on a file goes into that file's folder, and a frame says where it will go; or
- **Paste**, or Ctrl V (⌘V on a Mac): one file you copied, or a picture, such as a screenshot; or
- save or copy them straight into the client's folder. On this computer's own disk they show within seconds; on a network share, at the next hourly check or when someone presses **Scan now** in Settings → Client folders.

A file is copied, never moved, and never put over another: a second *Letter.pdf* becomes *Letter (2).pdf*. If the same content is already filed, under this client or another, a notice says where.

**Opening and changing files.** Open a file from its row: it opens in its own program, where it is, so what you save there is kept. Only documents open this way (PDFs, Office files, pictures and the like); anything else is shown in its folder instead, so nothing is ever run by mistake. The pencil changes a file's name, note or folder, or moves it to another client's folder when it was put under the wrong one. Tick several files to tag, move or seal them together.

**Finding files.** The tab searches names, tags and notes, and groups by folder, tag, type or month. **Clients → Files** searches every client you can see, by name or note, tag, type, state and the days a file was changed between.

**Tags.** A file can carry any number. The categories, the tax years and the sources (Email, WhatsApp, Scan) are ready-made; **New tag** makes your own, with a colour and a tag it goes under. A tag stays with its file when the file is renamed or moved, in the app or outside it. Changing a tag under **Manage tags** changes it for every client; a manager or a partner can remove one, which never removes a file.

**Sealing.** **Seal** encrypts a file inside the app and takes it out of the client's folder. From then on it opens only through the app, as a read-only copy that is removed after 30 minutes. Identity documents are sealed from the start, and so are the documents that were stored before the practice had client folders. A manager or a partner can **Unseal** a file, which puts a plain copy back in the folder. A sealed file's pencil also changes the category it is stored under, and lets a partner delete it for good.

**Missing files.** The app never deletes a file from a client's folder: delete it in File Explorer or Finder. It is then listed under *Missing from the folder*, with its note and tags, until it is put back or a partner forgets its record. A file renamed or moved outside the app isn't missing: it keeps its record. One both renamed and edited while nobody was looking may be taken for a new file.

## 8b. Enquiries

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

Someone who has asked about the practice's services is an **enquiry**, not a client. Enquiries are a tab of their own on **Clients**. They have no client code and no deadlines, and no count, report or reminder about clients includes them. You see the enquiries you own; managers and partners see everyone's.

**Adding one.** **Add an enquiry** needs only a name. Whatever else you know helps: who to speak to, an email address or a phone number, a company number (**Look up at Companies House** fills in what the register has), where they came from and what they want. If they look like a client or an enquiry you already have, the form says so.

**Working one.** Open it to see its details, its timeline and its files. Log a note, a call or a meeting as it happens. The main button is always the next step: **Mark as contacted**, **Proposal sent**, then **Convert to a client…**. Once the practice has client folders each enquiry has one too, under *Enquiries*, and you add files as you do for a client (§8a).

**Converting.** The enquiry becomes a client at status Onboarding, looked after by its owner, with the next client code unless you type one. The details, the timeline, the folder and what they asked for all go with it. It happens whole or not at all: if one of its files is open in another program, the app says so and nothing changes.

**Losing one.** **Mark as lost…** asks why. The details, the timeline and the folder with every file in it are then **erased for good after 90 days** (a partner can change the period), and the screen says on which day. **Open it again** before then keeps it. Move anything the practice must keep out of the folder first.

## 8c. The review list (managers and partners)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

**Communications → Review list** holds messages from people the app can't place. The practice's mailboxes fill it (§8d), and you can put one there yourself with **Add a message**. Nothing in it is on a client's record until somebody decides.

Open a message to read it and to open its files. A file opens as a read-only copy. A program or a script that came with a message is named, and isn't kept. Then choose one:

- **New enquiry…** makes one from the message, with its details filled in.
- **Attach…** puts it on a client's record, or on an open enquiry. Those it may be from are offered first, with the reason. You can have the app remember the sender for that client.
- **Block the sender…** deletes the message and keeps nothing they send later.
- **Dismiss…** deletes the message and its files at once.

For each file you say where it goes: the *Incoming* folder, the encrypted store (for a passport, say), or nowhere. On a client's record it has the tag *Source / Email* or *Source / WhatsApp*, so you can filter for what came that way. A message nobody deals with is deleted after 90 days, and it says on which day.

## 8d. Emails from the practice's mailbox

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

Once a partner has added a mailbox, the app reads it every hour while it is open and somebody is signed in, and two minutes after somebody signs in again. It makes no difference to you where the mailbox is: at Microsoft 365, or anywhere else.

**On a client's record by itself.** An email from an address on a client's record, or on one of their contacts', is in that client's conversation with no one filing it, and so is one the practice sent them from any mail program. Its files are under it, and in the client's folder: what came in *Incoming*, and the email itself in *Correspondence*, where any mail program can open it. The same goes for an open enquiry. Keep clients' and contacts' addresses up to date: the address decides.

**An address can be made up.** The app goes by the address an email says it is from, as your mail program does, and anyone can write one. When an email asks for a change of bank details, or for papers to go somewhere new, ring the client on a number you already have before you act on it.

**On the review list.** An email from someone nobody knows, or from an address two clients share, waits there and says why (§8c). Nothing is guessed.

**Left in the mailbox.** What the practice's own people send each other, newsletters from people nobody knows, blocked senders, and what was sent to people who aren't clients. The app never moves, marks or deletes anything in the mailbox, so everything is still there too.

**Answering.** **Reply** on a client's email starts one with its subject and the words it answers. **Attach the client's files** picks from their folder: up to 20 files, and 20 MB together unless the practice has set another limit. A sealed file goes as an ordinary copy, which whoever gets it can open, so think before sending one. If emails open in your mail app, the app can't put files in them: it shows them in a window, and you drag them into the email.

An email that came from a mailbox can't be reworded in the app. You can set a follow-up on it; a manager or a partner can remove it from the conversation, and it doesn't come back.

## 8e. Group reminders — one message to many clients

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

For managers and partners, under **Communications → Group reminders**. Use it for reminders about work in hand: records for a VAT quarter, a tax return's papers. It isn't for newsletters or offers, which clients have to have agreed to.

**1. Who and what.** Press **New group reminder**. Choose the clients by service, type, status or who looks after them; only those you act for now are counted, and at most 500. Pick a template or write your own. Fields such as {client_name} stay as they are here and are filled in for each client.

**2. Who gets it.** **See who gets it** shows the list before anything goes. Press a client's name to read exactly what they get. Untick anyone who shouldn't have it. *Can't* lists the others and why: no email address, a field their record can't fill in, or they take no group reminders. Go back, put things right, and look again as often as you like. Then press **Send to 38 clients**, or however many it is.

Each client gets an email of their own; nobody sees who else got one. They go one at a time, every 20 seconds unless the practice has changed that, and only while the app is open and somebody is signed in. You can do other work meanwhile. Each is in the client's conversation like any other email.

A hundred clients take about half an hour. **Signing out stops it,** and so does being signed out because nobody has used the computer for a while (30 minutes, unless the practice has changed that). The rest then wait until somebody signs in and presses **Go on**.

**Watching it.** The list says how far it has come. **Pause** and **Go on** whenever you like; **Stop…** ends it for good, and whoever hasn't had theirs gets none. What has gone can't be called back.

**It pauses by itself** when three emails in a row can't be sent, when email can't be sent at all, or when the app was closed or everybody signed out before the end. It never goes on by itself: look at why, then press **Go on** or **Stop…**.

| It says | What to do |
|---|---|
| *Not sent* | The reason is under it. Put the client's address right on their record, then press **Try the 2 not sent again**, or however many it is: they go to the address the record has now. If it is paused, the rest get theirs after them. |
| *Came back* | It was sent, but a mail server says it didn't arrive. Check the address with the client, and write to them from their conversation. |
| *May have gone* | The app was closed while that one was being sent. It isn't sent again; ask the client, or look in your mail account's Sent folder. |

*Came back* shows on any email you send to one client too, if the practice's mailbox is read (§8d): the app has to see the mail server's answer to know.

**A client who doesn't want them.** Turn off **Takes group reminders** in their conversation. You can still write to them yourself.

## 8f. Taking on a new client — the onboarding checklist

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

A client whose status is **Onboarding** has a checklist, on the **Onboarding** tab of their file. It starts by itself: when you add a client with that status, change one to it, bring one in from a workbook, or turn an enquiry into a client. **Clients → Onboarding** lists everybody who is being onboarded.

**What settles a step.** Some you settle yourself; some the app reads off the client's record, and nobody can say they are done while they aren't.

| Step | Settled by |
|---|---|
| Engagement letter signed | The engagement letter date on the client's record |
| Photo ID and proof of address | You, once you have looked at them |
| AML due diligence recorded | A check on the client's AML tab |
| Professional clearance requested, and the reply received | You |
| Agent authorisation in place | An active authorisation on the References tab |
| Records and prior-year papers | You |
| Record details | Everything their type and services need, as Onboarding gaps lists it |

Your practice's own list may differ.

- **Mark as received** when something has come and nobody has looked at it yet; **Mark as verified** once somebody has.
- **Not needed…** asks why, for whoever looks later. There is no such answer for AML.
- **Put files on it…** puts any of the client's files on the step. *Came from the client*, at the top, offers what they sent by email or WhatsApp since onboarding started, and what they sent as an enquiry before that.
- A step that comes after another says *Waiting* until its turn. *Stalled* means it has been open for half as long again as it usually takes.

**Asking the client again.** Under **Communications → Chasers due** a client comes up when something they owe has been open for two days, and again two days after each reminder (your practice may have changed that). **Email them** or **WhatsApp** opens the reminder with everything they still owe in it. Read it, and send it: nothing is ever sent by itself. If you rang them instead, press **I have asked them**.

**Making them active.** Once every required step is settled, press **Make them active** on their checklist. Before that nobody can make them active, from this screen or any other; the message says what is left. A manager or a partner can still do it with a reason, from the checklist, and only a partner while there is no AML check on file. The reason stays on the checklist and in the audit log.

## 8g. Proposals and letters

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

AETERNA CRM writes three kinds of letter from your practice's own wording: a **proposal**, for an enquiry or a client; an **engagement letter**, for a client to sign; and a **clearance letter**, to a client's previous accountant. Each becomes a PDF in the client's folder, under *Engagement and letters*.

**Where they are.** A client's are on the **Letters** tab of their file, and an enquiry's proposals on the enquiry itself. **Communications → Letters** lists them all: those still to be sent, those waiting for an answer, and proposals that have passed their day.

**Writing one.**

1. Press **Proposal**, **Engagement letter** or **Clearance letter**.
2. Choose the services. They come from your practice's fee table; an engagement letter starts with what is on the client's record. You can change a name, a fee or how often it is charged, for this letter alone.
3. Press **How it reads**. It shows the letter filled in, and says what is still missing, such as an address that isn't on the record.
4. **Save the draft.** It can be changed as often as you like.
5. **Make the PDF.** From then on it no longer changes. If something is wrong, withdraw it and write a new one.

**Sending it.** **Send…** shows the email first, for you to read and change. When your practice sends by its own mail server, the PDF goes with it and the letter is marked as sent. When emails open in your mail app, the PDF is shown in a window for you to drag in; once you have sent it, press **Mark as sent…**. A letter you print and post is marked as sent the same way.

**When the answer comes.**

| Press | What it asks | What the app does with it |
|---|---|---|
| **Accepted…** (a proposal) | The day, and their answer if you have it | Puts the services and fees on the client's record, unless you turn that off. For an enquiry it does so when you make them a client |
| **Signed…** (an engagement letter) | The signed copy among their files, or where the paper is kept | Puts the day on the client's record and settles that step of their onboarding |
| **Answered…** (a clearance letter) | The reply, if you have it | Marks the reply as received on their onboarding, for somebody to look at |
| **Declined…**, **Withdraw…** | A word on why, if you like | Keeps the letter, and nothing else |

Add a signed copy that came by post or on a phone to the client's files first; then choose it.

## 9. Reports and the forecast

Reports has the practice report (as a PDF, named for the licensed firm) and the exports. Forecast shows deadlines, work and money over the months ahead, by month and by person. The optional local assistant, when a manager has set it up, writes a briefing on Forecast and on each client's Overview; it runs on this computer and is never given a client's references.

## 10. When something isn't right

- **A notice at the top of the screen** says what needs attention: a backup that failed, the licence ending, the database locked or not saving, the recovery sheet not yet saved.
- **Try again** appears on any screen that couldn't load.
- **A backup from the earlier build of AETERNA CRM** (the one this app replaced) can't be restored here: its files are laid out differently, and the app says so when you choose one. The supported route is the master client workbook: a partner or manager imports it in Settings → Import, or in the setup wizard's Import step.
- **Import corrections** (a partner) holds what an import kept back: open it from the import's done panel, from Settings → Import (**Open Import corrections**), from the report's *Held for later*, or with *Go to…*. Its tabs are Email addresses, History, Logins, Data issues and Left out. A held email address is shown masked; **Show** asks for your password again (once every 5 minutes) and the look is recorded in the audit log. Held email addresses and logins are kept for 90 days from the import, to attach to a client or discard, and then deleted automatically.
- **About and help** (the foot of the sidebar, or Help → Guides and help) has the short guides, what's new, and a support form that writes an email to info@bitopi.co.uk with this copy's version and system, for your mail app. Or ring 07555 221010.
