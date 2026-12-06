import type {ResponseCriteria,ResponseMetrics} from './response-criteria';

// Runs in the Chrome isolated world. Only structural lifecycle evidence leaves
// the document. Unsupported renderers are not treated as successful responses.
export function captureResponseEvidence(expectedUrl:string,expectedPrompt:string,criteria?:ResponseCriteria){
 if(location.href!==expectedUrl)return null;
 const turns=[...document.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')];
 const user=turns.filter(node=>node.getAttribute('data-message-author-role')==='user');
 const assistant=turns.filter(node=>node.getAttribute('data-message-author-role')==='assistant');
 const tail=turns.at(-1);
 const normalize=(text:string)=>text.replace(/\s+/g,' ').trim();
 const lastUser=user.at(-1);
 const scope=globalThis as typeof globalThis&{baObservedUserTurns?:WeakMap<Element,string>;baObservedResponseTurns?:WeakMap<Element,{key:string;value:string}>};
 const keys=scope.baObservedUserTurns??=new WeakMap<Element,string>();
 let userTurnKey=lastUser?keys.get(lastUser):undefined;
 if(lastUser&&!userTurnKey){userTurnKey=crypto.randomUUID();keys.set(lastUser,userTurnKey)}
 const promptMatches=!!lastUser&&normalize(lastUser.textContent??'')===normalize(expectedPrompt);
 const followingUser=turns.at(-2)===lastUser;
 const output=tail?.getAttribute('data-message-author-role')==='assistant'?tail:undefined;
 const explicit=output?.getAttribute('data-message-status')??output?.closest('article')?.getAttribute('data-message-status');
 const terminal=explicit==='complete'||explicit==='interrupted'||explicit==='cancelled'||explicit==='error'?explicit:
  output?.querySelector('[data-testid="response-error"], [data-testid="message-error"]')?'error':null;
 const busy=!!document.querySelector('[data-testid="stop-button"], [aria-label="Stop generating"]');
 let metrics:ResponseMetrics|undefined,responseTurnKey:string|undefined;
 if(criteria&&output&&promptMatches&&followingUser&&terminal==='complete'&&!busy){
  // Bound plain rendered content only. No raw response leaves this script.
  const marked=[...output.querySelectorAll(':scope > [data-message-content], :scope > .markdown')];
  const soleMarked=marked.length===1&&output.children.length===1&&
   [...output.childNodes].every(child=>child===marked[0]||!(child.textContent??'').trim());
  const target=soleMarked?marked[0]:!marked.length&&!output.children.length?output:null;
  if(target instanceof HTMLElement&&target.getClientRects().length>0&&
     !target.closest('[hidden],[inert],[aria-hidden="true"]')&&
     !target.querySelector('a,button,form,input,textarea,select,iframe,svg,img,video,audio,[hidden],[aria-hidden="true"]')&&
     (!target.checkVisibility||target.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))){
   const value=target.innerText;
   if(value&&value.length<=20_000){
    if(criteria.kind==='literal')metrics={literalMatches:value===criteria.expected};
    // Chrome serializes this observer as an isolated script, so the bounded
    // counting rules must stay self-contained. X's public twitter-text v3
    // weights apply after NFC. Reject URLs/emoji/complex formatting rather
    // than guessing their transformed length from DOM text.
    else if(criteria.counting==='x_weighted'){
     const nfc=value.normalize('NFC');
     if(/^[\p{L}\p{Mn}\p{Mc}\p{Nd} .,!?;:'’“”–—-]+$/u.test(nfc)&&
       !/\p{Default_Ignorable_Code_Point}/u.test(nfc)&&
       !/[.](?![ .!?;:'’“”]|$)|[.:][ .]*[.:]|:(?![ ]|$)/u.test(nfc)){
      let weight=0;
      for(const ch of nfc){
       const code=ch.codePointAt(0)!;
       weight+=code<=4351||code>=8192&&code<=8205||code>=8208&&code<=8223||code>=8242&&code<=8247?1:2;
      }
      metrics={xWeightedLength:weight};
     }
    }
    // ASCII plain text is unambiguous across common character counts.
    // Domains/URLs, non-ASCII, and unrecognized layout need manual review.
    else if(/^[\x20-\x7e]+$/.test(value)&&!/[a-z0-9-]+\.[a-z]{2,}|\bhttps?:|\bwww\./i.test(value))
     metrics={asciiLength:value.length};
    if(metrics){
     // A same-node edit can preserve the measured length. Compare only in
     // the isolated document and export a fresh opaque key when text changes.
     const responses=scope.baObservedResponseTurns??=new WeakMap<Element,{key:string;value:string}>();
     const previous=responses.get(output);
     const observed=previous?.value===value?previous:{key:crypto.randomUUID(),value};
     responses.set(output,observed);
     responseTurnKey=observed.key;
    }
   }
  }
 }
 if(criteria&&output&&!metrics)scope.baObservedResponseTurns?.delete(output);
 return {users:user.length,assistants:assistant.length,promptMatches,followingUser,userTurnKey,
  hasContent:!!output?.textContent?.trim(),terminal,
  busy,...(metrics?{metrics,responseTurnKey}:{})};
}
