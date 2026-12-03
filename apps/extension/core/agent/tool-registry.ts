import {agentActionKinds,agentToolInputSchema,parseAgentDecision,type AgentDecision} from '@browser-assistant/shared';
import {z} from 'zod';
import type {Diagnostic} from './diagnostics';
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
