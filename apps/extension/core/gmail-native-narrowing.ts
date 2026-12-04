/** Gmail documents Pacific time for date-only API searches. Pad the UI
 * query's local day on both sides and verify individual dates separately.
 * This derived query contains no private message data or user-provided text. */
export function gmailApplicationDateQuery(today:string,mailbox:'inbox'|'all'='all'){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(today))return;
 const date=new Date(today+'T00:00:00Z'),stamp=()=>date.toISOString().slice(0,10);
 if(!Number.isFinite(date.getTime())||stamp()!==today)return;
 date.setUTCDate(date.getUTCDate()-1);
 const after=stamp().replaceAll('-','/');
 date.setUTCDate(date.getUTCDate()+3);
 return (mailbox==='inbox'?'in:inbox ':'')+'after:'+after+' before:'+stamp().replaceAll('-','/');
}

export type GmailSearchPhase='capture'|'dispatch'|'verify'|'account'|'release';
export type GmailSearchStatus='ready'|'dispatched'|'pending'|'verified'|'unavailable';

/** Only the unique Gmail mailbox search form may be used. An in-memory
 * binding cannot survive side-panel retries or document replacement. Nothing
 * here is passed to a model, diagnostics, or durable task history. */
export function gmailApplicationNativeSearch(source:string,query:string,nonce:string,phase:GmailSearchPhase):GmailSearchStatus{
 if(location.origin!=='https://mail.google.com'||!/^(?:in:inbox )?after:\d{4}\/\d{2}\/\d{2} before:\d{4}\/\d{2}\/\d{2}$/.test(query)||
    !/^[a-f\d-]{36}$/i.test(nonce)||!/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#(?:inbox|all)$/.test(source))return 'unavailable';
 const from=new URL(source);
 if(query.startsWith('in:inbox ')!==(from.hash==='#inbox'))return 'unavailable';
 if(location.pathname!==from.pathname||location.search||document.visibilityState!=='visible'||
    document.querySelector('dialog[open],[aria-modal="true"]'))return 'unavailable';
 const visible=(node:Element)=>{
  const box=node.getBoundingClientRect();
  return !!box.width&&!!box.height&&getComputedStyle(node).visibility==='visible'&&
   !node.closest('[hidden],[inert],[aria-hidden="true"],dialog,[role="dialog"]');
 };
 type Proof={nonce:string;source:string;query:string;form:HTMLFormElement;input:HTMLInputElement;submit:HTMLButtonElement;
  accountLabel:string;action:string;oldRows:Set<Element>;oldStatuses:Set<Element>;originalResult:string;candidate?:{main:Element;rows:Element[];value:string};sent:boolean;verified?:boolean};
 const state=globalThis as typeof globalThis&{__browserAssistantGmailSearch?:Proof};
 if(phase==='release'){
  if(state.__browserAssistantGmailSearch?.nonce===nonce)delete state.__browserAssistantGmailSearch;
  return 'unavailable';
 }
 // The numeric Gmail slot can be reused. Also require a unique rendered
 // Google account control associated with this exact document and keep its
 // label only inside the isolated-world proof.
 const accounts=[...document.querySelectorAll('a[aria-label^="Google Account:"],button[aria-label^="Google Account:"]')].filter(visible);
 const accountLabel=accounts[0]?.getAttribute('aria-label');
 if(accounts.length!==1||!accountLabel||accountLabel.length>240||!/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(accountLabel))return 'unavailable';
 if(phase==='account'){
  const proof=state.__browserAssistantGmailSearch;
  return proof?.verified&&proof.nonce===nonce&&proof.source===source&&proof.query===query&&proof.accountLabel===accountLabel?
   'verified':'unavailable';
 }
 const forms=[...document.querySelectorAll<HTMLFormElement>('form[role="search"]')].filter(visible);
 if(forms.length!==1)return 'unavailable';
 const form=forms[0],controls=[...form.elements];
 const inputs=controls.filter(el=>el instanceof HTMLInputElement);
 const submitters=controls.filter(el=>el instanceof HTMLButtonElement&&el.type==='submit');
 const input=inputs[0],submit=submitters[0];
 if(controls.length>12||inputs.length!==1||submitters.length!==1||!(input instanceof HTMLInputElement)||
    !(submit instanceof HTMLButtonElement)||!visible(input)||!visible(submit)||input.name!=='q'||
    !['text','search'].includes(input.type)||input.getAttribute('aria-label')!=='Search mail'||
    submit.getAttribute('aria-label')!=='Search mail'||submit.name||input.readOnly||input.matches(':disabled')||submit.matches(':disabled')||
    input.form!==form||submit.form!==form||form.target||form.method!=='get'||
    controls.some(el=>el!==input&&el!==submit&&!(el instanceof HTMLButtonElement&&el.type==='button'))||
    [...submit.attributes].some(a=>a.name.startsWith('form'))||
    input.maxLength>=0&&query.length>input.maxLength)return 'unavailable';
 let action:URL;try{action=new URL(form.getAttribute('action')||source,source)}catch{return 'unavailable'}
 if(action.origin!==from.origin||action.pathname!==from.pathname||action.search||
    action.hash&&action.hash!==from.hash)return 'unavailable';
 const mains=[...document.querySelectorAll('main,[role="main"]')].filter(visible);
 if(mains.length!==1)return 'pending';
 const main=mains[0];
 const allRows=[...main.querySelectorAll('tr.zA,[role="row"]')].filter(node=>visible(node)&&
  !!node.querySelector('.bog,.y6 span,[data-thread-subject]'));
 const statuses=[...main.querySelectorAll('[role="status"]')].filter(visible);
 const renderedValue=(nodes:Element[])=>JSON.stringify(nodes.map(node=>[(node.textContent??'').slice(0,300),
  node.getAttribute('data-thread-id'),node.querySelector('a[href]')?.getAttribute('href')]));
 if(allRows.length>150||statuses.length>20)return 'unavailable';
 const busy=main.closest('[aria-busy="true"]')||[...main.querySelectorAll('[aria-busy="true"]')].some(visible);
 if(phase==='capture'){
  if(location.href!==source||input.value||busy||!allRows.length)return 'unavailable';
  state.__browserAssistantGmailSearch={nonce,source,query,form,input,submit,accountLabel,action:action.href,oldRows:new Set(allRows),oldStatuses:new Set(statuses),
   originalResult:renderedValue(allRows),sent:false};
  return 'ready';
 }
 const proof=state.__browserAssistantGmailSearch;
 if(!proof||proof.nonce!==nonce||proof.source!==source||proof.query!==query||proof.form!==form||
    proof.input!==input||proof.submit!==submit||proof.accountLabel!==accountLabel||proof.action!==action.href)return 'unavailable';
 if(phase==='dispatch'){
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  const bounds=submit.getBoundingClientRect(),hit=document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2);
  if(location.href!==source||!set||!hit||!submit.contains(hit)||proof.sent||input.value||busy||allRows.length!==proof.oldRows.size||
     allRows.some(row=>!proof.oldRows.has(row))||renderedValue(allRows)!==proof.originalResult)return 'unavailable';
  proof.sent=true;
  set.call(input,query);
  // No second input/change/keyboard event; the one reviewed native submit
  // is the only interaction capable of executing this search.
  HTMLElement.prototype.click.call(submit);
  return 'dispatched';
 }
 if(!proof.sent||input.value!==query)return 'unavailable';
 let echo:string;
 try{
  const match=/^#search\/([^/]+)$/.exec(location.hash);
  if(!match){proof.candidate=undefined;return 'pending'}
  echo=decodeURIComponent(match[1].replaceAll('+',' '));
 }catch{return 'unavailable'}
 if(echo!==query)return 'unavailable';
 const empty=statuses.filter(node=>/^No messages match your search[.!]?$/i.test(node.textContent?.trim()??''));
 if(busy||allRows.some(row=>proof.oldRows.has(row))||empty.some(node=>proof.oldStatuses.has(node))||
    (allRows.length===0?empty.length!==1:empty.length!==0)){
  proof.candidate=undefined;return 'pending';
 }
 // Independently repeat the same query-scoped rendered result identity and
 // contents: navigation/updated input alone do not prove new Gmail results.
 const nodes=allRows.length?allRows:empty;
 const value=renderedValue(nodes);
 if(value===proof.originalResult){proof.candidate=undefined;return 'pending'}
 const last=proof.candidate;
 proof.candidate={main,rows:nodes,value};
 const stable=last?.main===main&&last.value===value&&last.rows.length===nodes.length&&last.rows.every((node,i)=>node===nodes[i]);
 if(stable)proof.verified=true;
 return stable?'verified':'pending';
}
