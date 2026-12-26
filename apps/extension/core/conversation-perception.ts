import {MAX_IMAGE_CHARS,type Observation} from '@browser-assistant/shared';
import {pageTarget,assertSiteAccess,requireWebTab} from './page-access';
import {maskCloudText} from './cloud-client';

export const PAGE_CONTEXT_KEY='assistant.conversationPageContext';
export const VISION_CONTEXT_KEY='assistant.conversationVisionContext';
type Rect={x:number;y:number;width:number;height:number};
export type PageElement={ref:string;name:string;role:string;rect:Rect;editable:boolean;destination?:string;href?:string;formDestination?:string;fingerprint:string;navigation?:boolean;searchField?:boolean;searchSubmit?:boolean;disclosure?:boolean;opensNewTab?:boolean};
type Snapshot={revision:number;url:string;title:string;body:string;viewport:{width:number;height:number;scrollX:number;scrollY:number};elements:PageElement[];sensitive:boolean;focused?:string;frames?:string[];rows?:{text:string;role:string;label?:string;unread?:string;read?:string;selected?:string;weight:string;background:string}[]};
type Command={type:'read'}|{type:'prepare';element:PageElement}|{type:'point';x:number;y:number}|{type:'click'|'type'|'verify_type';element:PageElement;text?:string}|{type:'scroll';direction:'up'|'down';pixels:number;x?:number;y?:number}|{type:'press';key:string;focus?:PageElement};
type DocResult={snapshot:Snapshot;dispatched?:boolean;verified?:boolean;reason?:string;point?:{x:number;y:number};target?:PageElement};

// This function is serialized by chrome.scripting. All state is in the isolated
// world, scoped to the current document; IDs never depend on DOM ordering.
export function inspectDocument(command:Command):DocResult{
 type State={ids:WeakMap<Element,string>;nodes:Map<string,Element>;revision:number;counter:number};
 const scope=globalThis as typeof globalThis & {__baConversationDocument?:State;__assistantPrivateForm?:boolean};
 if(!scope.__baConversationDocument){
  const state:State={ids:new WeakMap(),nodes:new Map(),revision:0,counter:0};
  new MutationObserver(()=>{state.revision++}).observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
  scope.__baConversationDocument=state;
 }
 const state=scope.__baConversationDocument;
 const sensitive=scope.__assistantPrivateForm===true||!!document.querySelector('input[type=password],input[autocomplete=password],input[autocomplete=current-password],input[autocomplete=new-password],input[autocomplete=one-time-code]');
 const clean=(s:string|null|undefined)=>String(s??'').replace(/\s+/g,' ').trim().slice(0,180);
 const describe=(el:Element):PageElement|undefined=>{
  const bounds=el.getBoundingClientRect(),style=getComputedStyle(el);
  if(!el.isConnected||!bounds.width||!bounds.height||bounds.bottom<=0||bounds.right<=0||bounds.top>=innerHeight||bounds.left>=innerWidth||
    style.visibility!=='visible'||style.display==='none'||el.closest('[inert],[aria-hidden=true]'))return;
  const tag=el.tagName.toLowerCase(),input=el instanceof HTMLInputElement?el:undefined;
  if(input&&(/^(password|hidden|file)$/i.test(input.type)||/^(?:one-time-code|current-password|new-password)$/i.test(input.autocomplete)))return;
  const editable=(el instanceof HTMLInputElement&&!['button','submit','checkbox','radio','reset','image','range','color','date','number','hidden','file'].includes(el.type))||el instanceof HTMLTextAreaElement||el instanceof HTMLElement&&el.isContentEditable;
  const role=clean(el.getAttribute('role'))||(tag==='a'?'link':tag==='button'?'button':editable?'textbox':tag);
  const labelIds=el.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
  const name=clean(el.getAttribute('aria-label')||labelIds||(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement||el instanceof HTMLSelectElement?Array.from(el.labels??[]).map(label=>label.innerText).join(' '):'')||
    el.getAttribute('placeholder')||el.getAttribute('title')||(!editable?el.textContent:'')||el.getAttribute('name')||role);
  let destination:string|undefined;
  if(el instanceof HTMLAnchorElement){
   try{const url=new URL(el.href);if(/^https?:$/.test(url.protocol))destination=url.origin+url.pathname}catch{}
  }
  const formControl=(el instanceof HTMLButtonElement||el instanceof HTMLInputElement)&&el.type==='submit'?el:undefined;
  const formDestination=formControl?.form?(formControl.hasAttribute('formaction')?formControl.formAction:formControl.form.action):undefined;
  const searchName=(v:Element)=>v.getAttribute('role')==='searchbox'||(v instanceof HTMLInputElement&&v.type==='search')||/\bsearch\b/i.test([v.getAttribute('aria-label'),v.getAttribute('placeholder'),v.getAttribute('name')].join(' '));
  const searchField=!!editable&&searchName(el)&&!sensitive;
  const form=formControl?.form;
  const searchSubmit=!!form&&form.method.toLowerCase()==='get'&&(!formControl?.hasAttribute('formmethod')||formControl.formMethod.toLowerCase()==='get')&&Array.from(form.querySelectorAll('input')).some(searchName)&&!Array.from(form.querySelectorAll('input')).some(f=>/password|email|file|tel/i.test(f.type))&&/\bsearch\b/i.test(name);

  let ref=state.ids.get(el);
  if(!ref){ref='e'+(++state.counter);state.ids.set(el,ref)}
  const disclosure=el.hasAttribute('aria-expanded')||el.hasAttribute('aria-controls')&&['tab','combobox','button'].includes(role);
  const fingerprint=JSON.stringify([tag,role,name,destination,el instanceof HTMLAnchorElement?el.href:undefined,el.getAttribute('type'),el.getAttribute('target'),el.getAttribute('disabled'),el.getAttribute('aria-disabled'),el.getAttribute('readonly'),el.getAttribute('aria-expanded'),el.getAttribute('aria-checked'),el.getAttribute('aria-pressed'),searchField,searchSubmit,el instanceof HTMLInputElement?el.checked:undefined,(el instanceof HTMLButtonElement||el instanceof HTMLInputElement)?el.formAction:undefined,(el instanceof HTMLButtonElement||el instanceof HTMLInputElement)?el.form?.action:undefined]);
  return {ref,name,role,searchField,searchSubmit,disclosure,opensNewTab:el instanceof HTMLAnchorElement&&el.target==='_blank',rect:{x:Math.round(bounds.x),y:Math.round(bounds.y),width:Math.round(bounds.width),height:Math.round(bounds.height)},editable,navigation:!!el.closest('nav,[role=navigation]'),destination,href:el instanceof HTMLAnchorElement?el.href:undefined,formDestination,fingerprint};
 };
 let dispatched=false,verified=false,reason:string|undefined,point:{x:number;y:number}|undefined,target:PageElement|undefined;
 if(command.type==='prepare'||command.type==='point'){
  if(!sensitive){
   const el=command.type==='prepare'?state.nodes.get(command.element.ref):document.elementFromPoint(command.x,command.y)?.closest('a,button,input,textarea,select,summary,[role],[tabindex],[contenteditable],[onclick]')??document.elementFromPoint(command.x,command.y);
   const item=el?describe(el):undefined;
   if(item&&el&&!el.matches(':disabled,[aria-disabled=true],[readonly]')&&(command.type==='point'||item.fingerprint===command.element.fingerprint)){
    const r=el.getBoundingClientRect();
    const x=command.type==='point'?command.x:(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=command.type==='point'?command.y:(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
    const hit=document.elementFromPoint(x,y);
    if(hit&&(hit===el||el.contains(hit))){point={x,y};target=item;verified=true}
   }
  }
  if(!verified)reason='Target is stale, covered or not reachable.';
 }else if(command.type==='click'||command.type==='type'||command.type==='verify_type'||command.type==='press'){
  const expected=command.type==='press'?command.focus:command.element;
  const el=expected?state.nodes.get(expected.ref):undefined;
  const fresh=el?describe(el):undefined;
  if(sensitive)reason='Sensitive form is not supported.';
  else if(!el||!fresh||fresh.fingerprint!==expected?.fingerprint||el.matches(':disabled,[aria-disabled=true],[readonly]'))reason='Target is stale or not available. Observe again.';
  else if(command.type==='press'){
   if(document.activeElement!==el)reason='Focused element changed; observe again.';
   else if(command.key==='Enter')reason='Enter may submit a form; click the visible reviewed submit control instead.';
   else {dispatched=true;el.dispatchEvent(new KeyboardEvent('keydown',{key:command.key,bubbles:true,cancelable:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:command.key,bubbles:true}));reason='Keyboard events dispatched; browser-native handling is not guaranteed.'}
  }else if(command.type==='click'){
   const r=el.getBoundingClientRect();
   const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
   const hit=document.elementFromPoint(x,y);
   if(!hit||!(hit===el||el.contains(hit)))reason='Target is covered or no longer reachable. Observe again.';
   else if(!(el instanceof HTMLElement))reason='Target cannot be clicked safely.';
   else{
    // Anchor destination may change between inspection and review. Fingerprint
    // uses the full href internally (see destination validation in executor).
    dispatched=true;el.click();reason='Click dispatched; verify its effect.';
   }
  }else if(command.type==='verify_type'){
   verified=fresh.editable&&(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement?el.value:el instanceof HTMLElement&&el.isContentEditable?el.textContent:undefined)===command.text;
  }else if(!fresh.editable||!(el instanceof HTMLElement))reason='Target is not an editable field.';
  else{
   const value=command.text??'';
   el.focus();
   if(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement){
    const prototype=el instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
    const setter=Object.getOwnPropertyDescriptor(prototype,'value')?.set;
    if(!setter)reason='Unable to write this field.';
    else{dispatched=true;setter.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));verified=el.value===value}
   }else if(el.isContentEditable){dispatched=true;el.textContent=value;el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));verified=el.textContent===value}
  }
 }else if(command.type==='scroll'){
  let container=document.elementFromPoint(command.x??innerWidth/2,command.y??innerHeight/2);
  while(container&&(!(container instanceof HTMLElement)||container.scrollHeight<=container.clientHeight||!/(auto|scroll)/.test(getComputedStyle(container).overflowY)))container=container.parentElement;
  const scroller=container??document.scrollingElement;const before=scroller?.scrollTop??scrollY;dispatched=true;
  if(scroller)scroller.scrollBy({top:(command.direction==='down'?1:-1)*command.pixels,behavior:'instant'});else window.scrollBy({top:(command.direction==='down'?1:-1)*command.pixels,behavior:'instant'});
  verified=(scroller?.scrollTop??scrollY)!==before;reason=verified?'Viewport moved.':'Viewport did not move.';
 }
 // Rebuild the strongly held map so removed nodes are not retained.
 state.nodes.clear();
 const elements:PageElement[]=[];
 for(const el of Array.from(document.querySelectorAll('a[href],button,input,textarea,select,summary,[role],[contenteditable=true],[tabindex],[onclick]')).slice(0,8000)){
  const item=describe(el);
  if(item){state.nodes.set(item.ref,el);elements.push(item)}
  if(elements.length>=160)break;
 }
 const rows=Array.from(document.querySelectorAll('article,li,tr,[role=row],[role=listitem],[data-unread],[data-read]')).filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&getComputedStyle(el).visibility==='visible'&&!el.closest('[hidden],[aria-hidden=true],[inert]')}).slice(0,45).map(el=>{const style=getComputedStyle(el);return {text:clean(el.textContent),role:el.getAttribute('role')??el.tagName.toLowerCase(),label:el.getAttribute('aria-label')??undefined,unread:el.getAttribute('data-unread')??undefined,read:el.getAttribute('data-read')??undefined,selected:el.getAttribute('aria-selected')??undefined,weight:style.fontWeight,background:style.backgroundColor}});
 const focused=document.activeElement;
 if(focused&&!elements.some(item=>state.nodes.get(item.ref)===focused)){
  const item=describe(focused);if(item){state.nodes.set(item.ref,focused);elements.push(item)}
 }
 return {snapshot:{revision:state.revision,url:location.href,title:document.title,body:(document.body?.innerText??'').slice(0,18000),
  viewport:{width:innerWidth,height:innerHeight,scrollX,scrollY},elements,sensitive,rows,frames:Array.from(document.querySelectorAll('iframe[src],frame[src]')).flatMap(el=>{try{const frame=el as HTMLIFrameElement;let url=frame.src;try{url=frame.contentWindow?.location.href??url}catch{}return /^https?:/.test(url)?[url]:[]}catch{return []}}),focused:focused?state.ids.get(focused):undefined},dispatched,verified,reason,point,target};
}

export type PageSnapshot=Snapshot&{id:string;tabId:number;documentId:string};
export async function allowedConversationTab(tabId:number){
 const tab=await browser.tabs.get(tabId);
 const {url}=requireWebTab(tab,true);
 await assertSiteAccess(url);
 if(tab.incognito||tab.pendingUrl)throw new Error('This surface is unavailable to the cloud conversation agent.');
 const prefs=await browser.storage.local.get(PAGE_CONTEXT_KEY);
 if(prefs[PAGE_CONTEXT_KEY]!==true)throw new Error('Enable page context in Website access first.');
 if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw new Error('Grant persistent website access in Website access first.');
 return tab;
}
async function readDocument(tabId:number,command:Command,expected?:PageSnapshot,signal?:AbortSignal){
 const tab=await allowedConversationTab(tabId);
 const target=await pageTarget({tabId,...(expected?{documentIds:[expected.documentId]}:{})});
 if(expected&&tab.url!==expected.url)throw new Error('Page changed. Observe again.');
 signal?.throwIfAborted();
 const [result]=await browser.scripting.executeScript({target,func:inspectDocument,args:[command]});
 if(!result?.documentId||!result.result)throw new Error('Could not inspect this document.');
 return {result:result.result,documentId:result.documentId};
}
export async function readSnapshot(tabId:number):Promise<PageSnapshot>{
 const {result,documentId}=await readDocument(tabId,{type:'read'});
 const tab=await allowedConversationTab(tabId);
 if(tab.url!==result.snapshot.url||result.snapshot.sensitive)throw new Error('The page changed or contains a sensitive form.');
 return {...result.snapshot,id:crypto.randomUUID(),tabId,documentId};
}
export function privateNavigationSurface(raw:string){
 try{return /(?:^|\/)(?:messages|notifications|chat|chats|direct-messages|dm)(?:\/|$)/i.test(new URL(raw).pathname)}catch{return true}
}
export function describeSnapshot(snapshot:PageSnapshot):Observation{
 const url=new URL(snapshot.url);
 const projection={snapshot:snapshot.id,tab:snapshot.tabId,url:url.origin+maskCloudText(url.pathname).slice(0,800),title:maskCloudText(snapshot.title).slice(0,300),revision:snapshot.revision,viewport:snapshot.viewport,focused:snapshot.focused,
  elements:snapshot.elements.map(({fingerprint,href,formDestination,...element})=>({...element,role:element.role.slice(0,80),name:maskCloudText(element.name),destination:element.destination?.slice(0,600)})),rows:snapshot.rows?.map(row=>({...row,text:maskCloudText(row.text),label:row.label?maskCloudText(row.label):undefined})),body:maskCloudText(snapshot.body).slice(0,14000)};
 // Keep the contract valid even in large/hostile documents. Drop low-priority
 // trailing elements instead of truncating a serialized JSON object.
 let text=JSON.stringify(projection);
 while(text.length>34000&&projection.elements.length){projection.elements.pop();text=JSON.stringify(projection)}
 while(text.length>34000&&projection.rows?.length){projection.rows.pop();text=JSON.stringify(projection)}
 return {text};
}
export async function performDocument(snapshot:PageSnapshot,command:Command,signal?:AbortSignal):Promise<DocResult>{
 if(!['click','type','scroll','press'].includes(command.type))return (await readDocument(snapshot.tabId,command,snapshot,signal)).result;
 const api=debuggerApi(),target={tabId:snapshot.tabId};
 if(!api)return (await readDocument(snapshot.tabId,command,snapshot,signal)).result;
 let attached=false,dispatched=false;
 try{
  await api.attach(target,'1.3');attached=true;
  // Attach can resize the viewport; resolve the exact DOM reference again.
  const current=await readSnapshot(snapshot.tabId);
  if(current.documentId!==snapshot.documentId||current.url!==snapshot.url)return {snapshot:current,dispatched:false,reason:'Page changed before native input.'};
  const cmd=async(method:string,params:object)=>{signal?.throwIfAborted();dispatched=true;return api.sendCommand(target,method,params)};
  if(command.type==='click'||command.type==='type'){
   const prepared=(await readDocument(snapshot.tabId,{type:'prepare',element:command.element},current,signal)).result;
   if(!prepared.verified||!prepared.point)return {...prepared,dispatched:false};
   const {x,y}=prepared.point;
   await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
   await cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
   await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
   if(command.type==='type'){
    const focus=await readSnapshot(snapshot.tabId);
    if(focus.documentId!==snapshot.documentId||focus.focused!==command.element.ref)return {snapshot:focus,dispatched:true,verified:false,reason:'Native focus changed; text was not entered.'};
    await cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2,commands:['selectAll']});
    await cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
    await cmd('Input.insertText',{text:command.text??''});
    const typed=await readSnapshot(snapshot.tabId),field=typed.elements.find(e=>e.ref===command.element.ref&&e.editable);
    if(!field||typed.documentId!==snapshot.documentId)return {snapshot:typed,dispatched:true,verified:false,reason:'Field changed after input.'};
    const checked=(await readDocument(snapshot.tabId,{type:'verify_type',element:field,text:command.text},typed,signal)).result;
    return {...checked,dispatched:true};
   }
  }else if(command.type==='scroll'){
   await cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:command.x??current.viewport.width/2,y:command.y??current.viewport.height/2,deltaX:0,deltaY:command.pixels*(command.direction==='down'?1:-1)});
  }else if(command.type==='press'){
   if(command.focus?.ref!==current.focused)return {snapshot:current,dispatched:false,reason:'Focused element changed.'};
   const codes:Record<string,number>={Enter:13,Escape:27,Tab:9,ArrowDown:40,ArrowUp:38,PageUp:33,PageDown:34,Home:36,End:35};
   await cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:command.key,code:command.key,windowsVirtualKeyCode:codes[command.key]});
   await cmd('Input.dispatchKeyEvent',{type:'keyUp',key:command.key,code:command.key,windowsVirtualKeyCode:codes[command.key]});
  }
  return {snapshot:current,dispatched,reason:'Native browser input dispatched; verify effect.'};
 }catch(error){
  if(dispatched)throw error; // An uncertain native action is never replayed by JS.
  signal?.throwIfAborted();
  return (await readDocument(snapshot.tabId,command,snapshot,signal)).result;
 }finally{if(attached)await api.detach(target).catch(()=>{})}
}
export async function pointTarget(snapshot:PageSnapshot,x:number,y:number,signal?:AbortSignal){
 return (await readDocument(snapshot.tabId,{type:'point',x,y},snapshot,signal)).result;
}
export async function nativePointer(snapshot:PageSnapshot,x:number,y:number,expected:PageElement,signal?:AbortSignal){
 const api=debuggerApi();if(!api)throw Error('Native input unavailable. Use a DOM reference.');
 const target={tabId:snapshot.tabId};await api.attach(target,'1.3');
 try{
  const fresh=await readSnapshot(snapshot.tabId);
  if((await browser.storage.local.get(VISION_CONTEXT_KEY))[VISION_CONTEXT_KEY]!==true)return false;
  if(!sameVisiblePage(snapshot,fresh))return false;
  for(const frame of fresh.frames??[])try{await assertSiteAccess(frame)}catch{return false}
  const point=await pointTarget(fresh,x,y,signal);
  if(!point.verified||point.target?.fingerprint!==expected.fingerprint)return false;
  signal?.throwIfAborted();
  await api.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  await api.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await api.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
  return true;
 }finally{await api.detach(target).catch(()=>{})}
}
type DebuggerApi={attach(target:{tabId:number},version:string):Promise<void>;detach(target:{tabId:number}):Promise<void>;sendCommand(target:{tabId:number},method:string,params?:object):Promise<unknown>};
const debuggerApi=()=> (globalThis as unknown as {chrome?:{debugger?:DebuggerApi}}).chrome?.debugger;
export function sameVisiblePage(before:PageSnapshot,after:PageSnapshot){
 return before.documentId===after.documentId&&before.url===after.url&&before.viewport.scrollX===after.viewport.scrollX&&before.viewport.scrollY===after.viewport.scrollY&&before.viewport.width===after.viewport.width&&before.viewport.height===after.viewport.height&&JSON.stringify(before.elements.map(e=>[e.ref,e.rect,e.fingerprint]))===JSON.stringify(after.elements.map(e=>[e.ref,e.rect,e.fingerprint]));
}
export async function captureContext(snapshot:PageSnapshot,region?:Rect):Promise<Observation>{
 let base=describeSnapshot(snapshot);
 const settings=await browser.storage.local.get(VISION_CONTEXT_KEY);
 if(settings[VISION_CONTEXT_KEY]!==true)return {text:base.text+'\nVision is disabled in Website access.'};
 const fresh=await readSnapshot(snapshot.tabId);
 for(const frame of fresh.frames??[])try{await assertSiteAccess(frame)}catch{return {text:base.text+'\nScreenshot unavailable because an embedded frame is blocked.'}}
 if(snapshot.documentId!==fresh.documentId||snapshot.url!==fresh.url)return {text:base.text+'\nPage changed before capture. Observe again.'};
 Object.assign(snapshot,fresh,{id:snapshot.id});base=describeSnapshot(snapshot);
 const api=debuggerApi();
 if(!api)return {text:base.text+'\nDebugger capture unavailable.'};
 const target={tabId:snapshot.tabId};
 let attached=false;
 try{
  await api.attach(target,'1.3');attached=true;
  // Chrome's debugger banner can change viewport geometry on attach. Bind
  // the image to the post-attach DOM, retaining the same task snapshot ID.
  const attachedSnapshot=await readSnapshot(snapshot.tabId);
  if(attachedSnapshot.documentId!==snapshot.documentId||attachedSnapshot.url!==snapshot.url)return {text:base.text+'\nCapture discarded because the page changed during debugger attachment.'};
  Object.assign(snapshot,attachedSnapshot,{id:snapshot.id});
  base=describeSnapshot(snapshot);
  if(region&&(region.x+region.width>snapshot.viewport.width||region.y+region.height>snapshot.viewport.height))return {text:base.text+'\nRequested region is outside the viewport.'};
  // A CDP clip can cause an inactive renderer to resize its viewport.
  // Capture the full selected viewport and crop in the worker, without
  // changing renderer metrics or activating the selected tab.
  let result:{data?:string}|undefined,ax='';
  for(let attempt=0;attempt<2;attempt++){
   if(region&&(region.x+region.width>snapshot.viewport.width||region.y+region.height>snapshot.viewport.height))return {text:base.text+'\nRequested region is outside the viewport.'};
   result=await api.sendCommand(target,'Page.captureScreenshot',{format:'jpeg',quality:65,fromSurface:true,captureBeyondViewport:false}) as {data?:string};
   let treeText='';
   try{
    const tree=await api.sendCommand(target,'Accessibility.getFullAXTree',{depth:7}) as {nodes?:{ignored?:boolean;role?:{value?:unknown};name?:{value?:unknown}}[]};
    treeText=JSON.stringify((tree.nodes??[]).filter(n=>!n.ignored).slice(0,120).map(n=>({role:String(n.role?.value??'').slice(0,80),name:String(n.name?.value??'').slice(0,180)}))).slice(0,5000);
   }catch{/* DOM and screenshot remain useful. */}
   const after=await readSnapshot(snapshot.tabId),latest=await browser.storage.local.get(VISION_CONTEXT_KEY);
   for(const frame of after.frames??[])try{await assertSiteAccess(frame)}catch{return {text:base.text+'\nScreenshot discarded because an embedded frame is blocked.'}}
   if(latest[VISION_CONTEXT_KEY]!==true||after.documentId!==snapshot.documentId||after.url!==snapshot.url)
    return {text:base.text+'\nCapture discarded because the page or permission changed.'};
   if(sameVisiblePage(snapshot,after)){ax=treeText;Object.assign(snapshot,after,{id:snapshot.id});base=describeSnapshot(snapshot);break}
   // Retry once against fresh DOM/geometry, not stale coordinates.
   if(attempt===1)return {text:base.text+'\nCapture discarded because viewport or element geometry did not settle.'};
   Object.assign(snapshot,after,{id:snapshot.id});base=describeSnapshot(snapshot);result=undefined;
  }
  if(region&&result?.data){
   if(!globalThis.OffscreenCanvas)throw new Error('Crop unavailable');
   const bitmap=await createImageBitmap(await (await fetch('data:image/jpeg;base64,'+result.data)).blob());
   try{
    const sx=bitmap.width/snapshot.viewport.width,sy=bitmap.height/snapshot.viewport.height;
    const canvas=new OffscreenCanvas(region.width,region.height),ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('Crop unavailable');
    ctx.drawImage(bitmap,region.x*sx,region.y*sy,region.width*sx,region.height*sy,0,0,region.width,region.height);
    const bytes=new Uint8Array(await (await canvas.convertToBlob({type:'image/jpeg',quality:.65})).arrayBuffer());
    let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    result={data:btoa(binary)};
   }finally{bitmap.close()}
  }
  const permission=await browser.storage.local.get(VISION_CONTEXT_KEY);
  if(permission[VISION_CONTEXT_KEY]!==true)return {text:base.text+'\nCapture discarded because permission changed.'};
  const image=result?.data?'data:image/jpeg;base64,'+result.data:undefined;
  if(!image||image.length>MAX_IMAGE_CHARS)return {text:base.text+'\nScreenshot exceeded the capture limit or was unavailable.'};
  return {text:(base.text+'\nAccessibility tree (untrusted): '+maskCloudText(ax).slice(0,4000)+(region?'\nScreenshot region: '+JSON.stringify(region):'')).slice(0,36000),image};
 }catch{return {text:base.text+'\nScreenshot unavailable (debugger may be busy or capture disabled).'}}
 finally{if(attached)await api.detach(target).catch(()=>{})}
}
