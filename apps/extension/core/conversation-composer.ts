import {semanticPage,verifyDraft} from './agent/semantic-page';
import {captureResponseEvidence} from './agent/response-evidence';
import {captureStableResponseMetrics,evaluateResponseCriteria,responseCriteria} from './agent/response-criteria';
import {boundScript} from './conversation-collections';
import {readSnapshot,type PageSnapshot} from './conversation-perception';

type Baseline=NonNullable<ReturnType<typeof captureResponseEvidence>>;
type Draft={bound:PageSnapshot;text:string;goal:string;id:string;element:string;state:'draft'|'sending'|'sent'|'uncertain';baseline?:Baseline;submitted?:Baseline};
export const aiComposerSite=(url:string)=>['https://chatgpt.com','https://claude.ai'].includes(new URL(url).origin);
export class ConversationComposer{
 private draft?:Draft;
 reset(){this.draft=undefined}
 async prepare(bound:PageSnapshot,text:string,goal:string,approve:()=>Promise<boolean>,signal:AbortSignal){
  if(!aiComposerSite(bound.url))throw Error('Select a supported AI composer site.');
  if(this.draft?.state==='sending'||this.draft?.state==='uncertain')throw Error('The earlier send is unresolved. Verify it before another draft.');
  const id=crypto.randomUUID(),obs=await boundScript(bound,semanticPage,[bound.url,{kind:'observe',id,preferEditor:true}],signal);
  if(obs?.kind!=='observation')throw Error('Could not inspect the composer.');
  const fields=obs.elements.filter(el=>el.kind==='editable'&&el.purpose==='composer');
  if(fields.length!==1)throw Error('A unique supported composer was not found.');
  const element=fields[0].id;
  if(!await approve())return {status:'blocked' as const,text:'Draft declined.'};
  signal.throwIfAborted();
  this.draft=undefined;
  const result=await boundScript(bound,semanticPage,[bound.url,{kind:'draft',id,element,text}],signal);
  if(result?.kind!=='changed')return {status:result?.kind==='uncertain'?'uncertain' as const:'stale' as const,text:'The editor was occupied, replaced, or could not accept the approved prompt. Check it manually.'};
  if(!await boundScript(bound,verifyDraft,[bound.url,id,element,text],signal))return {status:'uncertain' as const,text:'Draft write was not independently verified. Check the editor; do not overwrite it.'};
  this.draft={bound,text,goal,id,element,state:'draft'};
  return {status:'ok' as const,text:'Exact prompt draft verified. It has not been sent.'};
 }
 async submit(bound:PageSnapshot,approve:(text:string)=>Promise<boolean>,signal:AbortSignal){
  const record=this.draft;
  if(!record||record.state!=='draft'||record.bound.tabId!==bound.tabId||record.bound.documentId!==bound.documentId||record.bound.url!==bound.url)throw Error('No matching unsent verified draft is available.');
  const verify=()=>boundScript(bound,semanticPage,[bound.url,{kind:'verify_existing_draft',id:record.id,element:record.element,text:record.text}],signal);
  if((await verify())?.kind!=='verified')return {status:'stale' as const,text:'The original draft changed. Nothing was submitted.'};
  if(!await approve(record.text))return {status:'blocked' as const,text:'Send declined.'};
  if((await verify())?.kind!=='verified')return {status:'stale' as const,text:'The original editor or text changed during review. Nothing was submitted.'};
  const baseline=await boundScript(bound,captureResponseEvidence,[bound.url,record.text],signal);
  if(!baseline||baseline.busy)return {status:'blocked' as const,text:'No reliable idle transcript baseline. Nothing was submitted.'};
  const id=crypto.randomUUID(),obs=await boundScript(bound,semanticPage,[bound.url,{kind:'observe',id,draftText:record.text,allowSend:true,preferEditor:true}],signal);
  if(obs?.kind!=='observation')throw Error('No verified send control.');
  const send=obs.elements.filter(el=>el.purpose==='send');
  if(send.length!==1)throw Error('No unique verified send control.');
  signal.throwIfAborted();record.state='sending';record.baseline=baseline;
  try{
   const result=await boundScript(bound,semanticPage,[bound.url,{kind:'send',id,element:send[0].id,text:record.text}],signal);
   if(result?.kind!=='changed'){record.state='uncertain';return {status:'uncertain' as const,text:'Send was not confirmed. Verify the transcript; do not retry.'}}
   record.state='sent';
   return {status:'ok' as const,text:'One reviewed send was dispatched. Verify the associated new response before claiming success.'};
  }catch(e){record.state='uncertain';throw e}
 }
 async verify(tabId:number,signal:AbortSignal){
  const record=this.draft;
  if(!record||record.state==='draft'||!record.baseline||record.bound.tabId!==tabId)throw Error('No prior reviewed send to reconcile.');
  const baseline=record.baseline,criteria=responseCriteria(record.goal,record.text);
  let last:Baseline|undefined;
  for(let i=0;i<30;i++){
   signal.throwIfAborted();
   const current=await readSnapshot(tabId);
   // Only same origin/document: an identical old conversation on another
   // document is not proof of this dispatch.
   if(current.documentId!==record.bound.documentId||new URL(current.url).origin!==new URL(record.bound.url).origin)break;
   const read=()=>boundScript(current,captureResponseEvidence,[current.url,record.text,criteria],signal);
   const proof=await read();
   if(proof&&proof.users===baseline.users+1&&proof.assistants===baseline.assistants+1&&proof.promptMatches&&proof.followingUser&&proof.userTurnKey!==baseline.userTurnKey&&proof.userTurnKey&&proof.hasContent&&proof.terminal==='complete'&&!proof.busy){
    if(last?.userTurnKey===proof.userTurnKey){
     record.submitted=proof;record.state='sent';
     const metrics=await captureStableResponseMetrics(async()=>{const next=await read();return next&&next.userTurnKey===proof.userTurnKey&&!next.busy&&next.terminal==='complete'?next:undefined},signal);
     const constraint=evaluateResponseCriteria(criteria,metrics);
     return {status:'ok' as const,text:'Exactly one fresh associated completed response verified. '+constraint.message};
    }
    last=proof;
   }else last=undefined;
   await new Promise(r=>setTimeout(r,250));
  }
  record.state='uncertain';return {status:'uncertain' as const,text:'A fresh completed response could not be verified. Check the destination; the prompt was not resent.'};
 }
}
