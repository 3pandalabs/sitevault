// India legal addendum for /privacy and /terms (docs/india-legal-addendum.md has
// the same text with open questions). Shown ONLY when isIndia() is true
// (INDIA_MODE=on and an Indian request); otherwise those pages are unchanged.
//
// NEEDS LAWYER REVIEW BEFORE LAUNCH.
//
// TODO(anil): India law or Google Play may require a postal address for the
// grievance contact. None is given here on purpose (house rule: no names, no
// street address in anything public). Supply a registered-agent or virtual-
// mailbox address, then add it to GRIEVANCE below. Do NOT invent one.

/** The only public contact used in the addendum. */
export const INDIA_CONTACT = "3pandas@3pandalabs.com";
export const REPORT_SITE_HREF = `mailto:${INDIA_CONTACT}?subject=${encodeURIComponent("Report a SiteVault site")}`;

const GRIEVANCE = `<h2 id="india-grievance">Grievance contact (India)</h2>
<p>For any complaint about your personal data, about a website made on SiteVault, or about these terms, write to <a href="mailto:${INDIA_CONTACT}">${INDIA_CONTACT}</a>. Put &ldquo;Grievance&rdquo; in the subject. We acknowledge within 24 hours and aim to resolve within 15 days.</p>`;

export function indiaPrivacyAddendum(): string {
  return `
<h2 id="india-privacy">For users in India: notice under the Digital Personal Data Protection Act, 2023</h2>
<p>This notice applies to you if you use SiteVault from India. It adds to what is said above; if the two differ, this notice applies to you.</p>
<h3>What we collect</h3>
<ul>
  <li>The content you publish on your website (business name, text, photos, hours, address).</li>
  <li>Phone numbers and email addresses: yours, and those of people who send a request through your website (quote, call-back, booking), which we pass to the business.</li>
  <li>Leads: the name, phone number and message a visitor types into a form on a website.</li>
  <li>Technical logs: a short-lived counter per network address to stop abuse, and anonymous visit counts (no IP address kept in the counts).</li>
</ul>
<h3>Why</h3>
<p>Only to build and show your website, pass visitor requests to the business, keep your account safe, take payment, and meet legal duties. We do not sell personal data and do not use it for advertising.</p>
<h3>How long we keep it</h3>
<p>Website content stays while your website is live. Abuse counters expire within about a day; quote-request photos are deleted after 90 days. If you ask us to remove your website or account, we delete the data as described under &ldquo;Deleting your account&rdquo; above, except records we must keep by law.</p>
<h3>Your rights</h3>
<p>You can ask us to give you a summary of your personal data and who we share it with (access), correct or complete it, erase it, and withdraw consent at any time. You can also name someone to act for you if you die or cannot act. To delete your account, use <a href="/delete-account">/delete-account</a>. For anything else write to <a href="mailto:${INDIA_CONTACT}">${INDIA_CONTACT}</a>. If we do not resolve your complaint you may approach the Data Protection Board of India.</p>
<h3>Children</h3>
<p>SiteVault is for businesses. We do not target children and do not knowingly collect personal data of anyone under 18.</p>
${GRIEVANCE}
`;
}

export function indiaTermsAddendum(): string {
  return `
<h2 id="india-terms">For users in India</h2>
<h3>Payment through Google Play</h3>
<p>In the Android app in India, you pay for a SiteVault yearly pass through Google Play. The price shown in Google Play is in Indian rupees (INR) and includes GST. The pass runs for one year and <strong>does not renew automatically</strong>; you buy again if you want another year. Refunds are handled by Google Play under its policy. If Google voids or refunds a purchase, paid features such as publishing may be removed or the paid period shortened. Card-based Stripe plans described above are not offered to you in India.</p>
<h3>Content you publish (IT Rules, 2021)</h3>
<p>SiteVault is an intermediary: the text and photos on a website belong to the business that published it. Content that is unlawful, misleading or infringes someone&rsquo;s rights is not allowed, and we remove it when we are told of it or ordered to by a court or a competent authority. To report a website, email <a href="${REPORT_SITE_HREF}">${INDIA_CONTACT}</a> with its web address and the reason; this is our &ldquo;Report a site&rdquo; address.</p>
${GRIEVANCE}
<h3>Governing law</h3>
<p>For all other purposes these terms are governed by the laws of New Jersey, USA. Nothing in them removes any right you have as a consumer under the laws of India that cannot be excluded by agreement.</p>
<h3>Deleting your account</h3>
<p>You can delete your account at <a href="/delete-account">/delete-account</a>.</p>
`;
}
