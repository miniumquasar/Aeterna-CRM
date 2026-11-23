# Publishing the privacy notice and terms

The two documents in this folder are published on bitopi.co.uk as the product's own privacy policy and terms (owner action A6, plan task P8.92). HMRC asks for both URLs on the production application (P8.91), so they must be live, and must say what the product does with HMRC data, before that application is completed.

## Which file goes where

| File | Published as | Suggested URL |
|---|---|---|
| `PRIVACY-NOTICE.md` | AETERNA CRM privacy policy | https://bitopi.co.uk/aeterna-crm/privacy |
| `EULA.md` | AETERNA CRM terms (end-user licence agreement) | https://bitopi.co.uk/aeterna-crm/terms |

The URLs are suggestions. If others are chosen, change them in both documents (each gives its own URL, and the terms give the privacy notice's) and in this file. These are product pages: any general website policy Bitopi has stays separate.

## What must be filled in first

Every **[REVIEW]** marker is settled before publishing: a solicitor settles the legal points and the owner supplies the facts. Then the markers are removed, with the "DRAFT" box at the top of each document.

Facts only the owner can give:

- **The vendor's legal entity:** its legal name, company number and registered address (both documents; `01_PRD.md` GAP-01). Once confirmed, it is also recorded in `src/shared/product.ts`.
- **The responsible individual** (A7): the name and role of the person at Bitopi responsible for the software's security and data protection (privacy notice section 6, terms clause 5.5). The owner has left this blank on purpose for now; no personal details go into the repository.
- **The postal address** for privacy requests, and whether a Data Protection Officer is needed (the privacy notice's contact line).
- **The date each document takes effect,** and its version.
- **How payment is taken and by whom,** and any processor Bitopi uses (email, payments).
- **The URLs** above, if they change.

Points for the solicitor: the lawful basis a firm relies on for HMRC data; the regulation that requires the fraud-prevention data; the incident duties of the firm and of Bitopi (HMRC within 72 hours, the ICO within 72 hours; see P8.94); the retention periods; what HMRC's production report shows Bitopi about the fraud-prevention data; and the points already marked (VAT status, refunds, the liability cap, jurisdiction, the renewal rule, support hours).

## Publishing

1. Settle every marker, as above, and remove the draft box.
2. Publish each document at its URL as a plain page, with its version and the date it takes effect.
3. Check that both pages load over HTTPS without signing in.
4. Enter both URLs on the HMRC production application on the Developer Hub (P8.91): the privacy policy URL and the terms and conditions URL.
5. Record the date and the two URLs in the owner-actions record of `docs/06_Plan.md` (P8.92's *Verify*), with no personal details.

## When they change

Publish again whenever either document changes. A6 asks for them to be published again once the HMRC data is in the drafts, which it now is (version 0.2). If a change alters what the product does with HMRC data, update the production application too if HMRC asks. Each release ships with the versions then published.
