# Companies House

AETERNA CRM reads the public register with the practice's own Companies House API key: the company behind each client, and anything that changes there. Nothing but the company searches leaves the PC.

## Setting it up

A partner or manager enters the key in **Settings → Companies House**.

1. Sign in at developer.company-information.service.gov.uk (a free account).
2. Create an application for the *live* environment, and under it a **REST API key**.
3. Paste the key into Settings → Companies House, choose **Test this key** (one search is made to see that Companies House accepts it), then **Save the key**.

The key is kept sealed on this PC. The audit log records that it was saved or changed, never the key itself. It is shown to nobody; Settings shows only its last four characters.

The same key goes into each PC in the practice.

## The client file's Companies House tab

For a client with a company number, the tab shows the company as the register has it now:

- the profile: status, type, incorporation, registered office, nature of business, the accounts and confirmation statement due dates (overdue ones in red), the year end Companies House holds, charges and insolvency history, and any red flags;
- the officers, current first, with resignations behind *Show resigned*;
- the people with significant control, with what each controls in plain words;
- the filing history, newest first, each filing in plain words;
- what the check and the stream have noticed about the company in the last year.

**Update the client from Companies House** shows, field by field, what the record holds against what the register says — the name, company number, company status, incorporation date, year end and address — and brings in the fields ticked. Fields that differ are ticked to begin with, except the name (the practice's own spelling usually stands). Each change is recorded in the audit log as yours, with what it was before, and the client's deadlines are worked out again. A company dissolved at Companies House makes the client a no-longer client when its status is brought in.

Without a company number the tab says so, and where to add one. Without the firm's API key it shows what was last seen, and where to add the key.

## The check and the watch screen

Once the key is saved, the app checks every current client company, unless a partner or manager turns the check off in Settings.

- **When (OD-66).** The first look starts two minutes after the app opens and takes every company last checked over an hour ago. After that the app looks every hour while it is open, taking each company last checked over four hours ago. A run interrupted by closing the app carries on next time. **Check every client company now** in Settings, or on the watch screen, starts the same check.
- **What is read.** Each company's profile, about one a second: well inside Companies House's limit, so searches still work while it runs.
- **What it finds:** a strike-off proposal; a change of status; accounts or a confirmation statement becoming overdue at Companies House; new accounts or confirmation statement filings; a new registered office or name; insolvency history; a new charge. At a company's first check, only red flags are reported: everything else is how the company already was.
- **Red flags** — a strike-off proposal, insolvency, a status other than active, accounts or a confirmation statement overdue at Companies House — raise a notification for the managers and for whoever looks after the client, and count towards the client's risk.
- **The client record.** The company status on the client record follows the register, recorded in the audit log by the app with what it was before. A company Companies House shows as dissolved becomes a no-longer client, so its deadlines stop and its records are kept.
- **Deadlines.** The next confirmation statement follows the date Companies House says the last one was made up to, not the anniversary of incorporation, and an accounts deadline's explanation says so when Companies House's next due date is another day (the app's date stands). Both use only what a check read under 30 days ago: with the check off for longer, confirmation statements go back to the anniversary.
- **Companies not found.** A company number Companies House doesn't know is raised as a data issue on the client, counted in Settings and listed on the watch screen's *Not found* tab. Check the number on the client record; the issue resolves itself once the company is found.
- **Read-only.** Nothing is written while the app is read-only. A check that stops for this says so in Settings.

## The watch screen

Managers and partners open **Companies House** under Clients in the sidebar. It shows what the check found: a status line and tiles (*Client companies*, *Red flags*, *Not found*, *Last check*), with a progress bar while a check runs. It is also reached from Activity → Today (*See every change*), from Settings → Companies House (the *Red flags* tile, *See the red flags*, and the *Not found* tile, which opens the *Not found* tab) and from the notice that ends each check.

- **Tabs.** *Red flags* (the first tab) lists each company with a flag; each row has **Open client**, **Update from Companies House** and **Open Risk**. *Changes* lists what the check noticed, with filters (How far back: today, 7, 30, 90 or 365 days; Kind of change; Client; Red flags only; Clear). *Not found* lists the company numbers the register doesn't know: **Open client** goes to the Registers tab, where the number is corrected, and **Search the register** opens Companies House's public search outside the app.
- **Show them.** When some clients' records differ from the register, the screen says how many; **Show them** lists those clients (**Hide them** closes the list), each with **Update from Companies House**, the same field-by-field dialog as on the client file.
- **Check every client company now** (managers and partners). It is greyed out, with the reason, when the practice has no API key or a check is already running.
- **After each check.** Managers get a notice, "Companies House check done" (or "stopped", marked as a danger, with the reason), giving the companies checked, the changes and red flags found, the client statuses brought in line and the companies not found; choosing it opens the watch screen. A check started with the button also shows a message on screen when it starts.

## The stream (optional)

The stream brings every change on the register as it happens — filings, officers, people with significant control, charges, insolvency — and the app keeps only those about your clients.

- **Its own key.** It needs a *streaming key*, which Companies House issues separately from the REST API key; the two aren't interchangeable. If the developer hub doesn't offer one, ask Companies House.
- **Turning it on.** Settings → Companies House → *Follow the stream*. Paste the streaming key and choose the streams to follow. Each stream's state shows beside its name.
- **Closing the app.** Where each stream had got to is saved. Changes published while the app was closed come in when it reopens, as far back as Companies House keeps them.
- **Read-only.** While the app is read-only, nothing from the stream is kept and its saved place stays put. Once the app can save again, the stream picks up from there.
- **Sleep and dropped connections.** A stream that has sent nothing for two minutes, as happens after the PC sleeps, connects again from where it got to.

## When something goes wrong

| Message | What it means |
|---|---|
| Companies House refused the API key | The key is wrong, or isn't a live REST API key. Check it in Settings → Companies House. |
| Companies House refused the streaming key | The stream needs its own key, not the REST API key. |
| Companies House asked the app to slow down | Too many requests in five minutes. Wait, and try again. |
| Not found at Companies House | The company number isn't on the register. Check it on the client record. |
| Companies House couldn't be reached | No internet connection, or Companies House is down. The check tries again at its next look. |
