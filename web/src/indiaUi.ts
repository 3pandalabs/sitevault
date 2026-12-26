// India launch UI (docs/india-play-billing-plan.md): the in-app plan picker
// (Google Play pass) and the self-serve "Delete my SiteVault site and data" flow.
//
// Both are OFF unless the Worker's gates say so (index.ts):
//   /plan/<slug>      INDIA_MODE=on + India request + PLAY_BILLING=on + BILLING on; otherwise 404.
//   /delete-account   India request, or PLAY_BILLING=on (so the Play data-safety URL is reachable); otherwise 404.
// Nothing here touches Stripe or the US pages. Pure HTML builders only.

import { GRACE_DAYS, type Billing, type SiteState } from "./billing.js";
import { layout } from "./pages.js";
import { PLAY_CLIENT_SCRIPT } from "./playClient.js";
import { jsonForScript, esc } from "./util.js";

export const INDIA_CONTACT = "3pandas@3pandalabs.com";

export const PLAN_PRODUCTS = {
  basic: { productId: "sv_in_basic_1y", name: "Basic", price: "₹799", blurb: "Keeps your website online for a year." },
  pro: { productId: "sv_in_pro_1y", name: "Pro", price: "₹1,499", blurb: "Everything in Basic, plus visitor stats." },
} as const;

const fmtDate = (d: Date) => d.toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

export type PlanPickerView = {
  slug: string;
  /** The owner's edit key when they came with one (the sign-in session is used otherwise). */
  key: string;
  businessName: string;
  state: SiteState;
  billing: Billing;
  /** End of the paid period (null = none). */
  paidUntil: Date | null;
  /** True only inside the Android app (isAppRequest). Outside it there is NO buy button. */
  inApp: boolean;
  nonce: string;
};

/** Plain-language status line(s) for the owner's current plan. */
export function planStatusHtml(v: Pick<PlanPickerView, "state" | "billing" | "paidUntil">): string {
  const b = v.billing;
  if (b.comp) return `<p>This website is comped by 3PandaLabs: it's published free and never expires. Nothing to buy.</p>`;
  const plan = b.plan === "pro" ? "Pro" : "Basic";
  if (v.state === "unpublished") return `<p>Your website isn't published yet. Buying a yearly pass publishes it right away.</p>`;
  const rows = [`<dt>Current plan</dt><dd>${esc(b.earlyAccess && !b.paidUntil ? "Early access (free)" : plan)}</dd>`];
  if (v.paidUntil) rows.push(`<dt>${v.state === "paused" || v.state === "grace" ? "Paid period ended" : "Paid until"}</dt><dd>${esc(fmtDate(v.paidUntil))}</dd>`);
  let note = "";
  if (v.state === "grace" && v.paidUntil) {
    const end = new Date(v.paidUntil.getTime() + GRACE_DAYS * 86_400_000);
    note = `<p class="warn">Your paid year has ended. Your website stays online for ${GRACE_DAYS} days after that (until ${esc(fmtDate(end))}), then it's paused. Buying a pass brings everything back at once.</p>`;
  } else if (v.state === "paused") {
    note = `<p class="warn">Your website is paused. Visitors see your business name and phone number only. Buy a pass to bring it back instantly; nothing has been deleted.</p>`;
  }
  return `${note}<dl class="facts">${rows.join("")}</dl>`;
}

const PICKER_SCRIPT = `(function(){
var root=document.getElementById('sv-plan');if(!root)return;
var slug=root.getAttribute('data-slug')||'',key=root.getAttribute('data-key')||'';
var buy=document.getElementById('sv-plan-buy'),msg=document.getElementById('sv-plan-msg');
var ERR=${jsonForScript({
  purchase_already_used: "That purchase was already used for a website. If you were charged, contact us.",
  in_progress: "Your purchase is still being processed. Please wait a moment and check again.",
  stripe_subscription_active: "This website already has a renewing plan. Contact us if you want to switch to Google Play.",
  would_downgrade: "You already have Pro time left, so Basic would be a downgrade. Choose Pro to add another year.",
  comped: "This website is free; there is nothing to buy.",
  region_not_supported: "This pass can only be bought from India.",
  purchase_refunded: "That purchase was refunded, so it can't be applied.",
  purchase_not_valid: "Google Play didn't confirm that payment. If you were charged, it will be refunded automatically.",
  forbidden: "You need to be signed in as this website's owner. Sign in and try again.",
  play_disabled: "Buying in the app isn't available right now.",
  play_not_configured: "Buying in the app isn't available right now. Please try again later.",
  unknown_product: "That plan isn't available.",
  bad_token: "Google Play returned something we couldn't read. Please try again.",
})};
function say(t,cls){msg.className='notice'+(cls?' '+cls:'');msg.textContent=t;msg.hidden=false;}
var ok=('getDigitalGoodsService' in window)&&typeof window.svPlayBuy==='function';
if(!ok){say("This app can't open Google Play purchases on this device. Update SiteVault and Google Play from the Play Store, then try again.",'warn');return;}
buy.hidden=false;
[].slice.call(buy.querySelectorAll('button[data-product]')).forEach(function(btn){
  btn.addEventListener('click',async function(){
    var all=buy.querySelectorAll('button');[].forEach.call(all,function(b){b.disabled=true;});
    say('Opening Google Play\\u2026');
    try{
      var r=await window.svPlayBuy(btn.getAttribute('data-product'),slug,key||undefined);
      if(r&&r.ok&&r.body&&r.body.ok){
        say('Thank you! Your plan is active'+(r.body.paidUntil?' until '+new Date(r.body.paidUntil).toLocaleDateString('en-IN',{year:'numeric',month:'long',day:'numeric'}):'')+'.','ok');
        setTimeout(function(){location.reload();},2500);return;
      }
      if(r&&r.status===202){say("Your payment is still being confirmed by Google (UPI and cash can take a while). Nothing is lost: open this page again later.",'warn');}
      else if(r&&r.error==='no_digital_goods'){say("This app can't open Google Play purchases on this device.",'warn');}
      else if(r&&r.error==='no_token'){say("Google Play didn't finish the purchase. You were not charged.",'warn');}
      else{var e=r&&r.body&&r.body.error;say(ERR[e]||"We couldn't confirm the purchase. If you were charged, it will be refunded automatically, or contact ${INDIA_CONTACT}.",'err');}
    }catch(x){
      say(x&&x.name==='AbortError'?'Purchase cancelled. You were not charged.':"Something went wrong, so nothing was bought. Please try again.",x&&x.name==='AbortError'?'':'err');
    }
    [].forEach.call(all,function(b){b.disabled=false;});
  });
});
})();`;

/** /plan/<slug>: the plan picker (in the app) or the calm "subscribe in the app" note (any other browser). */
export function planPickerPage(v: PlanPickerView): string {
  const status = planStatusHtml(v);
  const intro = `<h1>Your SiteVault plan</h1>
<p class="hint">${esc(v.businessName)}</p>
${status}`;
  const owned = v.billing.comp;
  if (!v.inApp) {
    return layout({
      title: "Your plan — SiteVault",
      noindex: true,
      signedIn: true,
      owner: true,
      body: `<section>${intro}
${owned ? "" : `<p class="notice" role="status" data-subscribe-in-app>To subscribe or renew, open the SiteVault app on your Android phone and choose your plan there. Plans are bought through Google Play.</p>`}
<div class="buttons"><a class="btn ghost" href="/account">Back to my website</a></div>
</section>`,
    });
  }
  const card = (p: (typeof PLAN_PRODUCTS)[keyof typeof PLAN_PRODUCTS]) => `<div class="card" style="margin-bottom:12px">
  <h3 style="margin:0">${p.name}: ${p.price} for 1 year</h3>
  <p class="hint" style="margin:6px 0 10px">${p.blurb} GST included.</p>
  <button class="btn" type="button" data-product="${p.productId}">Buy ${p.name} for ${p.price}</button>
</div>`;
  const body = `<section id="sv-plan" data-slug="${esc(v.slug)}" data-key="${esc(v.key)}">${intro}
${
  owned
    ? ""
    : `<div id="sv-plan-buy" hidden>
<h2>Choose a plan</h2>
${card(PLAN_PRODUCTS.basic)}${card(PLAN_PRODUCTS.pro)}
</div>
<p id="sv-plan-msg" class="notice" role="status" aria-live="polite" hidden></p>
<p class="hint">One-time yearly pass: you pay once and it does <strong>not</strong> renew by itself. When the year ends you can buy another. If you buy while time is left, the new year is added after it. Payment, receipts and refunds are handled by Google Play (<a href="https://support.google.com/googleplay/answer/2479637" target="_blank" rel="noopener noreferrer">how refunds work</a>); a refunded pass is taken off your website automatically.</p>`
}
<div class="buttons"><a class="btn ghost" href="/account">Back to my website</a></div>
</section>`;
  return layout({ title: "Your plan — SiteVault", noindex: true, signedIn: true, owner: true, body, nonce: v.nonce, script: owned ? "" : `${PLAY_CLIENT_SCRIPT}\n${PICKER_SCRIPT}` });
}

// ---------------------------------------------------------------------------
// Delete my SiteVault site and data

export type DeletePageOpts = {
  slug?: string;
  /** Edit key carried from the owner's link (never shown, only posted back). */
  key?: string;
  /** The owner is signed in, so the edit key isn't needed. */
  signedIn?: boolean;
  /** Error to show above the form. */
  error?: string;
};

const DELETE_ERRORS: Record<string, string> = {
  confirm: "The address you typed doesn't match. Type your website's address exactly to confirm.",
  forbidden: "We couldn't check that you own this website. Use your private edit key (from your edit link), or sign in as the owner first.",
  rate: "Too many attempts. Please wait an hour and try again, or email us.",
  has_subscription: "This website has a renewing plan. Contact us and we'll cancel it first.",
};
export const deleteErrorMessage = (code: string): string => DELETE_ERRORS[code] ?? "We couldn't delete the website. Please try again, or contact us.";

/** /delete-account: the stable public page for the Play data-safety form, and the confirm form. */
export function deleteAccountPage(o: DeletePageOpts = {}): string {
  const keyField = o.signedIn
    ? o.key
      ? `<input type="hidden" name="key" value="${esc(o.key)}">`
      : `<p class="hint">You're signed in, so your sign-in proves you own this website.</p>`
    : o.key
      ? `<input type="hidden" name="key" value="${esc(o.key)}">`
      : `<div class="field"><label for="del-key">Your private edit key <span class="hint">the part after <code>?k=</code> in your edit link, or sign in first</span></label><input id="del-key" name="key" type="password" autocomplete="off" maxlength="200"></div>`;
  return layout({
    title: "Delete my SiteVault site and data — SiteVault",
    path: "/delete-account",
    body: `<section>
<h1>Delete my SiteVault site and data</h1>
<p>You can delete your SiteVault website and the data stored with it yourself, from the app or from this page. Only the website's owner can do it.</p>
<h2>What is deleted</h2>
<ul>
  <li>Your website and its address (the address can't be restored).</li>
  <li>All its photos, video, menu or schedule files and before &amp; after pictures.</li>
  <li>Customer requests' photos stored for the website, and its visitor statistics.</li>
  <li>Our record of any Google Play purchase made for the website.</li>
  <li>The link between your account and the website.</li>
</ul>
<h2>What is not</h2>
<ul>
  <li><strong>Google Play purchases are not refunded by deleting.</strong> Refunds are handled by Google Play.</li>
  <li>Your sign-in (email and password) is a separate 3PandaLabs account. To delete it too, email <a href="mailto:${INDIA_CONTACT}">${INDIA_CONTACT}</a>.</li>
  <li>Backup copies: our dated backups are deleted after 30 days, and backup copies of your website's photos and files are removed by the next daily backup run. Google keeps its own payment records.</li>
</ul>
<h2>How</h2>
<p>Enter your website's address and confirm it. This can't be undone.</p>
${o.error ? `<p class="err" role="alert">${esc(o.error)}</p>` : ""}
<form method="post" action="/delete-account" class="notice" data-delete-form>
  <div class="field"><label for="del-slug">Your website's address <span class="hint">for example <code>sharma-tailors</code> in sharma-tailors.3pandasite.com</span></label><input id="del-slug" name="slug" required maxlength="63" pattern="[a-z0-9-]+" autocomplete="off" value="${esc(o.slug ?? "")}"></div>
  ${keyField}
  <div class="field"><label for="del-confirm">Type the address again to confirm</label><input id="del-confirm" name="confirm" required maxlength="63" autocomplete="off"></div>
  <button class="btn" type="submit" style="background:#dc2626;border-color:#dc2626">Delete my SiteVault site and data</button>
</form>
<p class="hint">Can't do it yourself? Email <a href="mailto:${INDIA_CONTACT}">${INDIA_CONTACT}</a> and we'll help after confirming it's you.</p>
</section>`,
  });
}

/** Shown after a successful deletion. */
export function deletedPage(slug: string): string {
  return layout({
    title: "Deleted — SiteVault",
    noindex: true,
    body: `<section>
<h1>Your SiteVault site and data are deleted</h1>
<p>The website <strong>${esc(slug)}</strong>, its photos, files and visitor statistics and our record of its purchases have been deleted.</p>
<p class="hint">Google Play purchases are not refunded by deleting; contact Google Play for refunds. Your sign-in account is separate: email <a href="mailto:${INDIA_CONTACT}">${INDIA_CONTACT}</a> to delete it too.</p>
<div class="buttons"><a class="btn ghost" href="/">Back to SiteVault</a></div>
</section>`,
  });
}

/** A notice for the My website page: the in-app way in (Play requires one). */
export function deleteSiteNotice(slug: string): string {
  return `<div class="notice" id="delete-site" style="margin-top:28px">
  <p><strong>Delete my SiteVault site and data</strong></p>
  <p class="hint">Deletes your website, its photos and files and visitor statistics. Google Play purchases are not refunded by deleting.</p>
  <div class="buttons"><a class="btn ghost" href="/delete-account?slug=${encodeURIComponent(slug)}">Delete my SiteVault site and data</a></div>
</div>`;
}
