# Problem reports

When something goes wrong, AETERNA CRM makes a detailed problem report for Bitopi Services Limited's support team, and offers to email it to **debug-support@bitopi.co.uk**. The reports are how faults are found and fixed in later updates.

Questions, the licence and renewals go to **support@bitopi.co.uk** or **+44 7555 221010**.

## When a report is offered

| What happened | What the person sees |
|---|---|
| The app can't start: a start-up step fails (the database, the licence…), part of the app won't load, or the window won't load | *AETERNA CRM couldn't start*, with the step that failed and the likely cause. **Email the report to support…**, **Show the report** or **Close**. Nothing in the practice's data is changed. |
| Still starting after two minutes | **Keep waiting**, **Email a report to support…** or **Quit**. |
| The window's process ends (a crash, or memory) | *AETERNA CRM's window stopped working*. **Reopen the window**, **Email the report to support…** or **Quit**. Everything saved before is kept. |
| A screen or panel stops working | The rest of the app carries on; the screen shows **Try again** and **Report this problem**. |
| An error in the background, after the app opened | A notice at the foot of the window: **Report it** or **Dismiss**. |
| Any time | **Help → Report a problem…**, **About and help → Report a problem**, **Settings → Problem reports**, and **Report a problem** on the sign-in and locked-database screens. |

## What a report holds

- **What happened**: the kind of problem, what went wrong, where, the start-up step (for a failed start), and what the person says they were doing.
- **Analysis**: the likely causes, most likely first, each with what to try. Known faults are recognised from the error: the database in use or locked, a damaged database or a key that doesn't match, a full disk, files the app wasn't allowed to change (antivirus, Controlled folder access, permissions), part of the app missing or built for a different computer, low memory, the app's files changed since installation, and a lost internet connection. The facts add more: an x64 copy running translated on an ARM computer, a data folder that can't be written to, little free disk space, little free memory.
- **This copy**: the version and whether it is installed; the operating system and its version; the app's build (x64 or ARM64) and whether it runs translated; processor, cores and memory; Electron, Chromium and Node; language and time zone; how long it has been running and how much memory it uses; the screens, graphics and window.
- **Data folder**: whether it can be written to, the free space on its disk, and the database's size and when it last changed.
- **Licence**: whose licence it is (or the trial), its state, and the machine code.
- **Error**: the message and its stack.
- **Recent errors**: the last five saved on this computer.
- **Start-up log**: its last 60 lines.

## Privacy

A report holds no client records. In the error, log and note text it quotes:

- email addresses become `[email]`;
- runs of eight or more digits (UTRs, company, phone and account numbers) become `[number]`, and so do company numbers with letters (SC123456);
- NI numbers, sort codes and postcodes are hidden;
- API keys and long tokens become `[key]`;
- the computer's user folder becomes `~`.

The person reads the whole report before it goes. Nothing is sent without them.

## How it is sent

- **By the practice's own email**, when Settings → Email is set to SMTP, Microsoft 365 or Resend and is ready, and someone is signed in. **Send to support** sends it straight away, and the audit log records that it was sent (not what it said). **Use the mail app** is there too.
- **By the mail app** otherwise, and always from the start-up and window dialogs. The mail app opens with an email to debug-support@bitopi.co.uk. A whole report is too long to pass to a mail app, so it goes on the clipboard: paste it into the email, then send.
- Every report is saved as a text file in the data folder's `problem-reports` folder (on Windows `%APPDATA%\AETERNA CRM\problem-reports`, on a Mac `~/Library/Application Support/AETERNA CRM/problem-reports`), or the computer's temporary folder if the data folder can't be written. The newest 30 are kept. **Show the file** opens the folder, to attach the file instead.

Each report has its own number, like `PR-20261025-165201-7F3A`, in the subject and at the top. Quote it in any reply.

## For support

The analysis rules live in `src/main/system/problem-report.ts` (`RULES`), with the privacy rules beside them. Add a rule when a fault turns up that the analysis didn't name, with a test in `tests/system/problem-report.test.ts`.
