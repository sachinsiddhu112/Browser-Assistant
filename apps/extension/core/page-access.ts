import {assertOriginAllowed,assertTabOriginAllowed} from './blocked-origins';
export const HTTPS_ACCESS='https://*/*';
export const PAYMENT_BLOCKED='Browser Assistant does not read or operate payment, checkout, or banking pages it detects. Continue on the website yourself.';

// Deliberately conservative, not a guarantee that every payment site is detected.
export function paymentUrl(raw:string){
 try{
  const url=new URL(raw);
  const host=url.hostname.toLowerCase().replace(/\.$/,'');
  const domains=['paypal.com','stripe.com','razorpay.com','payu.in','paytm.com','cashfree.com','braintreegateway.com','adyen.com','squareup.com','icicibank.com','hdfcbank.com','onlinesbi.sbi','sbi.co.in','axisbank.com','kotak.com','bankofamerica.com','chase.com','wellsfargo.com'];
  if(domains.some(domain=>host===domain||host.endsWith('.'+domain)))return true;
  if(/(?:^|[.-])(?:bank|banking|netbanking|onlinebanking|checkout|payments?)(?:[.-]|$)/.test(host))return true;
  const routeFragment=/^#(?:!\/|\/)/.test(url.hash)?url.hash:'';
  const path=decodeURIComponent(url.pathname+'/'+routeFragment);
  return /(?:^|[/_.-])(?:checkout|payments?|pay-now|paynow|banking|netbanking|onlinebanking|upi|billing-portal)(?:[/_.-]|$)/i.test(path);
 }catch{return true}
}
export function assertAllowedPageUrl(url:string){
 if(paymentUrl(url))throw new Error(PAYMENT_BLOCKED);
}

export async function assertSiteAccess(url:string){
 await assertOriginAllowed(url);
 assertAllowedPageUrl(url);
}

// Serialized into the inspected document; read structural signals only.
// No field values or page text are collected by this check.
export function paymentMarkup(expectedOrigin?:string){
 if(expectedOrigin&&location.origin!==expectedOrigin)return null;
 if(document.querySelector('input[autocomplete^="cc-" i], select[autocomplete^="cc-" i], input[name="cardNumber" i], input[name="cvv" i], input[name="cvc" i], input[name="card_number" i], input[name="upiId" i], input[name="account-number" i], input[name="routing-number" i]'))return true;
 for(const node of Array.from(document.querySelectorAll('iframe[src],form[action]')).slice(0,120)){
  try{
   const raw=node.getAttribute(node.tagName==='IFRAME'?'src':'action');
   if(!raw)continue;
   const target=new URL(raw,location.href);
   if(/(?:^|\.)(?:paypal\.com|stripe\.com|razorpay\.com|payu\.in|cashfree\.com|adyen\.com|braintreegateway\.com|squareup\.com)\.?$/i.test(target.hostname)||
    /(?:^|[/_.-])(?:checkout|payments?|pay-now|paynow|netbanking)(?:[/_.-]|$)/i.test(decodeURIComponent(target.pathname)))return true;
  }catch{/* Ignore malformed or custom URLs. */}
 }
 return false;
}

export function requireWebTab(tab:{id?:number;url?:string}|undefined,httpsOnly=false){
 if(tab?.id===undefined)throw new Error('No active Chrome tab is available.');
 if(!tab.url)throw new Error('Chrome hasn’t shared this tab with Browser Assistant. Click its toolbar icon on this tab, or choose All HTTPS sites in Website access.');
 if(!(httpsOnly?/^https:\//i:/^https?:\//i).test(tab.url))throw new Error(httpsOnly?'This task needs an HTTPS website.':'Select a regular website, not a Chrome settings or extension page.');
 return {id:tab.id,url:tab.url};
}

type Target={tabId:number;documentIds?:string[]};
export async function pageTarget(target:Target){
 const before=await browser.tabs.get(target.tabId);
 if(!before.url||!/^https?:/.test(before.url))throw new Error('Select a regular web page the extension is allowed to access.');
 await assertTabOriginAllowed(before,true);
 assertAllowedPageUrl(before.url);
 const [probe]=await browser.scripting.executeScript({target,func:paymentMarkup,args:[new URL(before.url).origin]});
 const after=await browser.tabs.get(target.tabId);
 if(!probe?.documentId||typeof probe.result!=='boolean'||after.url!==before.url)
  throw new Error('The page changed during the safety check.');
 await assertTabOriginAllowed(after,true);
 if(probe.result)throw new Error(PAYMENT_BLOCKED);
 return {tabId:target.tabId,documentIds:[probe.documentId]};
}
