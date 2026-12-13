# AETERNA CRM — user guide

For everyone in the practice. What the app does differently on a Mac is in §11. Installing the app, upgrading it and uninstalling it are in [INSTALLING.md](INSTALLING.md); backups, people, the vault, the licence and the Companies House key are in [ADMIN-GUIDE.md](ADMIN-GUIDE.md), for partners and managers; the HMRC connection, the client file's HMRC tab and filing a VAT return are in [HMRC.md](HMRC.md).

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

Press Alt to show it on Windows. **File** has Settings and Exit; **Edit** the usual editing commands; **View** has Go to…, zoom and full screen; **Help** has these guides, contacting support and the download page. On a Mac the menu bar is always there and has more: §11.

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

## 11. On a Mac

Everything in this chapter is on a Mac only. On Windows the app is exactly as the rest of this guide describes it.

### The menus

- **AETERNA CRM** (the app menu) has About, **Settings…** (⌘,), Hide, Hide Others, Show All and Quit. It has no Services menu, so the app never hands selected text to other programs from there.
- **File → Print…** (⌘P) prints what is on screen through the Mac's print window. Each finished print is recorded in the audit log ("Printed the … screen with File → Print…"), with who printed it; a print you cancel isn't. It has no page numbers (see *Copying tables and printed pages* below).
- **Edit** has the usual commands, Paste and Match Style, and **Substitutions** (smart quotes, smart dashes and text replacement). It has no Speech. macOS may add items of its own, such as Start Dictation or Emoji & Symbols.
- **View** has Go to… (⌘K), Actual size, Zoom in, Zoom out and Full screen.
- **Go** opens a main screen: Home (⌘1), Clients (⌘2), Deadlines (⌘3), Calendar (⌘4), Tasks (⌘5) and Activity (⌘6). Signed out, it opens nothing but the sign-in. While a dialog is open, it leaves the dialog and what you typed in it as they are; close the dialog first.
- **Window** and **Help** are as on any Mac; Help has these guides, contacting support and the download page.

### The right-click menu

Right-click (or Control-click) in a text box for up to five spelling suggestions, **Learn Spelling** for a word the checker doesn't know, then Cut, Copy, Paste and Select All. On selected text you can't change, it offers Copy only; a right-click with nothing selected outside a text box shows no menu. It has no Look Up, Services, Share or Writing Tools: nothing in it sends client text anywhere.

### The Dock

- **Right-click the app's icon** for Home, Clients, Deadlines and Calendar. Each brings the window back and opens that screen (not while a dialog is open).
- **Click the icon** to bring a minimised window back.
- **A progress bar** shows on the icon while a backup, a restore, the HMRC sync or the Companies House check runs. When a backup ends while you are in another app, the icon bounces once.
- **The unread count** of the bell shows on the icon from the moment you sign in, and clears when you sign out.

### The trackpad

- **Swipe with two fingers** to go back and forward between screens, as ⌘[ and ⌘] do: fingers moving right go back. It needs System Settings → Trackpad → *Swipe between pages* on. It does nothing while you type in a box, inside a table that scrolls sideways, or with a dialog open.
- **Scrolling** bounces at the ends of a list, as elsewhere on a Mac.
- **Pinch** to zoom in on the page, up to three times; pinch back out to return. ⌘0 (View → Actual size) resets the page's zoom, not a pinch; it also sets aside a chosen text size (*Text size, contrast and motion*, below).

### Coming back to the front

- Opening the app again while it is running brings its window to the front.
- After you sign in to HMRC (Settings → HMRC) or to Microsoft for the practice's email (Settings → Email) in your web browser, the app comes back to the front by itself.
- When you switch back to the app from another one, the notice at the top of the screen is checked again, at most once a minute.

### Links to a client or a deadline

A link written as `aeterna-crm://client/<number>` opens that client's file, and `aeterna-crm://deadline/<number>` opens that deadline's details on Deadlines, with the filters as they were. The number is the record's Id, as the Data explorer shows it. Put a link in Notes or Calendar; clicking it opens the app. Signed out, or with a dialog open, a link brings AETERNA CRM to the front but doesn't change the screen. Any other link of that kind is refused and nothing opens. A link carries the number only, never a name, and opens only what you could open yourself.

A Shortcuts automation may also open such a link, or open the app by itself (for example when a display connects). This hasn't yet been checked on a Mac with the app; the Mac checklist (RELEASING §3b, line 46) records it.

### Documents

On a client's Documents tab:

- **Drag a document out** by its handle, onto the Desktop, into a Finder folder or into a Mail message. What you drag is a read-only copy marked as from the internet, the same as **Open** gives. The app's own temporary copy is removed after half an hour. The copy you drop on the Desktop, in a folder or in a message is an ordinary, decrypted file: it stays until you delete it. Each row shows the Mac's own icon for its kind of file.
- **Paste to file.** Copy a file in Finder, or take a screenshot to the clipboard (⇧⌃⌘4), then press ⌘V on the tab, outside any text box. The app asks for the document's name and files it with the client, encrypted like every stored document.
- **Open to edit** gives a copy you can change, in its own app (a PDF to sign in Preview, for example). Save it there. The tab then shows *Edited copy of …* with **File as a new version**, which adds it beside the original, and **Discard**. The original never changes. An edited copy left unfiled is kept for a day, then removed.
- **The scan inbox.** **File from scan inbox** opens a window where you choose the folder your scanner or Image Capture saves into; it lists the PDFs and pictures there. Once the folder is set, the button shows how many scans are waiting, and hovering over it shows how old the oldest is. **File** files a scan with this client under the name you give, then moves the original to the Bin. The original stays there, unencrypted and readable, until the Bin is emptied: once the scan is filed, empty the Bin or delete the scan from it. The folder is your own on this Mac: choose one that no sync program keeps. If a sync program such as iCloud Drive or Dropbox keeps the folder, the app says so: each scan is then uploaded before it is filed.
- **Scanning with an iPhone.** In Finder, Control-click the scan inbox folder and choose *Import from iPhone or iPad → Scan Documents*. The scan arrives as a PDF there, ready to file. Until it is filed and the Bin emptied, it is an ordinary unencrypted file, so file it promptly.

There is no Preview and no Share button on the tab.

### Opening a backup from Finder

A backup file (`.aeterna`) shows its own icon in Finder. Double-clicking one opens Settings → Backups (once someone is signed in and no dialog is open), where a partner sees **Restore the backup you opened (…)**. It opens the usual restore, with the same checks: your password, the file checked, and the swap at the next start. The app holds the file for ten minutes, and Settings → Backups offers it on every visit until then, or until you choose it in the restore window; after that, choose it again.

### Text size, contrast and motion

- **Settings → Appearance → Text size**: Smaller, Default, Larger or Largest. It applies at once and is remembered on this Mac. View → Zoom in and Zoom out still work, but don't change this setting. View → Actual size (⌘0) returns the window to the Default size until the app next starts, while the setting still shows your choice; to have it back sooner, choose another size in Settings → Appearance and then yours again.
- **System Settings → Accessibility → Display**: *Increase contrast* makes the glass panels solid and the lines firmer; *Differentiate without colour* adds a shape to each status (✓, !, ✕ or i on a status chip, and an underline under warning and danger words); *Reduce motion* stops the dialogs' spring and the cross-fade between screens. Contrast and motion follow a change at once; the status shapes follow when macOS tells the app of the change, and at the next sign-in otherwise.
- **Offline.** While the Mac is offline, the title bar shows **Offline**. HMRC and Companies House checks in the background wait until it is back online; a check you start yourself still runs, and says plainly if it fails.

### Presenting mode

Use it when the screen is shared or shown on a projector. Turn it on with the **Presenting mode** button in the title bar, or ⇧⌘P. When you plug in a display or projector, the app offers it: *Hide other clients while presenting*, with **Turn on**.

While it is on, the rows of every table, the results of Go to… and the bell's count and list are blurred, so other clients' names don't show. The client file you have open stays readable, though a dialog opened from it is blurred too. It hides names on screen; it doesn't protect them. It is off at every start, and a page you print or save prints as it is.

### Copying tables and printed pages

- **Copy this page** in the Data explorer and **Copy as table** on Onboarding gaps paste as a table into Mail, Pages or Numbers. Pasted into plain text, they are the same tab-separated text as before.
- **Page numbers.** An invoice, the practice report, the recovery sheet and the vault sheet made as PDFs on a Mac show *Page n of m* at the foot of each page.

### Passwords, secrets and unsaved changes

- **Secure typing.** While the cursor is in a password box or the recovery key's boxes, macOS's Secure Keyboard Entry is on, so other programs can't watch the keys. It goes off when you leave the box.
- **The licence key** (Settings → Licence): there is no Paste key button. Click the box and press ⌘V.
- **The second factor's set-up link**: after **Copy setup link**, the clipboard is cleared 30 seconds later.
- **Unsaved changes.** While Settings → Firm details or a VAT return has changes not yet saved, the window's red close button shows a dot. Saving, undoing or leaving takes it away.

### Notices, sounds and the battery

- **Desktop notices** are quiet, except urgent ones, which play the Mac's sound: for example an overdue deadline, task, AML review or renewal on Practice details, a Companies House strike-off, insolvency or status change, an HMRC sync that stopped or held its changes, a connection to HMRC to be made again, a failed automatic backup, and the notice that the licence has ended. Clicking one brings the app to the front. The backup's own notices don't follow this yet: when an automatic backup fails, or is saved in the app's own folder instead, the notice that comes at once uses macOS's usual sound, and clicking it doesn't bring the app forward. If macOS doesn't show the app's notices at all, the notice at the top of the screen says so once: *macOS isn't showing AETERNA CRM's notices on the desktop. The bell still lists them.*
- **The alert sound** plays once when the app refuses an action, because your role doesn't allow it or the licence has made the app read-only.
- **A low battery.** Below 20 % and not charging, a note asks you to connect the charger before a long backup, restore or workbook import. Nothing is stopped.
- **Long jobs.** During a backup or a workbook import, the Mac doesn't go to sleep by itself. The app does nothing about closing the lid, so keep it open until the job ends.
