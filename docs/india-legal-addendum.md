# India legal addendum (draft)

> **NEEDS LAWYER REVIEW BEFORE LAUNCH.** Plain-language draft, not legal advice. It ships only to Indian requests (INDIA_MODE=on and country IN) on /privacy and /terms. Code: `web/src/india-legal.ts`.

Public contact used everywhere: 3pandas@3pandalabs.com. No personal names. **No postal address is given**; TODO: supply a registered-agent or virtual-mailbox address if Indian law or Google Play requires one (do not invent one).

## Privacy: notice under the Digital Personal Data Protection Act, 2023
- **Collected:** website content (business name, text, photos, hours, address); phone numbers and emails (the owner's, and visitors who send a request); leads (name, phone, message from forms); technical logs (short-lived abuse counter per network address, anonymous visit counts).
- **Purpose:** build and show the website, pass visitor requests to the business, keep accounts safe, take payment, meet legal duties. No selling, no advertising use.
- **Retention:** content while the site is live; abuse counters about a day; quote-request photos 90 days; deletion as in "Deleting your account", except records required by law.
- **Rights:** access (summary of data and who it is shared with), correction, erasure, withdraw consent, nominate someone to act for you; delete via /delete-account; complaints to the grievance contact, then the Data Protection Board of India.
- **Children:** not targeted; no knowing collection from anyone under 18.
- **Grievance contact:** 3pandas@3pandalabs.com, subject "Grievance"; acknowledge in 24 hours, resolve in 15 days (target).

## Terms
- **Payments (Google Play):** yearly pass paid through Google Play; price in INR, GST-inclusive; one year, no auto-renew; refunds handled by Google Play per its policy; voided or refunded purchases may remove paid features or shorten the paid period. Stripe plans are not offered in India.
- **IT Rules, 2021:** SiteVault is an intermediary; content belongs to the publishing business; unlawful content is removed on notice or court/authority order; "Report a site" = mailto link to 3pandas@3pandalabs.com (also a footer link on India pages).
- **Governing law:** New Jersey for global terms; consumer rights under Indian law that cannot be excluded are not excluded.
- **Deletion:** pointer to /delete-account (route built in a separate PR).

## Open questions (all unverified until a lawyer confirms)
1. **DPDP Rules phase-in.** Sources say the Rules were notified 13 Nov 2025; Board and definitions took effect at once; consent-manager rules 13 Nov 2026; main duties (notice, safeguards, breach reporting, children, rights, cross-border) 18 months on, **13 May 2027**. Reports of a possible shortening were seen but unconfirmed. Official Gazette text was not fetched. Sources: [PIB backgrounder](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf), [Wikipedia](https://en.wikipedia.org/wiki/Digital_Personal_Data_Protection_Rules,_2025), [TCSA roadmap](https://www.tcsa.in/resources/dpdp-rules-2025-implementation-roadmap), [Veritect](https://veritect.ai/digital-data-ai-law/dpdp-rules-2025-phased-rollout). Check MeitY's Gazette notice. (One guide, glocert.com, gives conflicting dates and was ignored.)
2. **Data Protection Officer / grievance officer.** Is a DPO needed (only "Significant Data Fiduciaries" must appoint one in India)? Does the IT Rules 2021 grievance officer have to be named and resident in India? Can a role mailbox suffice? (24 h / 15 day timelines are from memory, unverified.)
3. **Address.** Does Indian law or Play require a postal address for the grievance contact or for the developer listing?
4. **GST invoicing / TDS.** Google collects GST on Play sales; does the LLC need GST registration or to issue invoices; payout withholding/TDS. Tax adviser.
5. **Notice language.** DPDP notices may need to be offered in Eighth Schedule languages (e.g. Hindi), unverified.
6. **Consent flow.** Is the sign-up checkbox enough consent, or is a separate DPDP consent record needed for visitor leads (SiteVault passes them to the business)? Fiduciary vs processor role for shop leads.
7. **Cross-border transfer** (data stored in Cloudflare global network) and any restricted-country list.
8. Whether the "children" age (18 in DPDP) should replace "under 13" in the global text.
