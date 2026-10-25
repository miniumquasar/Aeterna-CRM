# People, signing out, assigning clients and the deadline worklist

Who can sign in, what each role may do, when the app signs out by itself, how clients are given to people, and how each person sees their deadlines.

## 1. Roles

| Role | Can work on | Also |
|---|---|---|
| **Partner** | Every client | Manages people and the sign-out time; imports the master workbook and undoes an import; deletes the records the practice must keep (invoices, receipts, HMRC submissions, AML checks, documents, work in progress); sets up the vault |
| **Manager** | Every client | Assigns clients; practice settings; checks a workbook's import report; sees Settings → People, read-only |
| **Staff** | The clients assigned to them, and everything held for those clients | Tasks assigned to them |

A member of staff's clients are the ones whose *Assigned to* is their name, so every name in the practice is different.

## 2. Settings → People

Partners make changes here; managers see the same screen without the controls. Staff don't have the tab — their own password is changed from the foot of the sidebar (section 4).

### Inviting someone

1. Under **Invite someone**, give their email (optional — only to recognise the invite later; nothing is sent) and choose their role.
2. **Make an invite code.** The code is shown once: only a fingerprint of it is kept. Copy it, or write it down.
3. Give it to the person yourself, in person or by phone.
4. On the sign-in screen they choose **Use an invite code**, type the code, their name, a username and a password of at least 10 characters.

A code works once, for 7 days. **Invites not yet used** lists the ones waiting. **Cancel invite** stops a code working at once; an expired one is cleared with **Clear**.

### Changing someone's role or access

- **Role**: choose Partner, Manager or Staff in their row. The app asks first.
- **Can sign in**: when someone leaves, turn their access off. They can no longer sign in. Their name, clients and history stay as they are — assign their clients to someone else from the client list (section 5).
- Nobody changes their own role or access; another partner does. The practice always keeps at least one partner who can sign in.

### Passwords

- **Paused**: after 5 wrong passwords an account pauses for 5 minutes; after 10, for 30. The row says *Paused until …*. **Unlock** lets them try again straight away.
- **Reset password** gives the person a temporary password, shown once. Their old password stops working. They sign in with the temporary one and choose their own straight away.

### Removing an account

**Remove** is for an account made by mistake. It only appears for someone with nothing under their name — no clients, tasks, services, deadlines or work in progress, past or present. When someone leaves, turn their access off instead: removing the account would free the name, and the next person given that name would see the old person's clients and history.

Every change here is in the audit log, with what it was before.

## 3. Signing out after a time without use

The app signs out by itself when nobody has used it for a while, so a computer left on doesn't stay open on clients' records.

- **The time**: Settings → People → **Signing out**. 5, 10, 15 or 30 minutes, 1 or 2 hours, or never. 30 minutes until a partner chooses. It applies to everyone on this computer.
- **The warning**: a minute before, *Still there?* appears with a countdown. Any key, mouse movement or **Stay signed in** keeps the session.
- **Afterwards**: the window starts afresh on the sign-in screen, which says *You were signed out after 30 minutes without use*. The audit log records it.
- Only someone using the app counts: a screen refreshing or a backup running does not. Time with the computer asleep counts too — wake it after lunch and the app has already signed out.

*Never* is not recommended: anyone who sits down at a computer left signed in can see and change clients' records.

## 4. Your own password

**Change password** is at the foot of the sidebar, beside **Sign out**: your current password, then the new one twice. A forgotten password is reset by a partner (section 2).

## 5. Assigning clients

### One client

In the client list, select the client, then **Change** beside *Assigned to* in its panel.

### Many at once

Partners and managers have a tick box on each row of the client list, and one in the heading that ticks every client shown.

1. Tick the clients. Searches and filters can be changed in between; ticks stay, and the bar says how many the filters hide.
2. In the bar above the list, choose who to give them to (or *Nobody*).
3. Choose what moves with them: their services, their open deadlines, their open tasks and work in progress. Only what is with the previous person, or with nobody, moves; anything deliberately given to someone else stays with them.
4. **Assign**. It all happens in one go, with an audit entry for each client. The message says what moved: *Assigned 3 clients to Sam. 9 services and 2 open deadlines moved too.*

A client with no client code can't be assigned from here: give it a code first.

### Looked after by

The list's **Looked after by** choice shows anyone's clients, **My clients**, clients with nobody yet, or one person's. The **With** column shows who each client is with. (Staff only ever see their own clients, so they don't have either.)

## 6. Compliance → Deadlines

Every open deadline, grouped by person — yours first, *Nobody yet* last. **Compliance** in the sidebar opens here.

- **Where deadlines come from.** The periods the master workbook brought in (accounts, corporation tax, VAT, self assessment, payroll and the rest, each with its status), and the due dates on the client records themselves (accounts, CT return, confirmation statement, VAT, self assessment — kept up to date by Companies House checks and by hand). A date from a client record shows only when the workbook's periods have nothing open for it, so nothing is counted twice; its status reads *Date from the client record*.
- **Whose.** The person on the deadline itself, otherwise the client's person.
- **The figures**: overdue, due in the next 7 days, due in the next 30 days. Pressing one shows those.
- **Show**: overdue only, or overdue and the next 7, 30 or 90 days or 12 months. **Whose**: everyone's, yours, nobody's, or one person's. **Kind**: one kind of deadline.
- A client's name opens its client file.
- **Save as CSV…** saves the list as shown, for Excel. The file name carries the practice's name and the date.

Staff see the deadlines of their own clients.

Home's **Overdue deadlines** and **Due in 30 days** come from the same list, so the numbers always agree; pressing either opens this screen on what it counted.

## 7. CSV files and Excel

The deadline list and the client list export to CSV. A value that starts with `=`, `+`, `-` or `@` is saved with an apostrophe in front, so a name or note can never run as a formula when the file is opened in Excel. Numbers stay numbers.
