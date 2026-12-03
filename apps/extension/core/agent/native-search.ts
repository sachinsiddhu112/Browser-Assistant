/** Distinguish explicit site scope even if the full command cannot be grounded. */
export function hasNativeSearchScope(goal:string){
 return /\b(?:in|on|within) (?:the )?(?:current|this) (?:web\s?site|site)\b|\b(?:search|look up) (?:this|the current) (?:web\s?site|site)\b/i.test(goal);
}

export function nativeSearchAuthority(goal:string){
 const clean=goal.trim().replace(/[.!?]+$/,'');
 if(/^(?:please )?search (?:google|you tube|youtube) for\b/i.test(clean))return;
 const site='(?:the )?(?:current|this) (?:web\\s?site|site)';
 const query=(new RegExp('^(?:please )?(?:search(?: for)?|look up) (.+?) (?:in|on|within) '+site+'$','i').exec(clean)?.[1]??
  new RegExp('^(?:please )?(?:in|on|within) '+site+'[, ]+(?:search(?: for)?|look up) (.+)$','i').exec(clean)?.[1]??
  /^(?:please )?search (?:this|the current) (?:web\s?site|site) for (.+)$/i.exec(clean)?.[1])?.trim();
 if(!query||query.length>120||/[@<>\r\n;]|https?:|\b(?:not|never|unless|except|and then|then|and (?:open|click|play|search|find|summari[sz]e|navigate|send|submit)|password|otp|secret|api key|payment|account|login)\b/i.test(clean))return;
 return {query};
}

export type NativeSearchRoute={url:string};

/** Serializable isolated-world inspection. Never writes, clicks or submits a form. */
export function captureNativeSearchRoute(expectedUrl:string,query:string):NativeSearchRoute|undefined{
 if(location.href!==expectedUrl||location.protocol!=='https:'||!query.trim()||query.length>120)return;
 const visible=(node:HTMLElement)=>node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !node.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"],[role="log"],[data-private],[data-sensitive]');
 const forms=document.querySelectorAll<HTMLFormElement>('form');
 if(forms.length>60)return;
 const routes:NativeSearchRoute[]=[];
 for(const form of forms){
  if(!visible(form)||form.method!=='get'||form.target||form.hasAttribute('onsubmit')||!form.hasAttribute('action'))continue;
  let action:URL;
  try{action=new URL(form.action)}catch{continue}
  if(action.origin!==location.origin||action.username||action.password||action.search||action.hash||
   !/^\/(?:[a-z0-9_-]{1,36}\/){0,3}search\/?$/i.test(action.pathname)||
   /\/(?:admin|auth|account|billing|checkout|payment|settings|private)(?:\/|$)/i.test(action.pathname))continue;
  const controls=Array.from(form.elements);
  if(controls.length>2)continue;
  const input=controls.find((control):control is HTMLInputElement=>control instanceof HTMLInputElement&&control.type==='search');
  if(!input||input.disabled||input.readOnly||!visible(input)||!['q','query','search','keyword','term'].includes(input.name)||
   input.hasAttribute('formaction')||input.hasAttribute('onchange')||input.hasAttribute('oninput')||
   controls.some(control=>control!==input&&(!(control instanceof HTMLButtonElement)||control.type!=='submit'||!!control.name||
    control.hasAttribute('formaction')||control.hasAttribute('formmethod')||control.hasAttribute('formtarget')||control.hasAttribute('onclick'))))continue;
  action.searchParams.set(input.name,query);
  if(action.href===expectedUrl)continue;
  routes.push({url:action.href});
 }
 return routes.length===1?routes[0]:undefined;
}

/** Only an explicit rendered search-results signal confirms result content. */
export function captureNativeSearchResult(expectedUrl:string){
 if(location.href!==expectedUrl)return false;
 const markers=document.querySelectorAll<HTMLElement>('main h1,main h2,[role="main"] h1,[role="main"] h2,main [role="status"]');
 if(markers.length>80)return false;
 return Array.from(markers).some(node=>node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !node.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"],[data-private],[data-sensitive]')&&
  /^(?:search results\b|results for\b|no (?:search )?results\b|\d+ (?:search )?results\b)/i.test(node.innerText.trim().slice(0,160)));
}
