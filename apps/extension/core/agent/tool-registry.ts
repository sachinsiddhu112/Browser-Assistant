import {agentActionKinds,agentToolInputSchema,parseAgentDecision,type AgentDecision,type AgentContext} from '@browser-assistant/shared';
import {z} from 'zod';
import type {Diagnostic,InferenceReason} from './diagnostics';
import type {BoundObjective} from './objective-authority';
import type {CapabilityRequirement} from './capabilities';
import type {ChatNote} from '../working-chat';

export type Action=Exclude<AgentDecision,{kind:'ask'|'finish'}>;
export type NavigationCorrection={status:'verified'|'blocked'|'uncertain';message:string;observationId?:string};
export type ToolOutcome={code?:Diagnostic['code'];status:'verified'|'stale'|'uncertain'|'blocked';summary:string;
 privateResult?:string;finalResult?:string;browserTabId?:number;contextualTargetVerified?:true;
 correctNavigation?(signal:AbortSignal):Promise<NavigationCorrection>;
 handoff?:true;question?:string;mailQuestion?:{page:NonNullable<ChatNote['page']>;mail:NonNullable<ChatNote['mail']>}};
export type ToolHandlers={[K in Action['kind']]:(decision:Extract<Action,{kind:K}>)=>Promise<ToolOutcome>};
const outputSchema=z.object({
 status:z.enum(['verified','stale','uncertain','blocked']),summary:z.string(),
 browserTabId:z.number().int().nonnegative().optional(),contextualTargetVerified:z.literal(true).optional(),
 privateResult:z.string().optional(),finalResult:z.string().optional(),question:z.string().optional(),handoff:z.literal(true).optional(),
}).passthrough();
type ToolDescription={description:string;effect:'read'|'local-change'|'navigation'|'external-write'|'handoff';retry:'read-only'|'pre-dispatch'|'none'};
const descriptions={
 resolve:{description:'Resolve a grounded website name',effect:'navigation',retry:'pre-dispatch'},
 resolve_site:{description:'Resolve and review a grounded website destination',effect:'navigation',retry:'pre-dispatch'},
 navigate:{description:'Open a locally bound website candidate',effect:'navigation',retry:'pre-dispatch'},
 draft:{description:'Enter approved text in an observed editor',effect:'local-change',retry:'pre-dispatch'},
 send_prompt:{description:'Submit an approved existing prompt once',effect:'external-write',retry:'read-only'},
 select_option:{description:'Select a reviewed option in an observed control',effect:'local-change',retry:'none'},
 search:{description:'Run a grounded public web search',effect:'navigation',retry:'none'},
 tab:{description:'Perform the next authorized tab operation',effect:'local-change',retry:'none'},
 wait:{description:'Wait briefly for a fresh observation',effect:'read',retry:'read-only'},
 youtube_play:{description:'Hand off reviewed named-video playback',effect:'handoff',retry:'none'},
 application_lookup:{description:'Prepare a job application for review',effect:'handoff',retry:'none'},
 research:{description:'Hand off grounded public research',effect:'handoff',retry:'none'},
 mail_preview:{description:'Read bounded mailbox previews locally',effect:'read',retry:'read-only'},
 mail_next:{description:'Read the next authorized mailbox page locally',effect:'navigation',retry:'none'},
 mail_find:{description:'Find matching mailbox rows locally',effect:'read',retry:'read-only'},
 resolve_item:{description:'Bind a grounded observed item reference',effect:'read',retry:'read-only'},
 play_media:{description:'Play an independently bound reviewed video',effect:'local-change',retry:'read-only'},
 youtube_search:{description:'Run a grounded YouTube search',effect:'navigation',retry:'none'},
 open_link:{description:'Open a locally bound reviewed observed link',effect:'navigation',retry:'pre-dispatch'},
 expand:{description:'Expand an observed reviewed disclosure',effect:'local-change',retry:'none'},
 scroll:{description:'Move the current observed page',effect:'local-change',retry:'none'},
} as const satisfies Record<Action['kind'],ToolDescription>;
type Entry=ToolDescription&{
 inputSchema:ReturnType<typeof agentToolInputSchema>;outputSchema:typeof outputSchema;
 authorize(action:Action,eligible:readonly AgentDecision['kind'][]):Action;
 execute(action:Action):Promise<ToolOutcome>;
 verify(outcome:ToolOutcome):ToolOutcome;
};
export type ExecutionReadiness=
 | {kind:'ready';decision:AgentDecision}
 | {kind:'needs_observation';message:string}
 | {kind:'needs_semantic_inference';reason:InferenceReason}
 | {kind:'blocked';message:string};
type ExecutionFrame={
 context:AgentContext;requirement?:CapabilityRequirement;objective?:BoundObjective;
 tab?:Extract<Action,{kind:'tab'}>['operation'];search?:{engine:'google'|'youtube';query:string;placement:'new'|'current'};
 sectionCandidate?:string;composer?:{literal?:string;verifiedDraft:boolean};
 localDecision?():AgentDecision|undefined|Promise<AgentDecision|undefined>;
};
/** A browser effect may still require user review inside its registered
 * handler. A ready decision is not an approval or a dispatch receipt. */
function composerReadiness(frame:ExecutionFrame):ExecutionReadiness|undefined{
 const {context,composer,requirement}=frame;
 if(!composer||requirement!=='draft'&&requirement!=='send_prompt')return;
 const send=requirement==='send_prompt';
 if(!send&&composer.literal===undefined)return;
 if(send&&(!composer.verifiedDraft||!context.draftPending))
  return {kind:'blocked',message:'The exact approved draft is not verified. Nothing was sent.'};
 const candidates=context.observation.elements.filter(e=>send?e.kind==='button'&&e.purpose==='send':
  e.kind==='editable'&&e.purpose==='composer');
 if(candidates.length!==1||!context.taskState?.availableActions.includes(requirement)||send&&!context.observation.canSend)
  return {kind:'needs_observation',message:send?'The verified composer’s unique send control is not ready. Nothing was sent.':
   'A unique eligible composer could not be verified. Nothing was entered.'};
 const target={observation:context.observation.id,element:candidates[0].id};
 return {kind:'ready',decision:send?{kind:'send_prompt',...target}:{kind:'draft',...target,text:composer.literal!}};
}
/** Used by the real unified loop. Handlers retain provenance, review, access
 * checks and physical verification. Structural verification is not browser evidence. */
export class ExecutableToolRegistry{
 private readonly entries=new Map<Action['kind'],Entry>();
 constructor(handlers:ToolHandlers){
  for(const kind of agentActionKinds){
   if(kind==='ask'||kind==='finish')continue;
   const handler=handlers[kind] as (action:Action)=>Promise<ToolOutcome>;
   if(typeof handler!=='function')throw Error('Missing registered browser tool: '+kind);
   this.entries.set(kind,{
    ...descriptions[kind],inputSchema:agentToolInputSchema(kind),outputSchema,
    authorize(action,eligible){
     const parsed=parseAgentDecision({decision:action});
     if(parsed.kind!==kind||!eligible.includes(kind))throw Error('Tool is not eligible for this objective.');
     return parsed as Action;
    },
    execute:handler,
    verify(outcome){
     if(!outputSchema.safeParse(outcome).success)return {status:'uncertain',summary:'The tool result could not be verified. It was not repeated.'};
     return outcome;
    },
   });
  }
 }
 async schedule(frame:ExecutionFrame):Promise<ExecutionReadiness>{
  const {context,requirement,objective}=frame;
  const ready=(decision:AgentDecision):ExecutionReadiness=>({kind:'ready',decision});
  if(frame.sectionCandidate)return ready({kind:'navigate',candidate:frame.sectionCandidate});
  if(requirement==='tab'&&frame.tab)return ready({kind:'tab',operation:frame.tab});
  if(requirement==='catalog_search'&&frame.search)return ready({
   kind:frame.search.engine==='youtube'?'youtube_search':'search',text:frame.search.query,placement:frame.search.placement,
  });
  if(requirement==='navigate'&&objective?.target&&context.candidates.some(c=>c.id===objective.target)&&
     context.taskState?.availableActions.includes('navigate'))return ready({kind:'navigate',candidate:objective.target});
  const composed=composerReadiness(frame);
  if(composed)return composed;
  const local=await frame.localDecision?.();
  if(local)return ready(local);
  if(objective){
   if(objective.authority.kind==='reviewed_search_item')return {kind:'needs_semantic_inference',reason:'semantic_reference_resolution'};
   if(objective.authority.kind==='draft'&&requirement==='draft')return {kind:'needs_semantic_inference',reason:'draft_generation'};
   return {kind:'blocked',message:'The verified inputs for this objective are not ready. No unsupported action ran.'};
  }
  return {kind:'needs_semantic_inference',reason:context.recovery?'bounded_replanning':
   requirement==='draft'?'draft_generation':requirement==='navigate'?'semantic_destination_resolution':'legacy_semantic_step'};
 }
 prepare(action:Action,eligible:readonly AgentDecision['kind'][]){
  const entry=this.entries.get(action.kind);
  if(!entry)throw Error('Unsupported browser tool.');
  const bound=entry.authorize(action,eligible);
  let dispatched=false;
  return {execute:async()=>{
   if(dispatched)throw Error('This tool invocation was already dispatched.');
   dispatched=true;
   return entry.verify(await entry.execute(bound));
  }};
 }
 describe(eligible:readonly AgentDecision['kind'][]){
  return [...this.entries].filter(([kind])=>eligible.includes(kind)).map(([kind,entry])=>({
   kind,description:entry.description,inputSchema:entry.inputSchema,effect:entry.effect,retry:entry.retry,
  }));
 }
}
