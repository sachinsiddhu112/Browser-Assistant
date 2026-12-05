/** Distinguish explicit site scope even if the full command cannot be grounded. */
export function hasNativeSearchScope(goal:string){
 return /\b(?:in|on|within) (?:the )?(?:current|this) (?:web\s?site|site)\b|\b(?:search|look up) (?:this|the current) (?:web\s?site|site)\b/i.test(goal);
}

export function nativeSearchAuthority(goal:string){
 const clean=goal.trim().replace(/[.!?]+$/,'');
 if(/^(?:please )?search (?:google|you tube|youtube) for\b/i.test(clean))return;
 const site='(?:the )?(?:current|this) (?:web\\s?site|site)';
 const suggestion=new RegExp('^(?:please )?show (?:me )?(?:search )?(?:suggestions|autocomplete) for (.+?) (?:in|on|within) '+site+'$','i').exec(clean);
 const selection=new RegExp('^(?:please )?select (?:the )?suggestion (?:named|titled) "([^"]{1,100})" for "([^"]{1,120})" (?:in|on|within) '+site+'$','i').exec(clean);
 const query=(selection?.[2]??suggestion?.[1]??new RegExp('^(?:please )?(?:search(?: for)?|look up) (.+?) (?:in|on|within) '+site+'$','i').exec(clean)?.[1]??
  new RegExp('^(?:please )?(?:in|on|within) '+site+'[, ]+(?:search(?: for)?|look up) (.+)$','i').exec(clean)?.[1]??
  /^(?:please )?search (?:this|the current) (?:web\s?site|site) for (.+)$/i.exec(clean)?.[1])?.trim();
 if(!query||query.length>120||/[@<>\r\n;]|https?:|\b(?:not|never|unless|except|and then|then|and (?:open|click|play|search|find|summari[sz]e|navigate|send|submit)|password|otp|secret|api key|payment|account|login)\b/i.test(clean))return;
 if(suggestion&&/\b(?:and|or)\s+(?:select|choose|pick|click|open|press|submit)\b/i.test(query))return;
 return {query,...(suggestion||selection?{suggestions:true as const}:{}),...(selection?{selection:selection[1].trim()}:{})};
}

export type NativeSearchRoute={status:'ready';url:string}|{status:'pending'|'unavailable'};

/** Serializable isolated-world inspection. Never writes, clicks or submits a form. */
export function captureNativeSearchRoute(expectedUrl:string,query:string):NativeSearchRoute{
 if(location.href!==expectedUrl||location.protocol!=='https:'||!query.trim()||query.length>120)return {status:'unavailable'};
 const visible=(node:HTMLElement)=>node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !node.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"],[role="log"],[data-private],[data-sensitive]');
 const forms=document.querySelectorAll<HTMLFormElement>('form');
 if(forms.length>60)return {status:'unavailable'};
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
  // Some progressively enhanced search pages render a plain textbox in an
  // explicit search landmark. Its safe native GET fallback remains authoritative.
  const landmark=!!form.closest('search,[role="search"]');
  const input=controls.find((control):control is HTMLInputElement=>control instanceof HTMLInputElement&&
   (control.type==='search'||landmark&&control.type==='text'));
  if(!input||input.disabled||input.readOnly||!visible(input)||!['q','query','search','keyword','term'].includes(input.name)||
   ['formaction','formmethod','formtarget','onchange','oninput','onkeydown','onkeyup','onkeypress']
    .some(attribute=>input.hasAttribute(attribute))||
   controls.some(control=>control!==input&&(!(control instanceof HTMLButtonElement)||control.type!=='submit'||!!control.name||
    control.hasAttribute('formaction')||control.hasAttribute('formmethod')||control.hasAttribute('formtarget')||control.hasAttribute('onclick'))))continue;
  action.searchParams.set(input.name,query);
  if(action.href===expectedUrl)continue;
  routes.push({status:'ready',url:action.href});
 }
 // Preserve status explicitly across the isolated-world serialization boundary.
 return routes.length>1?{status:'unavailable'}:routes[0]??{status:'pending'};
}

/** Verify a reached GET document, not an exact-query reflection by itself.
 * Accept a unique result neighborhood with rendered result links, or an
 * explicit empty-result state. Generic result labels also need a query echo. */
export function captureNativeSearchResult(expectedUrl:string){
 if(location.href!==expectedUrl)return false;
 const params=[...new URL(expectedUrl).searchParams];
 if(params.length!==1||!['q','query','search','keyword','term'].includes(params[0][0]))return false;
 const [name,query]=params[0];
 const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/gu,' ').trim();
 const wanted=normalize(query);
 if(!wanted)return false;
 const excluded='[hidden],[inert],[aria-hidden="true"],[role="dialog"],[role="log"],[data-private],[data-sensitive],aside,nav,header,footer,form,[contenteditable]';
 const visible=(node:HTMLElement)=>node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&!node.closest(excluded);
 const roots='section,[role="region"],main,[role="main"]';
 const markers=document.querySelectorAll<HTMLElement>('main h1,main h2,[role="main"] h1,[role="main"] h2,main [role="status"]');
 if(markers.length>80)return false;
 const labels=Array.from(markers).filter(node=>visible(node)&&!node.querySelector(excluded)).flatMap(node=>{
  const label=normalize(node.innerText.slice(0,240));
  const match=/^(search results|results|no (?:search )?results|[0-9]+ (?:search )?results)(?: for (.+))?[.!:]?$/i.exec(label);
  if(!match)return [];
  const root=node.closest<HTMLElement>(roots);
  if(!root||!visible(root)||root.getAttribute('aria-busy')==='true')return [];
  const echo=match[2]?.replace(/^(?:"(.+)"|“(.+)”|'(.+)')$/,(_all,a,b,c)=>a??b??c);
  const numeric=/^([0-9]+) (?:search )?results$/i.exec(match[1]);
  return [{root,echo,empty:/^(?:no|0) (?:search )?results$/i.test(match[1]),total:numeric?Number(numeric[1]):undefined}];
 });
 if(!labels.length||labels.some(row=>row.echo!==undefined&&row.echo!==wanted))return false;
 const root=labels[0].root;
 if(labels.some(row=>row.root!==root||row.empty!==labels[0].empty))return false;
 const totals=labels.flatMap(row=>row.total===undefined?[]:[row.total]);
 if(totals.some(total=>!Number.isSafeInteger(total))||new Set(totals).size>1)return false;
 if(!labels.some(row=>row.echo===wanted)){
  const fields=document.querySelectorAll<HTMLInputElement>('input[type="search"],:is(search,[role="search"]) input[type="text"]');
  if(fields.length>20)return false;
  const matching=Array.from(fields).filter(field=>field.name===name&&field.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
   !field.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"],[role="log"],[data-private],[data-sensitive]'));
  if(matching.length!==1||normalize(matching[0].value)!==wanted)return false;
 }
 const links=root.querySelectorAll<HTMLAnchorElement>('a[href]');
 if(links.length>180)return false;
 const explicitlyNamed=/(?:^|[-_])(?:search[-_])?results?(?:$|[-_])/i.test(root.id)||
   /^search results\b/i.test(root.getAttribute('aria-label')??'');
 const destinations=new Set<string>();
 for(const link of Array.from(links)){
  if(!visible(link)||!normalize(link.innerText)||link.hasAttribute('download')||
     !explicitlyNamed&&!link.closest('li,[role="listitem"],article'))continue;
  try{
   const destination=new URL(link.href,expectedUrl);
   if(destination.protocol==='https:'&&!destination.username&&!destination.password&&
    destination.href!==expectedUrl&&destination.pathname!==location.pathname){
    destination.hash='';
    destinations.add(destination.href);
   }
  }catch{/* Invalid links do not supply result evidence. */}
 }
 if(totals.some(total=>total<destinations.size))return false;
 return labels[0].empty?destinations.size===0:destinations.size>0;
}

/** An approved native scripted search may reflect its exact query as the
 * sole parameter on the original path without replacing the document. This
 * does not authorize navigation to the URL, and excludes arbitrary SPA routes. */
export function isScriptedSearchRoute(source:string,actual:string,query:string){
 if(actual===source)return true;
 try{
  const from=new URL(source),to=new URL(actual);
  return from.protocol==='https:'&&to.origin===from.origin&&to.pathname===from.pathname&&
   !from.search&&!from.hash&&!to.hash&&!to.username&&!to.password&&to.searchParams.size===1&&
   [...to.searchParams].some(([name,value])=>['q','query','search','keyword','term'].includes(name)&&value===query);
 }catch{return false}
}

/** Passive bounded observation of a progressively rendered search interface.
 * Null is terminal (e.g. ambiguous route, or a lost document binding).
 * No callback for a click, submission or repeat navigation is accepted. */
export async function awaitNativeSearchObservation<T>(
 observe:()=>Promise<T|null|undefined>,signal:AbortSignal,
 wait:()=>Promise<unknown>=()=>new Promise(resolve=>setTimeout(resolve,120)),
):Promise<T|undefined>{
 for(let n=0;n<10;n++){
  signal.throwIfAborted();
  const result=await observe();
  signal.throwIfAborted();
  if(result===null)return;
  if(result!==undefined)return result;
  if(n<9)await wait();
 }
}
