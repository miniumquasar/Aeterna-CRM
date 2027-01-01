# 08 — Client files, messages and onboarding

**Product:** AETERNA CRM · **Document date:** 25 Dec 2026 · **Status:** **approved, not built.** The owner approved this plan on 25 Dec 2026 (OD-146, `docs/06_Plan.md`). It is the design reference for Phase 11 of the plan, as `07_Onboarding_Corrections.md` is for Phases 5 to 9. Nothing here exists in the code until its task in `06_Plan.md` is ticked; where this document says *today*, it was read from the code at `ebe4e7c`.

> **What this answers.** On 25 Dec 2026 the owner asked for three things as one programme: the client onboarding he had built as a separate platform, brought into this app; WhatsApp and email correspondence with clients, checked about every hour and filed under each client; and a file system for client documents that works from the app and from Finder or File Explorer. This document records what he decided, what the research found, how the parts fit and the order they are built in. Each block's own design task turns its section here into PRD stories, screens (`02_AppFlow.md`, `03_UI_Spec.md`), technical design (`04_TRD.md`), tables (`05_Schema.md`) and plan rows, the way P9.60 designed block 9G.

---

## 1. The owner's requests

Both are of 25 Dec 2026, in his words.

1. "this is the client onboarding features I have build seperately and I would like to make a practical implimentation on this crm app, do a proper research to find the most suitable intigration of these features in the crm app, make a plan and ask for planning approval and then we will start building"
2. "on the crm app use the following repository https://github.com/wwebjs/whatsapp-web.js and https://github.com/rmyndharis/OpenWA for whatsapp intigration and for email intigration please have a look on https://github.com/topics/mailing-list and https://github.com/mautic/mautic for email correspondents with clients, clients would send and receive messeges and different form of documents and a file management system needs to build from file explorer system where data can be manually saved under a client folder by the user and the user should be able to save data using the crm app. a particular client data, potential client data came from email and whatsapp needs to be checked by the app periodacallly ( like every hour) and they should be saved on a folder (in case of new client auto create a new folder for that client), documents came through email should be saved on a local file system and should be connected and accessible through the app (like tagging system), so that a user can access the clients data through the app and without the app ( like finder mac and file explorer like windows) for this please check this repository to get the research and seek improements and feature rich options that we can use https://github.com/spacedriveapp/spacedrive and https://github.com/files-community/files do a deep research again and alongside with previous research of client onboarding make a combined plan to build."

He also asked that every open question be put to him together, and that no recommended answer be assumed: "ask me all the questions togather after the current research. dont assume recommended answers". Seventeen questions were put to him on question cards the same day: thirteen before the plan was written and four with its approval. §2 records his answers. The plan assumes nothing beyond them.

## 2. The seventeen decisions (25 Dec 2026)

Each is a row of `06_Plan.md`'s decisions table. The answer is the choice he picked on the card, in its words.

| Decision | Question | The owner's answer | What the build does |
|---|---|---|---|
| OD-146 | Whether the combined plan is built | "Approve the whole plan" | Stage 0 starts. Each later stage starts when the one before it is finished and switched on |
| OD-147 | Where client files are kept | "Plain folders plus sealed store (Recommended)" | Everyday files are plain files in each client's folder. Identity documents, and any file a person seals, stay encrypted inside the app. Changes OD-13 |
| OD-148 | How WhatsApp is connected | "Built into the CRM" | whatsapp-web.js runs inside the app. A person scans a QR code once, on the PC that holds the link. The risk of a ban is accepted |
| OD-149 | Which WhatsApp chats are read | "Everything, groups too" | Every chat on the linked number is read, group chats included |
| OD-150 | Which mail services are read | "Other mailbox by IMAP"; then, for Microsoft 365, "Yes, as a later stage (Recommended)" | Mailboxes are read by IMAP with a user name and password. Microsoft 365 mailboxes, which refuse that, are read through Microsoft's own sign-in in stage 8. Reading through Google's sign-in is not built |
| OD-151 | What happens to a message from an unknown sender | "Review list (Recommended)" | Nothing from an unknown sender is filed by itself. One click makes an enquiry and its folder, attaches the message to a client, or blocks the sender |
| OD-152 | What the app sends by itself | "Nothing automatic (Recommended)" | The app drafts chasers and lists them as due. A person sends each one |
| OD-153 | Group messages | "Reminders to a filtered group"; then "Email and WhatsApp" | A person picks a group, such as all VAT clients. Each client gets their own message, logged on their file, sent at a steady pace, by email and by WhatsApp |
| OD-154 | Where a prospect is kept | "Separate Enquiries list (Recommended)" | An enquiry is not a client record and uses no client code until it is converted |
| OD-155 | How strict the onboarding gate is | "Hold, with a recorded override (Recommended)" | A client can't become Active until the required steps are verified or marked not needed. A manager or partner can override with a reason, which is recorded |
| OD-156 | What is built first | "Client folders and tags (Recommended)" | Stage 1 is client folders and tags |
| OD-157 | Which repository, and how a stage reaches the Mac repository | "Both, stage by stage"; then "Carry it by patch" | Each stage is built in `Aeterna-CRM`, then carried to `Aeterna-CRM-MAC` by patch, after the checks of §12.3. Settles OD-144 (3) |
| OD-158 | A client portal and e-signature | "Neither (Recommended)" | No client portal and no e-signature. Clients send documents by email or WhatsApp, and letters are signed outside the app |
| OD-134, changed | The exceljs advisory that holds every merge | "Override unzipper (Recommended)" | The nested unzipper is pinned to 0.12.5 as a task of its own, proven by the import tests and a *Full check*. Replaces the choice of 11 Dec 2026 to wait |

Four answers went against the card's recommendation, and are built as he chose: every WhatsApp chat is read, group chats included (the card recommended known numbers only); each stage is built in both repositories (Windows first, Mac after); group reminders also go by WhatsApp (email only); and stages reach the Mac repository by patch (building each again there). The card for the WhatsApp route recommended none of its choices. `06_Plan.md`'s rows give every choice each card offered.

### 2.1 Standing rules these answers change

- **OD-13 (14 Nov 2026)** had every stored document encrypted at rest. Now only sealed files are; a plain file relies on the disk's own encryption and on who can open the folder (OD-147).
- **OD-134 (11 Dec 2026)** was to wait for a fixed exceljs. The override replaces the wait.
- **OD-144 (3) and (5) (13 Dec 2026).** How a both-platform change travels is settled: by patch. Nothing from this repository's history before Phase 11, and nothing from `recovered-from-claude-chat/`, is ever copied into `Aeterna-CRM-MAC`; Phase 11's commits are, after the checks of §12.3 (OD-157).
- **Email attachments.** The email code refuses attachments today (`src/main/email/transports.ts`). It will attach files chosen from the client's own records.
- **Shipped packages.** The app ships three today: `better-sqlite3-multiple-ciphers`, `exceljs` and `nodemailer`. Email adds `imapflow` and `postal-mime`; the WhatsApp link adds `whatsapp-web.js` and Puppeteer. Each is added by the task that first needs it, never before.

Two rules stay as they are. Nothing goes online unless switched on: mailbox reading and the WhatsApp link are both off until a partner sets them up. A client portal, e-signature and client self-service remain outside the product (`01_PRD.md` §7).

## 3. What the research found

Six references were read on 25 Dec 2026. One is used directly. The others supply ideas only, because they are separate servers, are written in other languages, or carry licences that don't allow copying into a closed product.

| Reference | What it is | Licence | What the app takes |
|---|---|---|---|
| whatsapp-web.js 1.34.8 (`github.com/wwebjs/whatsapp-web.js`, at `38eb45b`) | A Node library that drives WhatsApp Web through a hidden Chrome browser (Puppeteer) | Apache-2.0 | Used directly: the WhatsApp link runs on it |
| OpenWA 0.42.0 (`github.com/rmyndharis/OpenWA`, at `e16fa52`) | A server that wraps whatsapp-web.js and Baileys behind an API, built for Docker | MIT | Not installed: it is a separate server with its own database and dashboard. Its operating advice is taken: a dedicated number, paced sending, no cold bulk messages, a fallback when the link breaks |
| Mautic (`github.com/mautic/mautic`, at `d40ba02`) | A marketing-automation server in PHP | GPL v3 | No code. Ideas: one timeline per contact; a watched mailbox that sorts replies and bounces; tying a reply to the message it answers, then confirming the sender's address |
| GitHub's topic `mailing-list` | 184 repositories of list servers, led by listmonk (AGPL-3.0) and Sympa (GPL-2.0) | Varies | No code. Ideas: steady-pace sending, a do-not-contact mark, bounce handling |
| Spacedrive (`github.com/spacedriveapp/spacedrive`, at `fe86b76`) | A file manager that indexes folders where they are, in Rust and TypeScript | Apache-2.0 | Ideas: never move or rewrite a tracked file; one scan plus a live watcher; follow a file through a rename by its content; deleting a tag never deletes a file; the index stays searchable when the drive is away |
| Files (`github.com/files-community/files`, at `d912751`) | A Windows file manager in C# | MIT | Ideas: tags that follow a file through renames by its file ID; tags that can be exported; file hashes; a details pane |

- **Email uses two small libraries, not a server.** `imapflow` 2.15.2 (MIT) reads mailboxes and `postal-mime` 4.3.0 (MIT-0) parses messages. Sending stays on `nodemailer`. The two showed no known advisory in `npm audit` on 25 Dec 2026, in a scratch folder.
- **whatsapp-web.js needs two pins to pass the shipped-dependency audit.** As installed it brings 21 known advisories, 16 of them high, through Puppeteer 24 and its zip tools. With Puppeteer pinned to 26.3.0, unzipper pinned to 0.12.5 and optional packages left out, the audit shows none. Whether whatsapp-web.js works on Puppeteer 26 is untested; the trial of §8.4 settles it.
- **WhatsApp does not allow this route.** Its messaging guidelines (`whatsapp.com/legal/messaging-guidelines`) list unofficial clients, bulk messaging and auto-messaging as prohibited, and it can suspend an account for a time or for good. The whatsapp-web.js README says it cannot guarantee an account won't be blocked. The official Cloud API delivers incoming messages to a public server with a valid certificate (Meta's webhook documentation), which a desktop app that keeps its data offline doesn't have.
- **Two large mail services refuse a password over IMAP.** Microsoft has switched off password sign-in for IMAP in every Exchange Online tenant; an app must use Microsoft's own sign-in (Microsoft Learn, *Deprecation of Basic authentication in Exchange Online*). Google Workspace stopped accepting a plain user name and password from other apps on 1 May 2025; an app password is the remaining way in (Google Workspace admin help, *Control access to less secure apps*).
- **Licences, as read here and not as legal advice.** GPL and AGPL code can't go into a closed-source product, so nothing is copied from Mautic or the list servers. Apache-2.0 and MIT code can, with its notices kept.

The separate onboarding platform was read on the owner's Mac the same day. It was built on 22 Nov 2026 as a server product (a web app, a database server, a queue and a workflow engine, with paid outside services for email, text messages, e-signature and lead data), and had never been installed or run. Its scope ends where a client is handed to the practice's CRM. What carries over is its process: an enquiry list, a checklist with expected days and an order, a chase every two days, a stalled mark at one and a half times the expected days, and a gate before a client is live.

## 4. How the parts fit

Three things bring material in: the practice's mailboxes, the WhatsApp link, and staff at the PC.

1. Email and WhatsApp are checked every hour while the app is open. The check matches each sender, by address or number, to a client or an enquiry.
2. A known sender's message is filed straight under that client or enquiry: the message on the timeline, the attachments in the folder.
3. An unknown sender's message waits in the review list, where a person files or blocks it.
4. Staff save files directly, through the app or through Finder or File Explorer. Identity documents go to the sealed store.
5. The client's file in the app shows the files with their tags, every email and WhatsApp message, and the onboarding checklist. A person presses Send for every reply and starts every group reminder.

The sidebar stays at 16 entries (OD-67). Clients gains the tabs Enquiries, Onboarding and Files; Communications gains Review list, Chasers due and Group reminders; Settings gains Client folders, Mailboxes and WhatsApp link.

## 5. Client files (stage 1, block 11B)

Each client gets one plain folder in a place the practice chooses, and the app keeps a live index of it with tags.

**Today.** Every stored document is encrypted at rest in the app's own folder (OD-13; `src/main/records/comms/documents.ts`), is added only through the app's file dialog, and opens as a read-only decrypted copy that is removed after 30 minutes. Nothing can be saved or opened from Finder or File Explorer.

### 5.1 The folders

- A partner chooses the client-folders location once, in Settings: a folder on this PC, an external drive or a network share. Each PC records its own path to it, because a share can have a different drive letter on each PC.
- Each client has one folder, named by code and name. The app recognises a folder by the code at the start of its name, so a renamed folder is still found.
  *(26 Dec 2026, on building P11.18.)* Where two folders start with one client's code, or a folder's code could be two clients', the app takes neither and makes none: it doesn't guess. In a place that already holds folders it can't match to any client, such as a practice's own folders named without a code, the app makes a folder for every client all the same and leaves the practice's folders alone (OD-159 (b), the owner on 26 Dec 2026); the question asked when such a folder is chosen says so.
- Each enquiry has a folder under `Enquiries`. Converting the enquiry moves its folder to the new client.
- A new folder starts with sub-folders that match the app's document categories (`DOCUMENT_CATEGORIES`, `src/shared/domain/comms.ts`), without Identity: Accounts, Tax returns, VAT, Payroll, Companies House, Engagement and letters, Correspondence, Bank and finance, General and Other. `Incoming` holds what the hourly check saves.

### 5.2 The index

- The app never moves or rewrites a file by itself. It records each file's place, size, date, the operating system's file ID and a fingerprint of its content (SHA-256).
- A full scan runs when the app opens and every hour. Between scans the app listens for changes in the folders. On a network share, where change notices are unreliable, the hourly scan and a Scan now button cover the gap.
- A file renamed or moved outside the app keeps its record and its tags: it is found again by its file ID, and failing that by its fingerprint.
- A file deleted outside the app is shown as missing, with who added it and when. Its history is not erased.
- Watching uses what Node already provides, so the index adds no package.

### 5.3 Tags

- Tags live in the database. A tag has a name, a colour and an optional parent, such as `Tax year / 2025-26`.
- A file can carry any number of tags. The category, the tax year and the source (Email, WhatsApp, Scan) are offered ready-made.
- Removing a tag never removes a file.
- One Files screen searches every client's files by tag, name, type and date. Each client's file has a Files tab that shows that client's folder.

### 5.4 Working with files

- In the app: add a file (file dialog, drag in, paste), open it in its own program, show it in Finder or File Explorer, rename it, move it between sub-folders, tag it, seal it. A file is opened where it is, so edits are kept.
- Outside the app: anything Finder or File Explorer allows.
- A screen never sends a file path. It names a file by its record, and the main process works out the path and checks that it lies inside the client-folders location (`04_TRD.md` §5.8 stays in force).
- Part of stage 1: a duplicate notice when the same content is already filed, under this client or another; filter as you type, with sorting and grouping by tag, type or date; bulk tagging, moving and sealing.
- Left for later: a preview pane for PDFs and pictures; folder sizes and file counts for each client; export and import of the tag list as a file.

### 5.5 The sealed store

- Identity documents, and any file a person seals, are kept encrypted inside the app's data folder with AES-256-GCM, as every document is today.
- A sealed file is opened through the app as a read-only copy that is removed after 30 minutes, as today.
- Sealing moves a file from its folder into the store. Unsealing moves it out and needs a manager or partner. Both are written to the audit log.
- An identity document that arrives by email or WhatsApp goes to the sealed store when the person filing it picks the Identity category.

### 5.6 Backups, and what plain folders cost

- A backup holds the database and every stored document today. It will also hold the client folders, encrypted inside the backup and kept once per content. A restore puts the folders back.
- A plain file can be read by anyone who can open the folder, with or without the app. The protection is the choice of location, the disk's own encryption (BitLocker or FileVault) and the sealed store for anything that must not sit in the open.

### 5.7 What block 11B's design settled (25 Dec 2026, P11.6)

P11.6 designed the block from this section and the code, and filed it as P11.7 to P11.72 (`06_Plan.md`, *11B*). What it settled that this section had left open, each *proposed* until its task builds it and each the owner's to change:

- **Where it shows.** The client file's Documents tab becomes Files, under the same id. Clients gains a Files tab, chosen by the route as Communications' tabs are, so the sidebar stays at 16 entries.
- **Cloud sync folders are refused as the place.** OneDrive, iCloud Drive, Dropbox, Google Drive and Box copy what they hold off the PC. The app refuses their folders for the data folder already (07 §40.3), and it refuses them here for the same reason. A network share and an external drive are allowed.
- **How a PC knows the place.** The database holds an id for the place, never a path. A small marker file in the place holds the same id. Each PC keeps its own path in its own folder, and is told when it is pointed at the wrong folder.
- **Stored documents stay sealed.** A document already in the encrypted store when the switch goes on stays there, listed in the Files tab as sealed. A manager or partner unseals any that should be plain files, one or many at a time. Nothing is made plain by itself.
- **The app deletes nothing from a folder.** Deleting is done in Finder or File Explorer; the record then shows as missing, and a partner can forget it. The one exception is sealing, which removes the plain file only after its encrypted copy has read back with the same fingerprint.
- **Who may do what.** A partner chooses the place. A manager or partner connects another PC, unseals, and removes a tag from the practice's list. Anyone with the client adds, opens, renames, moves, tags and seals. A partner forgets a missing file's record and puts folders back from a backup.
- **Tag colours.** One of the design system's six tones, so every tag is readable in each palette, in Day and in Night.
- **Scans give way.** A scan reads files for at most a minute an hour (ten minutes for Scan now) and carries on where it stopped, so the first scan of a large folder tree never holds the app up. It never runs against a place that can't be reached, so an unplugged drive marks nothing missing.
- **Drop and paste.** A dropped file's path is read by the bridge, never by the page, and the main process checks it as it checks a chosen file (`04_TRD.md` §5.8). Paste is read by the main process from the clipboard. On Windows, paste takes one copied file at a time, or a picture; dropping takes many.
- **Putting folders back.** A restore puts the database back at the next start, as today. The folders are put back by an action of their own, into the place that PC is connected to, and never over a different file.
- **Trying it before it is on.** A copy run from source can turn the switch on for itself (`AETERNA_CLIENT_FOLDERS=1`), for tests, the smoke test and the flows. An installed copy ignores it.


### 5.8 What building the index settled (26 Dec 2026, P11.20 to P11.23)

What the code that reads the folders and matches files to their records does, where §5.2 had left it open (`04_TRD.md` §9.19 has the detail):

- **What is not indexed.** A name starting with a dot or with `~$`, `Thumbs.db` and `desktop.ini`, a file still being written (`.partial`, `.tmp`, `.crdownload`, `.part`, `.download`), a symbolic link, a junction and a Windows shortcut. Nothing is followed out of a client's folder. A Mac alias is indexed as the small file it is, and is never opened from the app.
- **How deep and how many.** Twelve levels of sub-folders, and 250,000 files in one client's folder. What lies deeper or beyond is counted and left out.
- **A renamed or moved file keeps its record** when it is found with the same ID, size and time, or failing that with the same content. The ID is never taken alone: some disks give a deleted file's number to the next new file.
- **A file renamed and also edited between two scans** is recorded as a new file, and its old record is shown as missing with its tags. On a local disk a change is seen within seconds, so the two are rarely one step.
- **A copy is always a new file.** The original keeps its record and its tags.
- **A file put back** where it was, as it was, is its old record again, whatever the disk now calls it.
- **Nothing is called missing that the scan could not look at:** a folder it could not open, a file another program held, a share that stopped answering half way, a drive pulled out. The next scan decides.

### 5.9 What the rest of the stage settled (26 to 30 Dec 2026, P11.29 to P11.66)

What building the tags, the file actions, the sealed store, the screens and the backups settled, where the sections above had left it open (`04_TRD.md` §9.19 has the detail). The owner's eight answers of 27 Dec 2026 (OD-161) are among them.

- **Adding.** Up to 500 files at a time, by the dialog or dropped; paste takes one copied file, or a picture, which is named by the minute in UK time. A file is copied, never moved, and one whose name is taken gets a number. While *Identity document (sealed)* is chosen, everything added is sealed, wherever it is dropped.
- **Renaming and moving.** A file keeps its ending. One at the top of a client's folder can be moved into a sub-folder, and none is moved out to the top. When the same content is already filed under a client the person may not see, the notice says so and gives no name.
- **Sealing.** At most 200 files at a time. The plain copy goes only after the encrypted one has read back the same; where the system won't let it go, the file is sealed and the person is told which plain copy is left.
- **The Files list** filters by one tag at a time (with what is under it), one type and one state, and by the day a file was changed, in London days. Ticks are kept from page to page.
- **A backup is made with or without the folders.** When their place can't be reached, or the backup folder's drive has no room for them (2 GiB is always left), the backup is made without them, and the list, a notice and the banner say so.
- **Putting them back** is a partner's, with the password entered again; from a backup in the list or a chosen file; also while the app is read-only. Files get their dates back. A different file of the same name stays, and the one put back takes a number.
- **Lost folders.** A partner can start the client folders again in an empty folder; P11.6 had refused an empty folder outright, which left a practice whose drive had failed with no way to put anything back.

## 6. Enquiries and the review list (stage 2, block 11C)

**Today.** The client statuses Prospect and Onboarding are labels only (`src/shared/domain/client-status.ts`): every client that isn't a "no longer" client counts as current. There is nowhere to keep a person who is not yet a client.

- An enquiry holds a name, a type, contact details, where it came from (email, WhatsApp, phone, referral), what the person wants, a status (New, Contacted, Proposal sent, Won, Lost) and the member of staff who owns it.
- It is made in one click from the review list, or by hand. It is checked against existing clients and enquiries for a duplicate, and a company is looked up at Companies House. It has its own folder and its own message timeline from the first message.
- Converting it creates the client record once, with the status Onboarding and the next client code, and carries over the details, the messages and the folder.
- A lost enquiry's personal details, folder and messages are erased 90 days after it is marked lost, the period the import already uses for held rows (`HELD_RETENTION_DAYS`). The period is a setting.
- Staff work their own enquiries and clients. Managers and partners see all, edit the checklist template and override the gate.
- The existing Prospect status stays for client records that already carry it.
- **The review list** is one list for email and WhatsApp. Each row shows the sender, the subject or first line, the attachments and the date. A person picks one of four actions: New enquiry (makes the enquiry and its folder and files the message), Attach to a client (and, if wanted, remember the address or number for that client), Block the sender, or Dismiss.
- A held message and its attachments stay encrypted in the app's data folder until a person decides. An item nobody acts on is deleted after 90 days; the period is a setting. A blocked sender's later messages are not stored.

### 6.1 What block 11C's design settled (30 Dec 2026, P11.72)

P11.72 designed the block from this section and the code, and filed it as P11.73 to P11.203 (`06_Plan.md`, *11C*). What it settled that this section had left open, each *proposed* until its task builds it and each the owner's to change:

- **Who sees the review list.** Managers and partners. Personal messages reach it, above all once every WhatsApp chat is read (OD-149), so staff don't see it.
- **An enquiry with no owner** is for managers and partners; one that a member of staff adds is theirs.
- **Nothing personal in the audit log.** Its entries can't be erased, and a lost enquiry must be; so for enquiries, held messages and senders it says what was done and which fields changed, never what they held.
- **An enquiry's folder** has *Incoming* and *General* only. Tags, renaming, moving and sealing come with the client. A passport sent by someone who isn't a client yet can be kept encrypted with the enquiry; it becomes a sealed document when they are.
- **Converting is all or nothing.** If a file in the folder is open in Word, the conversion is refused and says what to close.
- **The app erases an enquiry's folder.** That is the second exception to *the app deletes nothing from a folder* (§5.7), and only an enquiry's folder can be erased. If the client folders can't be reached on the day, nothing of the enquiry is erased until they can.
- **A backup made before still holds an erased enquiry** until that backup is tidied away. The guide says so.
- **Dismissing deletes at once.** What is left is the channel, the message's outside id and the day, so that a mailbox read again doesn't bring it back.
- **Until a mailbox is read** (stage 3), the review list is filled by hand, with **Add a message**.
- **One switch**, `enquiries`, for both lists.

### 6.2 What building the stage settled (31 Dec 2026, P11.73 to P11.201)

What building enquiries and the review list settled, where the sections above had left it open (`04_TRD.md` §9.20 and §9.21 have the detail).

- **What they asked for** becomes the client's notes when an enquiry is converted; its own steps ("Moved to Contacted") stay with it.
- **Files of a message** are named with the day it was sent and who sent it, then their own name, so that ten "scan.pdf" from ten people can be told apart in *Incoming*.
- **When a folder won't take a file:** attaching to a client stops there and the message still waits; attaching to an enquiry goes on, and the file is kept encrypted with the enquiry instead.
- **Remembering a sender** is ticked by itself only where the address or the number wouldn't find the client again.
- **Blocked senders** are unblocked in Settings, which says how many of their messages were not kept.
- **Nothing is erased or deleted while the app is read-only:** nobody could open a lost enquiry again, or act on a message, before its day.
- **An enquiry opened again while it is being erased.** The folder goes before the records, so one that is being erased can't be opened again until that has ended, and one opened before its folder went keeps it.
- **A folder of an enquiry's renamed or moved outside the app** is no longer known as its folder, so erasing leaves it where it is. The guide says so.
- **A shorter period** is saved only after the app has said how many enquiries and messages it takes at once.
- **Lists somebody comes back to** are read again if anything changed meanwhile, on every screen of the app.
- **The first-load file** had no room left for the new screens: the backup lists' code, which the first screen doesn't need, left it (P11.153, P11.154).

## 7. Email in and out (stages 3, 4 and 8; blocks 11D, 11E and 11I)

**Today.** The app only sends (`src/main/email/`): through the mail app (the default), SMTP, Microsoft 365 or Resend, with no attachments. It reads no mailbox.

### 7.1 Setting up

- A partner adds one or more mailboxes: server, port, user name and password. The password is sealed with the same field encryption as today's SMTP password. A Test button checks both reading and sending.
- Each mailbox's server joins the register of network destinations (`src/main/app/egress.ts`, `04_TRD.md` §10.1) before any code calls it, the way the practice's SMTP server is registered today.
- Mailbox reading is off until a partner sets it up.

### 7.2 The hourly check

- It runs as one of the app's background jobs (`registerJob`): shortly after the app opens, then every hour, and on a Check now button.
- It runs only while the app is open, because the app quits when its main window closes. Mail waits on the server, so the next start catches up from where the last check stopped.
- It reads the Inbox and Sent folders and changes nothing on the server: no message is deleted, moved or marked as read.
- It remembers how far it has read in each folder and never files one message twice.
- In the ways of sharing the practice's data built so far, one PC at a time has it open, so one PC runs the check.

### 7.3 Matching and filing

- The sender's address, or for sent mail the recipient's, is compared with the addresses on clients, their contacts and enquiries.
- One match: the message is filed. No match: it goes to the review list. More than one match, such as one director's address on three companies: it goes to the review list with the candidates offered. The app never guesses.
- A reply is tied to the message it answers by the standard reply headers. Nothing is tracked: no tracking pixels and no tracked links.
- A filed message appears on the client's Communications timeline, and is saved in the client's `Correspondence` folder as an `.eml` file, which any mail program can open without the app.
- Each attachment is saved in `Incoming`, named with the date and sender, linked to its message, tagged Email and marked as downloaded from the internet, so the operating system warns before it is opened.
- A program or script file, such as `.exe`, `.js`, `.bat` or `.lnk`, is never saved into a client folder by the check. It stays held and flagged. The existing limit of 200 MB a file applies (`MAX_DOCUMENT_BYTES`).

### 7.4 Sending

- A reply or new email is written from the client's file, from a template or from scratch, with files picked from the client's folder. The app attaches by record, never by a typed path, up to a total size set in Settings (20 MB to start).
- Attachments need the SMTP method. With the default method, Open in mail app, the app opens the draft and shows the files in Finder or File Explorer to drag in, because a mail link can't carry attachments.
- Every sent email is logged on the client, as today, and its copy is saved as an `.eml` file.

#### What the design of stage 3 settled (P11.202, 31 Dec 2026)

Where §7.1 to §7.4 left it open; `04_TRD.md` §9.22 has the detail.

- **Partners** set mailboxes up; managers see them and check them. The password is typed again when the server or the user name changes.
- **An open enquiry's emails are filed as a client's are**, on its timeline and in its folder. A lost one's aren't: they wait.
- **What is left on the server and not kept:** what the practice's own people send each other, a blocked sender's, a newsletter from somebody nobody knows, and what was sent to somebody nobody knows. §7.3 had only the first match or the review list.
- **A website's form** that sends as the practice goes by who its answer would go to.
- **Several with one address:** the email is the client's whose email it answers, when it answers one; otherwise it waits.
- **The email itself goes in *Correspondence* and its files in *Incoming***; what the practice sent goes in *Correspondence* with its files, and a file the client's folder has already isn't put there twice.
- **Without client folders** the files go in the encrypted store and there is no `.eml`.
- **Nothing is read while the client folders can't be reached** from the PC that has the data open: it waits on the server.
- **An email over 60 MB** is held by its heading alone. The app's 200 MB for a file stays for files added by hand.
- **Files go by the SMTP server only**, 20 at most; Microsoft 365 and Resend refuse them for now, and it is said in the dialog. Sealed files may be sent, and the dialog says they arrive as ordinary copies.
- **One switch**, `mailboxes`, which needs the review list's.

#### What building stage 3 settled (31 Dec 2026, P11.204 to P11.255)

- **Try it** signs in and looks at the mailbox. Sending has a test of its own, in Settings → Email, as before.
- **A new client's folder** is made for the first thing filed there, coming in or going out. Until then a client added since the last scan had none, and their first email waited for no reason anybody could see.
- **The client whose email is answered** is offered first when a message waits, with that as the reason.
- **Once an email is sent it stays sent.** When its copy can't be put in the folder, the person is told, and what it says is in the conversation.
- **A mailbox paused, changed or removed while it is read** is left after the email that was on its way.
- **What an email brought** has the tag Source / Email, the email itself among it.
- **An address can be made up,** so nothing the app does by itself rests on what an email says, and the guide tells people to ring before they act on a change of bank details.

### 7.5 Group reminders by email (stage 4)

- A person filters the client list by service, client type, status or manager, picks a template and sees a preview: who gets the message, and who is skipped and why (no address, or marked No group messages).
- One press of Send starts the batch. The app then sends one message per client at a steady pace, set in Settings, and logs each on that client's file. The batch can be paused, resumed or cancelled.
- A non-delivery report that comes back is recognised by the hourly check and shown against the client and the batch.

#### What the design of stage 4 settled (P11.256, 31 Dec 2026)

- **The group is the client list's filter** by service, type, status and who looks after them, over the clients the practice acts for, at most 500.
- **More reasons for leaving somebody out** than the two above: ticked off by hand, a blank their record can't fill in, no longer a client.
- **An address or a name that changes** between the preview and Send refuses the sending; one that changes after it is put right by trying that client again.
- **It pauses by itself** after three failures in a row, when email can't be sent from the app, when whoever sends it no longer may, and when the app was closed, or everybody had signed out, before the end. A person goes on with it, and the rest go in their name.
- **What a mail server refused** can be tried once more; what may have gone when the app closed isn't.
- **An email that came back** is shown on any email sent to one client too, not only on a group reminder's.
- **It needs neither the review list's switch nor the mailboxes'**; without the mailboxes no report is read, so nothing says *Came back*.
- **No files go with one.** A file is a client's own (§7.4), and one for everybody would be on no record.

#### What building stage 4 settled (31 Dec 2026, P11.258 to P11.294)

- **Somebody has to be signed in.** The practice's data is closed after the last sign-out, and with it the sending. A hundred clients take about half an hour, which is as long as the app waits before it signs a person out who isn't using it. The screen says so before Send, and the rest wait for **Go on**.
- **What was being sent when the app closed never goes on by itself,** not even when the licence had ended meanwhile and is renewed later: it is paused as soon as the data can be written.
- **The same message to the same group is started once.** While one is under way a second press, or a second person, is refused.
- **What a mail server refused** is shown in its own words. They lost their first letters before, for every email the app sends, and that is put right for all of them.
- **An email that came back** is one notification for a whole group reminder, and one each for the others.

### 7.6 Microsoft 365 mailboxes (stage 8)

Read through Microsoft's own sign-in, which the app already uses for sending (`src/main/email/microsoft.ts`, whose scopes are `offline_access User.Read Mail.Send`), with permission to read mail added. The messages feed the same hourly check, matching, filing and review list.

**What block 11I's design settled (1 Jan 2027, P11.375).**

- **The practice's own app registration**, the one it sends with: its two IDs stay in Settings → Email, and an administrator allows it two more permissions, `Mail.Read` and `Mail.Read.Shared`, both for reading alone. Nothing of Bitopi's stands between the practice and its mail.
- **A sign-in for each mailbox**, apart from the one for sending: reading and sending can be different people's, and either can end without the other.
- **A shared mailbox** is read through somebody it is shared with, whose name is on it. That is how info@ and accounts@ are kept at most practices.
- **No service account and no permission over every mailbox.** An app that signs in as itself could read the whole organisation's mail; this one reads what the person who signed in may open.
- **Microsoft says what is new** (a delta query), and the message is fetched whole, as it was sent, so that it is filed as one read by IMAP is.
- **Its own emails are known by a header**, since Microsoft doesn't tell the app what id it gave one.

**What building stage 8 settled (1 Jan 2027, P11.377 to P11.401).**

- **What Microsoft gives for staying signed in changes with each use,** and the newest is kept; somebody signing in again while a check runs is never undone by it.
- **A mark can be too old.** Microsoft then says so, and the folder is read from its first day again: what is there already is passed over.
- **A mailbox set up before the switch went off again** is left alone, and says why.

## 8. The WhatsApp link (stage 5, block 11F)

**Today.** The app opens a `wa.me` link in WhatsApp itself (`src/main/records/comms/whatsapp.ts`). It reads nothing.

WhatsApp is linked by scanning a QR code once on one PC. From then on the app reads every chat on that number while it is open, and files messages the way it files email. The link runs on whatsapp-web.js, which WhatsApp does not authorise: the number can be restricted or banned, and the link can break when WhatsApp Web changes.

### 8.1 How it runs

- whatsapp-web.js drives WhatsApp Web in a hidden browser. The plan uses the PC's own Edge or Chrome, so the installer doesn't grow by a second browser.
- The browser is started by a separate helper process with its own profile folder. A crash or hang in the link can't take the app down, and the helper never holds the database or its key. It hands messages to the main process, which matches and files them.
- The link belongs to the PC where the QR code was scanned. Its session folder stays on that PC, is left out of backups and is deleted by Unlink.
- WhatsApp's web and media servers join the register of network destinations. The library's option to fetch a page version from a third-party site is switched off.
- OpenWA measured about 300 to 500 MB of memory for a light session on this library, and over 3 GiB for a busy account.

### 8.2 What it reads

- Every chat, group chats included (OD-149). A message from a number on a client's or enquiry's record is filed under them. A group is tied to a client once, from the review list, and files there from then on. Everything else waits in the review list.
- Text goes to the Communications timeline. Photos, PDFs and other documents are saved in the client's `Incoming` folder and tagged WhatsApp.
- Because every chat is read, personal chats on the linked number reach the review list too. A dedicated practice number avoids that; OpenWA's own advice is never to link a main number.
- The check runs when the app opens and then every hour, and messages also arrive live while the app is open. What WhatsApp delivers after the app has been closed for a long time is measured in the trial.

### 8.3 Sending

- A person sends one message at a time, from the client's file or the review list, with files from the client's folder. The app shows WhatsApp's delivery ticks. OpenWA notes that a first message to a number that has never chatted with the sender sometimes never arrives.
- Group reminders also go by WhatsApp (OD-153). A person starts the batch from the same preview as email. The app then sends to one client at a time at a slow pace, with a limit for each day, both set in Settings. By default a group reminder goes only to numbers that have already chatted with the practice, and it skips any client marked No group messages.
- That is bulk messaging on an unofficial link. It raises the risk that WhatsApp restricts or bans the number.
- Today's route stays as the fallback: the app opens a `wa.me` link in WhatsApp itself.

### 8.4 The trial comes first

No plan task for this stage is filed until a trial on a test number, on Windows and on a Mac, has answered five questions:

1. Does whatsapp-web.js 1.34.8 work on Puppeteer 26.3.0, the version that clears the audit?
2. Does it run on the PC's own Edge or Chrome from a helper process inside Electron 42?
3. Does the link survive a restart, and what arrives after the app has been closed for a day?
4. How much memory does a light session use on a real PC?
5. Do group chats and media downloads work?

The result is written up and the stage is planned from it. If the first answer is no, the stage stops for the owner's decision, because the shipped-dependency audit takes no exceptions.

**The trial's program (30 Dec 2026).** A small Windows program, "AETERNA WhatsApp trial", takes the owner through the five questions with a spare number and saves a report of counts, sizes and times: no name, number, message or file name. It is apart from the app: its own data folder, its own packages, and nothing of it in this repository. The hidden browser is the PC's own Edge or Chrome, driven through a pipe from a helper process, so no port is opened on the PC. Tried on Linux against a stand-in page, not WhatsApp, it linked, read messages and files, sent, came back after a restart without a new code, found what came in while it was closed, and unlinked. What that showed already:

- whatsapp-web.js 1.34.8 runs on puppeteer-core 26.3.0 (put in place of its own 24.38.0 by an override) in a helper process of Electron 42.11.18, on Chrome 159, with one repair: the driver's version 26 has no `isConnected()`, and without it the library neither closes its browser nor unlinks. The helper gives the browser that function back.
- Its three optional packages (`archiver`, `fs-extra`, `unzipper`) serve only its remote session store, which isn't used. Left out, the audit of what ships finds nothing; put in, it finds seven (`archiver`'s `minimatch` and the old `unzipper` among them). The block's first task keeps them out.
- WhatsApp hides some senders' numbers behind an id of its own (`@lid`). The library can ask for the number, and the trial counts how often it gets one: matching a sender to a client depends on it.

## 9. Onboarding (stage 6, block 11G)

**Today.** Onboarding gaps lists what a client's record is missing, by rules for each client type and service (`src/main/records/compliance/onboarding.ts`). The app also has AML checks, agent authorisations and an engagement-letter template. Nothing holds a client in Onboarding.

- The checklist is built on those parts. A template adds steps with an expected number of days and an order.
- Each step is Outstanding, Received, Verified or Not needed, the last with a reason.
- A file that arrives from the client by email or WhatsApp can be attached to a step, which marks it Received. A person verifies it. The app never verifies by itself.
- A step still outstanding two days after the last chase appears under Chasers due, with a drafted message. A person sends it, by email or WhatsApp. A setting changes the interval.
- A step open for more than one and a half times its expected days is flagged to the client's manager as stalled.

The starting checklist. The 2, 3 and 4-day figures come from the separate platform; the rest are proposed here.

| Step | Expected days | Waits for | Verified by |
|---|---|---|---|
| Engagement letter signed | 2 | Nothing | The engagement letter date on the client |
| Photo ID and proof of address received | 3 | Nothing | A person, with the stored document |
| AML due diligence recorded | 3 | Photo ID and proof of address | The app's AML check |
| Professional clearance requested | 2 | Engagement letter signed | A person |
| Clearance reply received | 14 | Clearance requested | A person |
| Agent authorisation in place | 21 | Engagement letter signed | An active authorisation |
| Records and prior-year papers received | 4 | Engagement letter signed | A person |
| Record details by client type and service | 4 | Nothing | The app's gap rules |

**The gate (OD-155).** Moving a client from Onboarding to Active is refused while a required step is neither Verified nor Not needed. A manager or partner can override the refusal with a reason; with no AML check on file, only a partner can. The override is written to the audit log and shown on the client's file. The gate is built through the clients domain's change hook (`src/main/records/clients/hooks.ts`), whose listeners run inside the status change and can refuse it, so the clients code itself does not change.

### 9.1 What block 11G's design settled (31 Dec 2026, P11.295)

- **What the app settles can't be settled by hand.** The table's first, third, sixth and eighth steps are read off the record; a person can say that a letter or an authorisation isn't needed, and that is Onboarding gaps' own mark.
- **Days count from a step's turn**, not from the start: the 21 days of an authorisation begin when the letter is signed.
- **Whom a step waits for** decides who is reminded: the client is; a previous accountant and HMRC aren't, and their steps can still stall.
- **One reminder for all a client owes**, and the days between two count for each step from when it was last asked for.
- **What came from the client** and is on no step is shown at the top of their checklist, to be put on one.
- **The practice's list is one setting** that a partner changes, and holds for checklists that start from then on.
- **It ends** when the client becomes Active or is no longer a client; a client put back to Onboarding starts a new one.
- **It needs none of the other switches.** Without client folders, no files go on a step.
- **A new client's folder** is made with the first file added by hand, as with the first email filed (P11.313).

### 9.2 What building stage 6 settled (1 Jan 2027, P11.297 to P11.331)

- **An import isn't held by the gate.** It brings a whole workbook in at once, and a client takes the status the workbook has. One it brings in Onboarding gets a checklist, and the checklist of one it makes Active ends, which the audit log says.
- **What somebody sent as an enquiry,** before they were a client, is offered on their first checklist with what they send after it: the passport often comes before anybody has said yes.
- **A client just switched on:** those already in Onboarding get their checklists within a minute of the first sign-in, or when anybody opens one.
- **A list left for a moment** is read again on coming back when anything has changed meanwhile, on every screen of the app.

## 10. Proposals and letters (stage 7, block 11H)

- A proposal is drawn from a fee table. The engagement letter is produced from the practice's own wording, pasted once into Settings, as a PDF, through the app's existing PDF route. The app ships headings and merge fields only, no legal wording. A professional clearance letter goes to the previous accountant.
- A person sends each by email. The signed copy comes back by email or WhatsApp and is filed like any other document (OD-158).

**Not taken from the separate platform.** Its lead enrichment, text and voice messaging, statistical models and cloud AI all depend on outside internet services, which `01_PRD.md` §7 excludes. Client groups, referral tracking and conversion figures are left for a later stage.

### 10.1 What block 11H's design settled (1 Jan 2027, P11.332)

- **It needs client folders**, and nothing else: a letter is a file under *Engagement and letters*. Enquiries' proposals are there while enquiries are on.
- **One life for all three kinds:** a draft, a PDF that no longer changes, sent, and then its answer: *Accepted*, *Signed* or *Answered*; a proposal can be *Declined*, and any of them *Withdrawn*.
- **Blanks, not samples.** The practice sees `[Your own wording]` under each heading rather than example terms that could be sent by mistake, and a letter with one left can't be made.
- **A fee is what the letter says.** It starts from the fee table, or for an engagement letter from the client's record, and changing it in a letter changes neither.
- **Signed needs the proof:** the signed copy among the client's files, or a word on where it is kept.
- **What an enquiry accepted** goes on the record when it is made a client, and its letters go with it. A client's goes on the record only if the person leaves that ticked.
- **A service charged twice** in one letter, each month and once for setting it up, is on the record as that service and as other work, since a client has each of most services once.
- **An opened email isn't a sent one.** From the mail app only the person knows that it went, so they mark it.
- **A proposal's starting text has no address**: most go to an enquiry, of whom none is kept.

### 10.2 What building stage 7 settled (1 Jan 2027, P11.334 to P11.374)

- **A blank is looked for in the letter, not in what fills it in:** a client called *Alder [Leeds] Ltd* is no blank.
- **A field that is left in the email** a letter goes with is said before it is sent, and the button is then **Send as it is**, as for every other email.
- **The signed copy, or the answer,** is put on the step of the client's onboarding checklist as well, so that nobody files it twice.
- **An email to an enquiry** is on its timeline and not in a conversation, since it has none, and the copy in the Sent folder isn't filed a second time.

## 11. Blocks and stages

Nine stages, client folders and tags first (OD-156). Each stage is useful by itself, so the work can stop after any of them.

| Block | Stage | What it delivers | Rough size, tasks here | Starts |
|---|---|---|---|---|
| 11A | 0. Clear the way | The decisions recorded; the unzipper override with its *Full check*; what else the audits report; the plan tools count Phase 11; the waiting fix branch `fix/key-and-temp-store` merged; this plan's product documents and block 11B's rows | 6 filed (P11.1 to P11.6) | On approval |
| 11B | 1. Client folders and tags | The client-folders location, a folder per client, the index and its scans, tags, the Files tab and Files screen, open and show in Finder or File Explorer, the sealed store, backups that include the folders | 90 to 110; *(25 Dec 2026, P11.6)* 91 filed, P11.7 to P11.72 | After stage 0 |
| 11C | 2. Enquiries and the review list | The Enquiries list with its folders, conversion to a client, and the review list, filled by hand until stage 3 feeds it | 60 to 75; *(30 Dec 2026, P11.72)* 131 filed, P11.73 to P11.203 | After stage 1 |
| 11D | 3. Email in and out | Mailboxes by IMAP, the hourly check, matching and filing, sending with attachments | 110 to 130; *(31 Dec 2026, P11.202)* 54 filed, P11.204 to P11.257 | After stage 2 |
| 11E | 4. Group reminders by email | Filtered groups, the preview, paced sending, bounces | 35 to 45; *(31 Dec 2026, P11.256)* 39 filed, P11.258 to P11.296 | After stage 3 |
| 11F | 5. WhatsApp link | The trial, then linking, reading, filing and sending, and group reminders by WhatsApp | 90 to 115 | After the trial passes |
| 11G | 6. Onboarding | The checklist, Chasers due, stalled steps, the gate with its override | 60 to 80; *(31 Dec 2026, P11.295)* 37 filed, P11.297 to P11.333 | After stage 2 |
| 11H | 7. Proposals and letters | The fee table, the proposal, the engagement letter, the clearance letter | 50 to 60; *(1 Jan 2027, P11.332)* 43 filed, P11.334 to P11.376 | After stage 6 |
| 11I | 8. Microsoft 365 mailboxes | Reading through Microsoft's own sign-in, feeding the same hourly check and review list | 30 to 40; *(1 Jan 2027, P11.375)* 26 filed, P11.377 to P11.402 | After stage 3 |

That is roughly 550 to 650 tasks in this repository. The sizes are estimates, made by comparison with phases already in the plan (the import corrections took 90 tasks and the deadline corrections 139); each block's tasks are counted when its design task files them.

Left for later, on the owner's word: client groups, referral tracking, conversion figures, Finder tags that mirror the app's tags on the Mac, and reading mail through Google's sign-in.

## 12. How each stage is built

### 12.1 In this repository

1. The block's design task files its rows in `06_Plan.md`, with its stories in `01_PRD.md` and its entries in `02` to `05`, on a documents branch.
2. It is built on feature branches cut from the integration branch: one task, at most three code files, its gate, its tick.
3. Each branch merges with `--no-ff` after a *Full check*. New behaviour sits behind a switch that is off, as `networkFolders` is for block 9D (`src/shared/several-pcs.ts`).
4. A last task switches the stage on after a smoke run and an Installer pass.
5. The stage is then carried to `Aeterna-CRM-MAC` by patch.

### 12.2 New domains (proposed)

Three new domains take migration ranges above every one in use, in build order, so their tables can refer to clients, tasks, AML checks, documents and communications without changing those tables: client files 1300 to 1399; client intake (enquiries and onboarding) 1400 to 1499; messages (mailboxes, the WhatsApp link, the review list and group reminders) 1500 to 1599. Block 11B's design task fixes the names and numbers in `DOMAINS.md` and `05_Schema.md`. *(25 Dec 2026, P11.6)* Done for client files: the domain is *files*, with migrations 1300 to 1399 (`DOMAINS.md`, *Phase 11*; `05_Schema.md` §4.1 and §6.7.4 to §6.7.8). The other two are named by the designs of blocks 11C and 11D.

### 12.3 The Mac repository, by patch (OD-157)

`Aeterna-CRM-MAC` is public. No file, commit or branch there names the practice, its workbook or the owner.

1. A stage's commits are exported here with `git format-patch` once its switch-on task is merged. *(30 Dec 2026)* Or before it, the switch still off, when the owner's checks on a Mac need an app that has the stage; its switch-on commits then follow by themselves. Stage 1 went that way.
2. Before a patch is applied there, its author and committer lines, its message and its changed lines are searched for the protected words, derived at run time and never saved (`HANDOVER.md`, *Rules in force*). Any hit stops the patch.
3. `git am` applies the patches on a branch of that repository. A patch that does not apply is repaired there, in a commit of its own.
4. That repository's own rules then apply: its secret scan over every tracked file and its privacy counts before every push, its gates, and its *Full check* at the merge.

Before stage 1 starts there, that repository's close finishes: its branch `fix/mac-close-prep` has one task open (P9.77of), then its *Full check* and merge. The unzipper override is needed there too, because it ships the same three packages. It already has features built on the encrypted store (drag out, paste, open to edit and the scan inbox); stage 1 there points them at the plain folders. P9.69, the owner's Installer pass on his Mac, stays his own task.

### 12.4 What only a real PC can show

The build sessions run on Linux. Each stage ends with a short list of checks for a real Windows PC and a real Mac: how Finder and File Explorer behave, a real mailbox, and the WhatsApp link.

## 13. Risks

| Risk | What can happen | What the plan does |
|---|---|---|
| WhatsApp restricts or bans the number | The link stops and the number may be lost | A dedicated number; group reminders paced, capped each day and sent only to numbers that have already chatted with the practice; email and the `wa.me` route keep working |
| WhatsApp Web changes | The link breaks until the library and the app are updated | The app shows the link's state; nothing else in the app depends on the link |
| whatsapp-web.js fails on the audited Puppeteer | The WhatsApp stage can't pass a *Full check* | The trial comes first, and the stage stops for the owner's decision |
| Plain files in the open | Anyone who can open the folder can read them | The sealed store for identity documents; disk encryption; a careful choice of location; encrypted backups |
| Secrets on the PC | A mailbox password or the WhatsApp session is copied | The password is sealed in the database. The session folder stays on one PC, is left out of backups and is deleted by Unlink; it can't be encrypted while WhatsApp Web is using it |
| Harmful attachments | A file sent in harms the PC | The app never opens an attachment itself; each is marked as downloaded from the internet; program files are held |
| A message filed under the wrong client | Private details appear on the wrong file | The app never guesses a match. Any filing can be moved to another client, and the move is audited |
| Other people's data | Messages from strangers, and personal chats, are held | Held items are encrypted and deleted after 90 days unless filed; a blocked sender's messages aren't stored |
| A public Mac repository | The code for these features is public there | §12.3's checks before every patch and push |

## 14. Sources

Read on 25 Dec 2026. No test, build or gate was run for the plan itself.

- The six references of §3, cloned read-only at the commits named there, and GitHub's search for the topic.
- WhatsApp's messaging guidelines; Meta's page on creating a webhook endpoint for the Cloud API.
- Microsoft Learn, *Deprecation of Basic authentication in Exchange Online*; Google Workspace admin help, *Control access to less secure apps*.
- The npm registry's versions and licences for `imapflow`, `postal-mime`, `puppeteer-core`, `unzipper` and `exceljs`, and three `npm audit` runs in scratch folders.
- This repository at `ebe4e7c`: `CLAUDE.md`, `docs/HANDOVER.md`, `docs/06_Plan.md` (OD-13, OD-67, OD-134, OD-144, OD-145), `docs/01_PRD.md` §7, `docs/04_TRD.md` §5.8, `docs/DOMAINS.md`, and the code for documents, email, the WhatsApp link, the clients change hook, onboarding gaps and the register of network destinations.
- `Aeterna-CRM-MAC` at `c6ba339`: its `docs/HANDOVER.md` and `docs/06_Plan.md`, its branch `fix/mac-close-prep` and its scan inbox code.
- The separate onboarding platform, read on the owner's Mac, and the first plan drawn from it earlier the same day, which this document replaces.
