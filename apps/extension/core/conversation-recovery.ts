import {z} from 'zod';
import {toolCall,conversationTools,type ToolCall} from '@browser-assistant/shared';
import {readSnapshot} from './conversation-perception';
import {HISTORY_KEY} from './context/contracts';
const readNames=new Set(['observe','read_section','video_results','list_items','rank_catalog','repositories']);
const checkpoint=z.object({
 version:z.literal(1),time:z.number(),turn:z.string().uuid(),
 kind:z.enum(['pending','read','mutation','private']),
 tab:z.number().int().nonnegative().optional(),document:z.string().max(200).optional(),
 call:toolCall.optional(),
}).strict();
type Checkpoint=z.infer<typeof checkpoint>;
export const resumeRequest=(text:string)=>/^(?:(?:please|can you|could you)\s+)*(?:resume|continue|retry|recover) (?:the |my |that )?(?:interrupted|unfinished|failed|previous|last) (?:read|task|operation|step|conversation)[.!?]*$/i.test(text.trim());
/** Only metadata and bounded read arguments are stored. Neither prompts,
 * page content, images, private text, nor mutating tool arguments are saved.
 * A storage loss or a replaced document cannot authorize an execution. */
export class ConversationRecovery{
 private readonly key:string;
 constructor(private readonly windowId:number){this.key='assistant.conversation.recovery.v1.'+windowId}
 async load(){
  try{
   const raw=(await browser.storage.session.get(this.key))[this.key]??((await browser.storage.local.get(HISTORY_KEY))[HISTORY_KEY]===true?(await browser.storage.local.get(this.key))[this.key]:undefined);
   const value=checkpoint.safeParse(raw);
   if(value.success&&Date.now()-value.data.time<=30*60_000)return value.data;
  }catch{/* absent or unavailable storage is not authority */}
 }
 async write(value:Checkpoint){
  // Session storage is sufficient across MV3 worker/side-panel restarts.
  // Opted-in durable storage retains only metadata; validation still
  // forbids replay after the browser document is replaced.
  if(!browser.storage?.session)return;
  const data=checkpoint.parse(value);
  await browser.storage.session.set({[this.key]:data});
  if((await browser.storage.local.get(HISTORY_KEY))[HISTORY_KEY]===true)await browser.storage.local.set({[this.key]:data});
  else await browser.storage.local.remove(this.key);
 }
 async clear(){
  try{await Promise.all([browser.storage.session.remove(this.key),browser.storage.local.remove(this.key)])}catch{}
 }
 async markPending(turn:string,kind:'pending'|'private'='pending'){
  await this.write({version:1,time:Date.now(),turn,kind});
 }
 async markTool(turn:string,call:ToolCall,tab:number|undefined){
  if(readNames.has(call.name)&&conversationTools[call.name].safeParse(call.args).success&&tab!==undefined){
   try{
    const snap=await readSnapshot(tab);
    if((await browser.tabs.get(tab)).windowId===this.windowId){
     await this.write({version:1,time:Date.now(),turn,kind:'read',tab,document:snap.documentId,call});
     return;
    }
   }catch{/* do not save an unbound read */}
  }
  await this.write({version:1,time:Date.now(),turn,kind:'mutation'});
 }
 async readContinuation(){
  const saved=await this.load();
  if(!saved||saved.kind!=='read'||!saved.call||saved.tab===undefined||!saved.document||!readNames.has(saved.call.name)||!conversationTools[saved.call.name].safeParse(saved.call.args).success)return;
  try{
   const tab=await browser.tabs.get(saved.tab),snap=await readSnapshot(saved.tab);
   if(tab.windowId!==this.windowId||snap.documentId!==saved.document)return;
   return {tab:saved.tab,call:{...saved.call,id:crypto.randomUUID()}};
  }catch{return}
 }
}
