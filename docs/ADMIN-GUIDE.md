# AETERNA CRM — admin guide

For the partner or manager who looks after the practice's installation: people and roles, backups and the recovery sheet, the vault, the licence, email, the Companies House key, the HMRC connection, security and moving to a new computer. Everyday use is in [USER-GUIDE.md](USER-GUIDE.md); installing and upgrading in [INSTALLING.md](INSTALLING.md); the HMRC connection in full in [HMRC.md](HMRC.md).

## 1. Roles

| Role | Sees | Changes | Also |
|---|---|---|---|
| Partner | Everything | Everything | Invites and removes people, unlocks accounts, imports the master workbook (its preview, report and passwords too), deletes records the practice must keep (invoices, receipts, HMRC submissions, AML records, documents, WIP), restores backups and prints the recovery sheet, sets up the vault (its passphrase, its sheet and whether government sign-ins are stored), and everything a manager does |
| Manager | Every client | Every client and record | Assigns clients, email and Companies House settings, backups, enters licence keys, uses the vault (unlocks it, stores and reveals logins, records or withdraws a client's permission) |
| Staff | The clients assigned to them | Those clients' records | |

## 2. People — Settings → People (partners)

- **Inviting someone:** make an invitation with a role; it gives a single-use code that expires. The person enters it on the sign-in screen's *I have an invitation code* and chooses a password.
- **Changing a role, turning access off, unlocking, resetting a password:** from the person's row.
- **A lost phone:** open the person and choose **Turn off second factor** (your password is asked); they sign in with their password alone and can set it up again. How the second factor works and why HMRC asks for it: [HMRC.md](HMRC.md), *The second factor at sign-in*.
- **Removing an account** is refused while clients or past work are under the person; turn access off instead, so their history stays.
- **Sign-out time:** how long without use before the app signs out (30 minutes to start with).

## 3. Backups and the recovery sheet — Settings → Backups

A backup is a verified copy of the encrypted database and every stored document, and of the client folders once the practice has them (§3b). One is made automatically each day at the chosen time (and at the next start if that was missed), and the newest 14 are kept. No automatic backup is made while nobody can sign in (a new installation, or after a damaged database was set aside and an empty one started), so the backups already in the folder stay ready to restore; and while the newest backup holds no clients, older ones that do are kept as well. *Back up now* makes one at any time.

- **Where:** choose a backup folder on another drive, a NAS, a USB drive or a cloud folder, one for each PC (§3a). A folder in the app's own data folder is lost with the computer. Home and Security say when the last backup was made and whether the folder can be reached.
- **The recovery sheet** holds the encryption key. Without it, a backup can't be opened on another computer, and if the key file beside the database is lost the database can't be opened at all. The key file is protected by your Windows account on this computer, so it doesn't work when the data folder is copied to another computer or opened from another Windows account, or after the Windows account is rebuilt: the app then asks for the recovery sheet. Save it as a PDF or print it from Settings → Backups or Security, seal it, and keep it locked away apart from the computer. The sheet asks for your password again.
- **Restoring:** Settings → Backups → *Restore…* on the same computer; on a new computer, *Restore from a backup* on the setup wizard's first screen, with the backup and the recovery sheet. A restore is staged and swapped in at the next start, so a backup made first always lets you go back. If the key file is missing or damaged, the app opens an unlock page where the key is typed from the sheet.
- **A restore drill:** once the practice is set up, restore the newest backup on a spare PC from the backup folder and the sheet alone. If that works, you are protected.
- **Backups while everyone is signed out:** the automatic backup is still made at its time while the practice's data is closed (§8). The app opens the data just for the backup and closes it again, at most once an hour; if it can't, a desktop notice says so and it tries again an hour later. The sign-in page shows when the last automatic backup was made, and warns once it is over a day late.

## 3a. Where the data may live, and where backups may go

- **Backups may go in a cloud folder.** A backup folder may be on another drive, a NAS, a USB drive or in any folder a sync program keeps (OneDrive, a SharePoint or Teams library synced by OneDrive, Dropbox, Google Drive, iCloud Drive). Backups are encrypted, written whole and never changed afterwards, so a sync program can't catch one half-written. Keep **one backup folder for each PC**: two PCs backing up into one folder mix two histories under one name. In a folder a sync program keeps, the app never tidies away stored documents (another PC's backup may still need them), so that folder grows a little. A backup folder set to "online-only" needs the PC to be online for a restore.
- **The data folder may not.** The app's own data folder (`%APPDATA%\AETERNA CRM` on Windows) must be on this PC and in no folder that **any** sync program keeps, whatever it is called. A sync program can copy a database while it is half-written, and two PCs opening one copied database damage it. At each start the app checks; if the data folder is in a sync folder, or is a link into one, or the data folder setting points into one, it stops before opening anything and explains why. If this PC's standard folder is inside OneDrive with no sign of a second PC, it starts with a warning instead: keep the app to this one PC until the folder is moved.
- **When the app stops at start-up**, the message names the folder and the program, and offers:
  - **Use this PC's own folder**: the data folder setting is set aside (renamed `data-location.json.set-aside-<date>`), or, when the data folder itself is a link, the link alone is removed (never what it points at), and the app restarts with this PC's own folder: the practice already there, or the first-run question for a new one. Nothing in the cloud folder is added, changed or removed.
  - **Quit**: nothing is changed.
  - Where there is no other folder of this PC's own to use, only **Quit** is offered, with what to do by hand (below).
  - The stop is written to a start-up log on this PC's own disk, never in the cloud folder: `%APPDATA%\AETERNA CRM\logs\startup.log` when the stop is for a folder the data folder setting names, and `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log` when the data folder itself is a link or is inside the sync folder. It names the folder, the program, the choice made and what came of it.
- **Bringing a practice onto a second PC** is by a backup and the recovery sheet, never by pointing at another PC's data folder: on the new PC answer *Yes* to "Does your practice already use AETERNA CRM?", choose the backup file and type the key. Work done on that PC afterwards stays on that PC.

**Undoing a link made by hand.** Someone may have made a link (a junction or a symbolic link, for example with `mklink /J`) so that the data folder, `AppData` or the whole profile lives inside OneDrive. The app removes a link only when it is the data folder itself. For a link higher up, on Windows:

1. Close AETERNA CRM on **every** PC, and wait until OneDrive shows "Up to date".
2. Open Command Prompt as the Windows user who uses AETERNA CRM. `dir /AL "%APPDATA%\.."` (and `dir /AL "%USERPROFILE%\.."` for the profile) lists the links; the stop message names the highest folder that is one.
3. Remove the link alone with `rmdir "<the folder the message names>"`. `rmdir` without `/S` removes a junction or a folder link and never what it points at. Do **not** delete the folder in File Explorer, which can follow the link into OneDrive.
4. Make an ordinary folder in its place (`mkdir "<the same folder>"`) and copy into it, from OneDrive, what that folder held for this PC's other programs. For AETERNA CRM itself, bring the practice in from its newest backup instead (*Yes* on the first-run question) rather than copying the database.
5. Start AETERNA CRM again. The copy left in OneDrive is untouched until a partner deletes it; it holds the practice's encrypted data, so delete it once the PC is working from its own folder and a fresh backup has been made.

If the folder was moved into OneDrive by OneDrive's own *Back up folders* (Desktop, Documents, Pictures), that is not a link and does not affect the app's data folder, which is under `AppData`.

## 3b. Client folders — Settings → Client folders (a partner chooses the place; managers and partners connect a PC)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

Each client gets a folder of ordinary files, named by code and name (*ABC001 Example Trading Ltd*), in one place the practice chooses. The app lists the files, tags them and backs them up. Everyday use is in [USER-GUIDE.md](USER-GUIDE.md) §8a.

**Before choosing the place, know what it costs.** These are plain files: **anyone who can open the folder can read them, with or without AETERNA CRM**, and the app's roles don't apply there. Staff see only their own clients in the app, but in File Explorer they see whatever the folder's own permissions allow. So:

- choose a disk that is encrypted: BitLocker on Windows, FileVault on a Mac;
- give the folder, or the share, to the practice's people only;
- keep what must not sit in the open sealed. Identity documents always are; anyone with the client can seal any other file, and a manager or a partner unseals one.

**Choosing the place** (once, a partner): **Choose where client folders are kept…**, and pick an empty folder on this PC, on an external drive or on a network share. A folder kept by a sync program (OneDrive, iCloud Drive, Dropbox, Google Drive, Box) is refused, because it would copy clients' files off the PC. So is the app's own data folder.

If the practice already keeps client folders, you can choose that folder: the app shows a question first. A folder whose name starts with a client's code is taken as that client's; every other client gets a new one; nothing already there is moved, renamed or deleted. So that a client's present folder is used rather than a second one made beside it, put the client's code at the start of its name first.

**The folders.** A new client's folder is made with eleven sub-folders: Accounts, Tax returns, VAT, Payroll, Companies House, Engagement and letters, Correspondence, Bank and finance, General, Other and Incoming (kept for what will arrive by email and WhatsApp). Rename a client's folder if you like, but keep the code at the start: it is how the app knows the folder. Add, rename or remove sub-folders freely. A small file at the top of the place, `.aeterna-client-folders.json`, says whose client folders these are: leave it there.

**Another PC.** The place is chosen once for the practice, and each PC is told where it is on that PC: a manager or a partner opens Settings → Client folders there, chooses **Connect this PC…** and picks the same folder. The drive letter may differ from PC to PC.

**A network share.** It works, with two limits. Shares don't reliably tell a PC when a file changes, so a change made from another PC may show only at the next hourly check, or when someone presses **Scan now**. And while the share is off, the tab still lists the files but can't open or add any; nothing is marked missing because of it.

**The check of the folders.** The app looks through the folders when it opens, every hour, soon after a change on a local disk, and when anyone presses **Scan now**. It notes what was added, changed, moved or is missing. It never moves, renames or changes a file by itself, and never deletes one. A first look at many files is done in parts, so that it doesn't slow the PC; the section says what the last one found.

**Moving the folders.** Close AETERNA CRM on every PC and move the whole folder with File Explorer or Finder (the small file at its top goes with it). Move it, don't copy it: while the old folder is still there, a PC goes on using it. Then start the app on each PC and use **Connect this PC…** to pick the new place. The records, the tags and the notes stay.

**Backups.** Every backup made while the folders can be reached holds them too, encrypted, with each content kept once. The list of backups says what each one holds. When the place can't be reached, or the backup folder's drive has no room for them (2 GB is always left free), the backup is still made without them, and the list, a notice and the banner say so. The first backup with the client folders can take a while and needs about as much room as they do.

**Putting the folders back** (a partner, with the password entered again). Restoring a backup brings back the database; the client folders are put back by a step of their own: in Settings → Backups, **Put the client folders back** on the backup's row, or on a backup chosen from a file. It works on any PC that is connected to the place, and also while the app is read-only. A file that is still there is left alone; a missing one is written back with its date; and where a different file has the name, the one from the backup gets a number (*Letter (2).pdf*). Nothing is ever written over.

**If the folders are lost** (a failed drive, a deleted folder): choose **Connect this PC…** and pick an empty folder. A partner is asked whether to start the client folders again there. Then put them back from the newest backup that holds them, and connect every other PC to the new folder.

## 3c. Enquiries and held messages — Settings → Enquiries and messages (managers see it; partners change it)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

People who are not clients yet are personal data the practice has no lasting reason to keep, so the app erases them by itself. Everyday use is in [USER-GUIDE.md](USER-GUIDE.md) §8b and §8c.

**How long things are kept.** A lost enquiry is erased 90 days after it is marked lost (30 to 365), and a message on the review list is deleted 90 days after it was added (7 to 365). A partner changes either. Before a shorter period is saved, the app says how many it would erase and asks.

**What erasing takes.** The enquiry's details, its timeline, the messages attached to it, the files kept encrypted with it, and its folder with everything in it. It happens on the PC that has the practice's data open, a few minutes after it starts and then once a day. If the client folders can't be reached, or a file in the folder is open, the enquiry is kept until they can be and it isn't. A folder somebody has renamed or moved outside the app isn't known as the enquiry's any more, so it stays where it is: delete it yourself. A partner can erase a lost one sooner with **Erase now…** and the password.

**Backups made before still hold it** until they are tidied away. When client folders are put back from an older backup, an erased enquiry's are left out. If you restore a whole backup, what had been erased since is back, and is erased again when its day has passed.

**The audit log** says that an enquiry was added, changed, converted or erased, and who did it, but never the person's name or details: the log can't be erased from.

**Senders.** The same section lists the senders who are blocked, each with how many of their messages weren't kept, and **Unblock**; and those remembered for a client, with **Forget**.

## 4. The vault — Settings → Vault (partners); a client's References tab and Practice details (partners and managers)

The vault holds clients' government sign-ins and codes (HMRC, Companies House and the rest), sealed with a passphrase the app never stores. A partner sets it up once in Settings → Vault, with its one chance to print the passphrase sheet; seal that sheet apart from the recovery sheet. Only a partner changes the passphrase, prints its sheet, switches storing government sign-ins on or off, and records permission for several clients at once. Partners and managers open the vault with the passphrase, store, reveal and remove logins, and record or withdraw a client's permission, on the client's References tab (the practice's own logins on Practice details); staff don't see stored logins. The vault locks itself after 15 minutes without use, and whenever the person using it signs out or is signed out, so the next person to sign in always finds it locked. Changing the passphrase reseals every entry at once. A lost passphrase means the stored sign-ins are gone — the clients' own services issue new ones; nothing else in the practice is affected.

## 5. The licence — Settings → Licence (partners and managers enter the key)

Everyone sees the licence; a partner or a manager enters the key or chooses the free trial. Every new installation has a 60-day free trial with every feature. A licence is one per firm, on any number of the firm's PCs, for £175 a year; the key names the firm and the days it covers, and is checked on the PC with no internet connection.

- Enter the key on every PC (the same key). The licensed firm's name shows in the title bar, on reports and on exports.
- From 30 days before the end a banner and a daily notification remind you. After the end there are 3 days of grace, then the app is read-only until a key is entered: everything can still be viewed, and only these keep working:
  - signing in and out, accepting an invitation, and Settings → Your sign-in (your password and when you are signed out);
  - Settings → People (invitations included), Firm details, Appearance and Notifications, and working through your notifications;
  - Settings → Backups: backing up, restoring, putting the client folders back and the recovery sheet;
  - the check of the client folders (§3b): at the start, every hour, after a change in a folder, and **Scan now**;
  - Settings → Licence: entering a key or choosing the trial;
  - the exports and prints: the audit log CSV, the risk CSV, the practice report, an invoice's print and PDF, the import report, and Settings → HMRC's API log as CSV;
  - showing an NI number, a Companies House authentication code, an ID document number, an agent authorisation code or a stored login; opening the vault, changing its passphrase, and withdrawing a client's permission.
  - what the import held back: showing one email address or user ID it kept (a partner, with the password entered again), and discarding what it held back, which deletes it.
  - Settings → HMRC: disconnecting from HMRC, which forgets the practice's HMRC sign-in on this PC (a partner, with the password entered again).

  Everything else is refused, the other settings with it: Settings → Email (with the test email and the Microsoft 365 sign-in), Companies House and Assistant; Billing's invoice numbering and defaults; the practice's identifiers on Practice details; and, in Settings → Vault, setting the vault up, the government sign-in switch and the passphrase sheet. Storing a login and recording a client's permission are refused too, as are attaching a held email address or login to a client, treating a deadline as history or as live work and sweeping old open periods, and so is everything else in HMRC: connecting or reconnecting, its settings and environment, and every change sent to HMRC.

  What the import held back is on the **Import corrections** screen (Settings → Import → **Open Import corrections**, the import's done panel, or *Go to…*; partners only). Showing a held value asks for the password again; held email addresses and logins are kept 90 days from the import and then deleted automatically, with one audit entry for the count.
- A renewal starts when the current licence ends, so renewing early never loses time; a renewal after a lapse still gives a full year.
- Setting the clock back doesn't help: the latest time the app has seen is remembered. Deleting the app's data doesn't restart the trial.

Renewals, transfers and questions: info@bitopi.co.uk or 07555 221010.

## 6. Email — Settings → Email (managers)

Email opens in each person's mail app to start with. To send from the practice's own address, set up a provider: SMTP, or Microsoft 365 (the sign-in opens in the browser). Nothing is sent without a person pressing Send, and every email sent is kept with the client's communications.

## 6a. Mailboxes — Settings → Mailboxes (partners add and change them; managers see them and check them)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

The app can read the practice's mailboxes and put clients' emails on their records. Nothing is read until a partner adds one. What it does with an email is in [USER-GUIDE.md](USER-GUIDE.md) §8d.

**What you need** from whoever provides the mailbox: the name of the incoming (IMAP) server, the user name (usually the whole address), and a password. Gmail, iCloud, Yahoo and many others want an *app password* here, made in the account's security settings, and not the account's own. Microsoft 365 no longer accepts a password for this: see *Mailboxes at Microsoft 365* below.

**Adding one.** **Add a mailbox**, fill in the boxes and press **Try it**: the app signs in and says what is there, and saves nothing. Choose how far back to read: from today, or from 7, 30 or 90 days ago. Then **Add it**. Up to ten.

**Mailboxes at Microsoft 365.** *(Being finished behind a switch of its own, and not yet offered in the released app.)* They are read by signing in at Microsoft, in your browser. AETERNA CRM never sees the password, and is allowed to read and nothing else.

1. **Once, by your Microsoft 365 administrator:** register AETERNA CRM in the Microsoft Entra admin centre. Settings → Email lists the steps, under Microsoft 365. If you already send through Microsoft 365, the registration is there. For reading it needs two more permissions, both *Delegated*: **Mail.Read** and **Mail.Read.Shared**. Press **Grant admin consent** after adding them.
2. **Save the two IDs** it gives, the tenant ID and the application (client) ID, in Settings → Email. How your emails go out stays as it is.
3. In Settings → Mailboxes press **Add one at Microsoft 365**. For a shared mailbox, such as info@, enter its address; for your own, leave it empty. Then **Sign in at Microsoft**, and finish in the browser.

A shared mailbox is read through the person who signs in, so it has to be shared with them at Microsoft 365 (*Full Access*, or *Read and manage*). If they leave, or change their password, or your organisation asks for a new sign-in, the list says so: open the mailbox and press **Sign in again**. Reading goes on from where it was.

To take the permission away at once, stop reading the mailbox here, and in the Entra admin centre remove the app's permissions or the app itself.

**What it reads.** The Inbox and the Sent folder, two minutes after somebody signs in and every hour from then, on the PC that has the practice's data open. While nobody is signed in the mail waits on the server, since the app closes the practice's data after the last person signs out, and the next check catches up. It never moves, marks or deletes anything on the server.

**When it can't.** The list says why: a password that was refused, a server that didn't answer. It also stops while this PC can't reach the client folders, because the files would have nowhere to go; nothing is lost.

**The password**, or what Microsoft gave for staying signed in, is kept encrypted, is never shown again and is only sent to that server. Change the server or the user name, and it is asked for again.

**Tell the practice's people** before you add a mailbox they also use for themselves. Emails between a client's address and that mailbox go on the client's record, where everyone who can see the client can read them.

**Pausing and stopping.** **Pause it** stops reading for a while, and it goes on later from where it was. **Stop reading it** forgets the password. What came from it stays on the records.

**Sending files.** In Settings → Email, the SMTP server can send clients' files with an email. A manager sets the most they may come to with one email (1 to 50 MB; many mailboxes refuse more than about 25). Microsoft 365 and Resend can't send files from the app yet.

## 6b. Group reminders — Communications → Group reminders (managers and partners)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

What they are and how to send one is in [USER-GUIDE.md](USER-GUIDE.md) §8e. They need a way of sending from the app itself: the SMTP server, Microsoft 365 or Resend, in Settings → Email. The mail app on a computer can't send one to each client.

**The pace.** Settings → Email → *Group reminders*: from 5 to 300 seconds between two emails, 20 to start with. Many mail services slow down or stop an account that sends in a rush, and most allow only so many emails a day. Look up your provider's limit before you write to more clients than that, and send to a part of them at a time.

**Who is responsible.** Every one is started by a person, and the audit log says who, how many clients it went to and which filter was used. It goes on only while somebody is signed in on the PC that sends it, so a long one needs someone at the computer: Settings → People has how long without use signs a person out. If whoever started it leaves or becomes staff before it ends, it pauses until somebody else goes on with it, and the rest go in their name.

**After putting back a backup,** look at each group reminder that is paused before going on with it: the backup doesn't know who had theirs after it was made.

**Reminders, not marketing.** An email that sells or promotes something falls under the marketing rules (PECR): many clients have to have agreed to it, and each has to be able to refuse. The app has no unsubscribe link, because these are reminders about work you do for the client. Whoever asks not to have them is switched off in their conversation.

## 6c. The onboarding checklist — Settings → Onboarding (partners)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

What the checklist does is in [USER-GUIDE.md](USER-GUIDE.md) §8f. A manager sees the practice's list here, and a partner changes it.

- **Order, wording and days.** Move a step with the arrows; press the pencil to change what it is called (the client reads it in a reminder), what to ask for, how many days it usually takes and what it comes after.
- **Required** holds the client until the step is settled. **On the checklist**, turned off, leaves a step out without losing it.
- **Your own steps.** **Add a step** for anything else you do for a new client. Only your own and the ones settled by hand can be removed; the four the app reads off the record can be switched off.
- **Asking again:** the days before a client comes up under Chasers due, and between two reminders, from 1 to 60.

A change holds for the clients who start from then on. Those under way keep the list they started with.

**When this is first switched on**, every client whose status is already Onboarding gets a checklist, and can't be made active before it is settled. Look through that list first, and correct the status of anyone who is really active.

**Bringing a workbook in** isn't held by the checklist: a client takes the status the workbook has. The checklist of one it makes Active, or no longer a client, ends there, and the audit log says so.

**Who let somebody through early:** Security → Audit log, action *Made active before the onboarding checklist was finished*; the checklist itself keeps the reason and what was left.

## 6d. Proposals and letters — Settings → Proposals and letters (partners)

*Being finished behind a switch and not yet offered in the released app; this section describes it as it will work.*

How letters are written is in [USER-GUIDE.md](USER-GUIDE.md) §8g. A manager sees these settings, and a partner changes them.

- **Fee table.** Every service you offer: what your letters call it, what it includes, the usual fee, and how often you charge it. Leave the fee empty for one that is agreed each time. **Offered**, turned off, keeps a service in the table without offering it.
- **Your wording.** **AETERNA CRM comes with headings and no wording.** What your letters say, and that they say what the law and your professional body ask for, is yours to settle; ask your professional body for its model terms if you have none. Press **Change** beside a kind, and put your own words in place of each `[Your own wording]`. Pasting from Word keeps headings you mark with `#`, numbered points and bullets; bold and colours are lost.
  - **Insert a field…** puts in something the app fills in for each letter, such as the client's name. `{services_and_fees}` and `{signature}` stand for the table and the place to sign: each goes on a line of its own.
  - A letter can't be made while a blank is left, so nobody sends one half written.
- **VAT.** Whether your fees are before VAT; the table in a letter then says so. It starts as on when Firm details hold a VAT number.
- **Days a proposal stays open:** 30, or from 1 to 365.

A change holds for letters written from then on. Letters that were made keep the words they were made with.

**Deleting a client** isn't possible while letters that were made for them are on file, as with their other records.

## 7. The Companies House key — Settings → Companies House (managers)

Companies House look-ups (searching the register, a company's profile, officers, people with significant control, filing history) and the check of every live client company (at start and every four hours while the app is open, with its own watch screen: [COMPANIES-HOUSE.md](COMPANIES-HOUSE.md)) use the firm's own, free API key. The app sends only company numbers and search terms to Companies House, and nothing else leaves the computer.

**Creating the key**

1. Go to <https://developer.company-information.service.gov.uk/> and sign in, or register with the firm's email address (Companies House sends a confirmation email).
2. Choose **Your applications** → **Register an application**. Give it a name (the firm's name, or *AETERNA CRM*), choose **Live** as the environment, and leave the description simple. Register it.
3. On the application's page, under **Keys**, choose **Create new key**. Give it a name, and set its type to **REST**. Leave *Restricted IPs* and *JavaScript domains* empty: the key is used from the practice's PCs, which may have changing addresses.
4. Copy the key: a long string of letters, numbers and dashes.

**Entering it**

Settings → Companies House → paste the key → *Check and save*. The app tries a look-up straight away and says whether the key works. The key is stored encrypted in the database (so a backup carries it) and is never shown again in full.

**Good to know**

- The key is free. Companies House allows 600 requests every five minutes per key; the check paces itself well inside that.
- One key serves every PC in the firm, since the database is shared through restore; or make one key per PC, named for it, so one can be withdrawn without affecting the others.
- To withdraw a key: on the Companies House developer site, open the application → the key → **Delete**; then enter a new one in Settings.
- Companies House's terms: <https://developer.company-information.service.gov.uk/terms-and-conditions>.

## 7a. The HMRC connection — Settings → HMRC (managers see it; partners change it)

A partner connects the practice's agent services account to HMRC once, in the PC's own browser, with their password entered again; the free trial connects to HMRC's sandbox only, and HMRC's live service needs the licence key and the HMRC block that comes with it, pasted into Settings → HMRC. Settings → HMRC also holds whether HMRC may update deadlines (shadow mode, the pilot, every client), held changes, the sync's report and coverage, diagnostics and the API log. Who may do what, the owner's actions with HMRC and what to do when something goes wrong are in [HMRC.md](HMRC.md).

## 8. Security — the practice → Security

The sentence at the top says whether everything is in order; the tiles show the database's health, backups, the recovery sheet, the vault, the licence, the audit log's seals and recent sign-ins. The audit log keeps every change to a record with who made it and the values before and after; it is hash-chained, so a change made outside the app shows up here. Partners and managers can filter and export it.

What protects the data:

- The database is encrypted (SQLCipher, AES-256). The key is in a file beside it, readable by anyone signed in to that Windows account, so a locked office, a locked computer and a Windows password for each person matter.
- **The data closes after the last sign-out.** Three seconds after the last person signs out, the app stops its background work, closes the practice's data and forgets the keys it held in memory, so one whole, encrypted file is left on the disk (no `aeterna.db-wal` or `-shm` beside it). The sign-in page says "The practice's data is closed on this PC. It opens when someone signs in." Signing in opens it again. **Closed is not locked:** the key file is still beside it, so anyone signed in to that Windows account could still open it; what closing gives you is a whole file at rest, nothing half-written for a copy, a scanner or a backup program to catch, and no keys held while nobody is using the app. The day's automatic backup still runs (§3).
- **Keeping the data open (`keep-open`).** If closing causes a problem on a PC, quit the app, put an empty file named `keep-open` (no extension) in the data folder, beside `aeterna.db`, and start the app again: it then keeps the data open after the last sign-out, exactly as earlier versions did. Delete the file and restart to go back. The app reads it only at start-up, and `logs/app.log` says when it is there. If something unforeseen opens the data while everyone is signed out, the app closes it again three seconds later and `logs/app.log` has a line saying it was "opened with nobody signed in": send that line to support.
- NI numbers, authentication codes and ID document numbers are sealed again inside the database with a key derived from the database key.
- The installed app checks its own code at every start and refuses to run if it has been changed; it can't be used to run other code, and no debugger can be attached to it.
- **Cloud folders.** Keep one backup folder for each PC; it may be in a cloud folder (OneDrive, Dropbox, Google Drive, iCloud Drive), which then holds the practice's encrypted backups. Use a business account with a data-processing agreement, not a personal or staff member's account, and set the provider's version-history and recycle-bin retention to match how long you keep backups. The working data (the app's data folder) never goes in a synced folder: a sync program can copy a half-written database and damage it.
- Nothing leaves the computer except what you turn on: Companies House look-ups, the HMRC connection ([HMRC.md](HMRC.md)), email through a provider you set up, and the assistant's one-off download. The spelling checker's dictionary ships with the app, so even that never goes online.

## 8a. If something goes wrong: a security incident

A security incident is anything that may have let someone outside the practice read, change or lose the practice's data, or use its HMRC connection: a PC, a backup drive, a recovery sheet or a vault sheet lost or stolen; someone signing in who shouldn't; the data folder or a backup copied by someone outside the practice; a cloud account that holds backups broken into; a leaver who still has a copy.

Two deadlines of 72 hours start when someone at the practice first knows of it. Don't wait until it is understood.

1. **Note the time** it was first known, who noticed and what is known so far.
2. **Limit the harm.** A partner removes the person who should no longer sign in (Settings → People). For anything involving HMRC, a partner chooses **Disconnect** in Settings → HMRC and, if the agent services account's own sign-in may be known to someone else, changes it with HMRC ([HMRC.md](HMRC.md) §2). For a lost PC, backup or recovery sheet: the data is encrypted and a backup alone can't be opened, but the key file sits beside the data on a PC, where anyone who can sign in to that Windows account can use it, and the sheet opens any backup, so treat a lost PC whose Windows account may be opened, or a lost sheet, as a possible breach. A newly printed sheet carries the same key, so a lost sheet stays usable: keep every backup out of reach of whoever may hold it. Stored sign-ins stay sealed by the vault's passphrase; if its sheet is lost too, have the clients' services issue new sign-ins. Change the password of a cloud account that holds backups.
3. **Tell us within 72 hours,** and sooner if you can: info@bitopi.co.uk or 07555 221010. HMRC's terms ask the software's vendor to raise a ticket with HMRC within 72 hours of a security incident that touches the HMRC connection or data that came from HMRC; we raise it, and need from you when it was first known, what happened, and roughly how many clients are affected. Leave clients' names and details out of the email.
4. **Report to the ICO within 72 hours, where a report is due.** The practice is the controller of its clients' data, so the report is the practice's to make: <https://ico.org.uk/for-organisations/report-a-breach/> or the ICO's helpline. The law asks for a report within 72 hours of becoming aware of a personal data breach unless it is unlikely to put anyone at risk; if you decide not to report, write down why. A report may be made with what is known and completed later. Where the risk to the people concerned is high, they must be told too.
5. **Think of the others who need to know:** your professional body, your insurer, and your AML supervisor where the rules ask.
6. **Keep a record:** what happened, the times, what was done, the ICO's reference and ours. The audit log and the sign-in history (the practice → Security) show who signed in and what was changed, and can be exported for it.

This is a summary of the steps, not legal advice; the ICO's guidance is the authority on whether and how to report.

## 9. Data issues and onboarding gaps

Data issues (a reference that fails its check, an import finding, an AML check overdue) are listed under Data issues and on each client's Issues tab; resolve them by correcting the record, or waive one with a note. Onboarding gaps lists clients still missing the practice's onboarding requirements (a signed 64-8, an AML check, an engagement letter) so nothing starts without them.

## 10. Moving the practice to a new computer

1. Make a backup on the old computer onto a drive you can carry (or into the old PC's backup folder in a cloud folder), and have the recovery sheet to hand. Restore into the new computer's own data folder, never into a synced folder, and give the new computer its own backup folder: one backup folder per PC.
2. Install AETERNA CRM on the new computer and choose *Restore from a backup* on the setup wizard's first screen. Point it at the backup and type the key from the sheet.
3. If the practice has client folders (§3b), use **Connect this PC…** in Settings → Client folders to pick the folder that holds them. If they were on the old computer's own disk, copy the whole folder across first, or start them again in an empty folder and put them back from the backup.
4. Enter the licence key (and paste its HMRC block in Settings → HMRC), the Companies House key (if the backup is older than the key) and the email provider's details if any. HMRC's sign-in is kept on each PC, so a partner connects to HMRC again on the new one ([HMRC.md](HMRC.md) §2).
5. Once the new computer is working, uninstall from the old one and tick *Also remove my data*. That doesn't touch the client folders: remove them from the old computer's disk yourself.

## 10a. The practice's data in a shared network folder, one PC at a time

The practice's data can live in a shared folder on a NAS (a network storage box) so that any of the practice's PCs can work on it, **one PC at a time**. Two people on two PCs at the same time is not possible this way: the database can only be used safely by one PC at once, and the app enforces that. This way is being finished behind a switch and is not yet offered in the released app; this section describes it as it will work.

**Setting up the NAS**

- **A share only the practice's people can reach.** Give the share its own NAS accounts for the practice's people and no guest or "everyone" access.
- **Two-factor sign-in for the NAS's administrator.** Whoever can administer the NAS can replace the file.
- **QuickConnect and other remote access off**, unless the firm's IT has secured them.
- **No NAS sync or cloud backup app watching the live folder** (Synology Drive, Cloud Sync, Hyper Backup pointed at the live folder, and the like). A sync program can copy the database half-written, and the app can't see one running on the NAS. Back up the NAS's **backup folder** instead.
- **The NAS's own snapshots on**, against ransomware.
- **A UPS** for the NAS. A power cut in the middle of a save can damage the file.
- **Wired PCs.** A Wi-Fi drop in the middle of a save can damage the file too.
- **The same path on every PC.** The backup list stores whole paths, so every PC must reach the folder the same way. When you choose a mapped drive (for example `Z:`), the app stores its network path (`\\NAS\Practice`), so map it the same way everywhere or use the network path itself.
- **Backups to another disk.** Set each PC's backup folder (§3) on a disk other than the NAS volume that holds the data, and keep a nightly copy away from the NAS. If the backups are on the same NAS volume as the data, the app warns.

**Bringing a PC onto the folder**

On the first run choose *From the practice's network folder* and pick the folder. The first time each PC opens it, a partner types the key from the recovery sheet into the unlock window, as after a restore. The PC keeps the key in its own PC folder; the key is **never** written to the share, which holds only encrypted data, documents and backups. Each PC starts its own stretch of the audit log, and shows one notice saying so.

**Where things run.** Background jobs (the daily Companies House check, the HMRC check, the stream, the idle lock) and automatic backups run on the PC that has the folder at the time. Each run first checks that this PC still has it.

**Licences and trials.** A licence key bound to one machine code binds one PC. A practice on a shared folder needs an unbound key, or one key per PC. Each PC keeps its own trial.

**What the messages mean**

| The app says | What it means, and what to do |
|---|---|
| "The practice's data is closed on this PC." | The last person signed out here, so this PC has let the folder go. Another PC can now use it; sign in to take it again. |
| "In use on *PC-NAME* (Jane) since 09:12. One PC at a time can use the practice's data." | Another PC has the folder. Try again when Jane has signed out there. Two PCs that try to take over at once get this on one of them. |
| "Checking whether *PC-NAME* is still using the folder…", then **Take over** | The PC that had the folder has gone silent (a crash, a pulled cable). The app watches for up to 75 seconds, then offers to take over, with a confirmation. Take over only if you know nobody is working on that PC. |
| "*PC-NAME* has had the practice's data since 10:42. Nothing more was saved here." | This laptop was asleep and another PC took the folder meanwhile. Anything not saved before it slept is lost here; nothing was written over the other PC's work. |
| "The connection to the practice's folder on *NAS* was lost. Nothing more was saved…" | The share dropped. The app closed the data at once. Close AETERNA CRM and start it again once the folder is back. |
| An older version's own "In use" message | A PC still on an older version found the folder in use. Update AETERNA CRM on every PC to the same version. |
| "This PC has seen newer data than the folder now holds…" | Someone put an older copy of the data in the folder. The app refuses it. Find out who replaced the file; restore the newest backup if you need to. |
| The unlock window, and a notice about the audit log | A PC is using the folder for the first time. Type the key from the recovery sheet once. |
| "Your backups are on the same disk as the practice's data." | Move this PC's backup folder to another disk (Settings → Backups). |

**Who is trusted in each way.** Which PCs and people hold the practice's data, and who could read or replace it, differ by the way the practice keeps its data. Ways 3 and 4 are not offered yet; the table shows them so that a practice can compare.

| | Way 1 (this PC only) | Way 2 (a shared network folder) | Way 3 (a cloud folder) | Way 4 (the practice's host) |
|---|---|---|---|---|
| Holds the data and the key | This PC's Windows or Mac account | Every PC that has used the folder (each with its own key file), and the NAS (the data, encrypted) | Every approved PC (a full copy each), and the cloud provider (encrypted snapshots) | The host's Windows or Mac account only |
| Can read the practice's data with other tools | Whoever can use that account | Whoever can use any of those accounts | Whoever can use any of those accounts | Whoever can use the host's account |
| Can put an older or damaged file in place of the data | That account | Those accounts, the NAS's administrator, anyone who can write to the share | Partly: an approved PC; a folder that goes back is refused | The host's account |
| Roles hold against | People using the app | People using the app | People using the app | Every other PC |
| What protects a lost or stolen PC | Disk encryption and the Windows password | The same, on each PC | The same, plus removing the PC and changing the practice's key | A client holds nothing to protect; the host has disk encryption |

**A lost or stolen PC (way 2).** Every PC that has used the folder holds the key in its own PC folder, so a lost PC is a possible breach of the practice's data.

1. Note when and where it was lost, and whether its disk was encrypted (BitLocker or FileVault) and its Windows account had a password.
2. Change the NAS password of every account that PC used, and remove its access to the share.
3. Change the AETERNA CRM password of everyone who signed in on it (Settings → People).
4. Decide, with the firm's adviser, whether the loss is a personal data breach that must be reported to the Information Commissioner's Office. A reportable breach must be reported **within 72 hours** of the firm becoming aware of it. Record the decision either way.
5. If HMRC data may have been exposed, tell Bitopi at once (privacy notice, section 7).

The practice's own data protection impact assessment for this way can start from `docs/legal/DPIA-WAY-2.md`.

> **[REVIEW]** A solicitor is to confirm the wording of this table and of the steps for a lost PC before release (A12).

**Changing place or way.** Moving the practice's data from a PC's own folder to the NAS, from the NAS back to a PC, or from one share to another always goes through backup and restore, never by copying the database file: make a backup, then restore it into the new place (§10, and *Move the practice…* in Settings → Backups).

## 11. Getting help

About and help (the foot of the sidebar) writes a support email with this copy's version and system for your mail app; or info@bitopi.co.uk and 07555 221010. Leave clients' details out — support doesn't need them. If the app can't start, the message says which step failed; the start-up log is `%APPDATA%\AETERNA CRM\logs\startup.log`. When the app stopped because the data folder is a link into a sync folder, or is inside one, that stop's log is `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log` instead (§3a).
