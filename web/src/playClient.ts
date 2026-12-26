// Browser-side glue for Google Play purchases inside the Android app (India only).
// NOT WIRED IN YET: nothing imports this file, so US behaviour is unchanged.
// Wire it only in pages served when isIndia() && PLAY_BILLING === "on" && isAppRequest().
// Uses the Digital Goods API + Payment Request (Play Billing via the TWA's DigitalGoodsRequestHandler).
// Products: sv_in_basic_1y, sv_in_pro_1y. Server route: POST /api/billing/play/verify (playBilling.ts).

/** Script text to inline (with the page's CSP nonce). Exposes window.svPlayBuy(productId, slug, key?) -> Promise<result>. */
export const PLAY_CLIENT_SCRIPT = `(function(){
var SVC='https://play.google.com/billing';
window.svPlayBuy=async function(productId,slug,key){
  if(!('getDigitalGoodsService' in window))return{ok:false,error:'no_digital_goods'};
  var svc=await window.getDigitalGoodsService(SVC);
  var req=new PaymentRequest([{supportedMethods:SVC,data:{sku:productId}}]);
  var res=await req.show();
  var token=res.details&&res.details.purchaseToken;
  if(!token){await res.complete('fail');return{ok:false,error:'no_token'};}
  var r=await fetch('/api/billing/play/verify',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',
    body:JSON.stringify({slug:slug,key:key,productId:productId,purchaseToken:token})});
  var j={};try{j=await r.json();}catch(e){}
  await res.complete(r.ok?'success':'fail');
  return{ok:r.ok,status:r.status,body:j};
};
})();`;
