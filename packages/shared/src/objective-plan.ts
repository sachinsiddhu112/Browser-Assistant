/** Versioned model proposal contract. A proposal is never browser authorization. */
export const objectiveCapabilities=['navigate','catalog_search','list_items','open_link','play_media','tab','draft','send_prompt','verify_response','summarize_page','unsupported'] as const;
export type ObjectiveCapability=typeof objectiveCapabilities[number];
const surfaces=['public','blank','unavailable'] as const;
const placements=['new','current'] as const;
const tabOperations=['new','next','previous','back','zoom_in','zoom_out','zoom_reset','mute','unmute'] as const;
type Placement=typeof placements[number];
export type ObjectivePlanInput={
 mode:'objectives';version:1;goal:string;
 snapshot:{surface:typeof surfaces[number];capabilities:readonly ObjectiveCapability[];selectors:readonly string[]};
};
type Proposals={
 navigate:{destination:string;placement:Placement};
 catalog_search:{query:string;placement:Placement};
 list_items:{count:number};
 open_link:{selector:string|null;reference:string|null;placement:Placement};
 play_media:{selector:string|null;reference:string|null;placement:'current'};
 tab:{operation:typeof tabOperations[number];count:number};
 draft:{instruction:string};
 send_prompt:Record<string,never>;
 verify_response:Record<string,never>;
 summarize_page:{instruction:string};
 unsupported:Record<string,never>;
};
export type ObjectiveProposal={
 [K in ObjectiveCapability]:{id:string;capability:K;dependsOn:string[];source:string;args:Proposals[K]}
}[ObjectiveCapability];
export type ObjectivePlan={version:1;objectives:ObjectiveProposal[]};
export const objectivePlanRules=['request','wrapper','shape','capability','duplicate_id','dependency','source','arguments','coverage'] as const;
export class ObjectivePlanError extends Error{
 constructor(readonly rule:typeof objectivePlanRules[number]){super('Invalid objective planning contract')}
}

const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v:unknown,fields:readonly string[]):v is Record<string,unknown>=>record(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
const oneOf=<T,>(v:unknown,values:readonly T[]):v is T=>values.some(x=>x===v);
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const count=(v:unknown,max:number):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=max;
const objectiveId=(v:unknown):v is string=>typeof v==='string'&&/^o[1-9]\d?$/.test(v);
const selector=(v:unknown):v is string=>typeof v==='string'&&/^e[1-9]\d?$/.test(v);
const fail=(rule:typeof objectivePlanRules[number]):never=>{throw new ObjectivePlanError(rule)};

export const objectiveQuoteEnds:Readonly<Record<string,string>>={'"':'"',"'":"'",'“':'”','‘':'’','`':'`'};
const wordCharacter=(character:string|undefined)=>character!==undefined&&/[\p{L}\p{N}]/u.test(character);
/** Blank quoted literals without altering UTF-16 offsets. An unclosed quote
 * has no trustworthy clause boundary; do not compile or bind actions in it. */
export function objectiveClauseMask(goal:string):string|undefined{
 const characters=goal.split('');
 let end:string|undefined;
 for(let i=0;i<goal.length;i++){
  const char=goal[i];
  if(end){
   characters[i]='\u0000';
   if(char==='\\'&&i+1<goal.length){characters[++i]='\u0000';continue}
   if(char===end&&!(end==="'"&&wordCharacter(goal[i-1])&&wordCharacter(goal[i+1])))end=undefined;
  }else if(Object.hasOwn(objectiveQuoteEnds,char)&&!((char==="'"||char==='‘')&&wordCharacter(goal[i-1]))){
   end=objectiveQuoteEnds[char];characters[i]='\u0000';
  }
 }
 return end?undefined:characters.join('');
}

/** A model may quote whole authored instructions (including their operands),
 * never promote words inside an operand to a separate user instruction. */
function instructionSpan(goal:string,mask:string,source:string):boolean{
 const isQuotedInterior=(at:number)=>mask[at-1]==='\u0000'&&mask[at]==='\u0000';
 for(let start=goal.indexOf(source);start>=0;start=goal.indexOf(source,start+1)){
  const end=start+source.length;
  if(!isQuotedInterior(start)&&!isQuotedInterior(end)&&
   !(wordCharacter(goal[start-1])&&wordCharacter(goal[start]))&&
   !(wordCharacter(goal[end-1])&&wordCharacter(goal[end])))return true;
 }
 return false;
}

/** Requests must already be public subgoals; this only catches common missed redactions. */
export function publicObjectiveGoal(goal:string){
 return !/(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|[\w.%+-]+@[\w.-]+\.[a-z]{2,}|\b(?:sk-|ghp_|github_pat_|xox[baprs]-|AKIA)[\w-]{8,}|\b(?:password|secret|token|api\s*key|otp|pin)\s*[:=]\s*[^\s\[])/i.test(goal);
}
export function parseObjectivePlanInput(input:unknown):ObjectivePlanInput{
 if(!exact(input,['mode','version','goal','snapshot'])||input.mode!=='objectives'||input.version!==1||!bounded(input.goal,1000)||!publicObjectiveGoal(input.goal)||
  !exact(input.snapshot,['surface','capabilities','selectors'])||!oneOf(input.snapshot.surface,surfaces)||
  !Array.isArray(input.snapshot.capabilities)||input.snapshot.capabilities.length>objectiveCapabilities.length||!input.snapshot.capabilities.every(c=>oneOf(c,objectiveCapabilities))||
  new Set(input.snapshot.capabilities).size!==input.snapshot.capabilities.length||
  !Array.isArray(input.snapshot.selectors)||input.snapshot.selectors.length>32||!input.snapshot.selectors.every(selector)||
  new Set(input.snapshot.selectors).size!==input.snapshot.selectors.length||input.snapshot.surface!=='public'&&input.snapshot.selectors.length)
  return fail('request');
 return input as ObjectivePlanInput;
}
const argsSpec={
 navigate:['destination','placement'],
 catalog_search:['query','placement'],
 list_items:['count'],
 open_link:['selector','reference','placement'],
 play_media:['selector','reference','placement'],
 tab:['operation','count'],
 draft:['instruction'],
 send_prompt:[],
 verify_response:[],
 summarize_page:['instruction'],
 unsupported:[],
} as const;
function checkArguments(capability:ObjectiveCapability,value:unknown,source:string,snapshot:ObjectivePlanInput['snapshot']){
 if(!exact(value,argsSpec[capability]))return false;
 const literal=(x:unknown,max=180):x is string=>bounded(x,max)&&source.includes(x);
 switch(capability){
  case 'navigate':return literal(value.destination)&&oneOf(value.placement,placements);
  case 'catalog_search':return literal(value.query,400)&&oneOf(value.placement,placements);
  case 'list_items':return count(value.count,24);
  case 'open_link':
  case 'play_media':return (value.selector===null||oneOf(value.selector,snapshot.selectors))&&(value.reference===null||literal(value.reference))&&
    (value.selector!==null||value.reference!==null)&&oneOf(value.placement,capability==='play_media'?['current'] as const:placements);
  case 'tab':return oneOf(value.operation,tabOperations)&&count(value.count,value.operation==='new'?12:1);
  case 'draft':
  case 'summarize_page':return literal(value.instruction,1000);
  default:return true;
 }
}
export function parseObjectivePlanReply(value:unknown,input:ObjectivePlanInput):ObjectivePlan{
 if(!exact(value,['decision']))return fail('wrapper');
 const decision=value.decision;
 if(!exact(decision,['version','objectives'])||decision.version!==1||!Array.isArray(decision.objectives)||!decision.objectives.length||decision.objectives.length>10)
  return fail('shape');
 const mask=objectiveClauseMask(input.goal);
 if(mask===undefined)return fail('source');
 const seen=new Map<string,ObjectiveProposal>();
 for(const o of decision.objectives){
  if(!exact(o,['id','capability','dependsOn','source','args'])||!objectiveId(o.id))return fail('shape');
  if(seen.has(o.id))return fail('duplicate_id');
  const capability=o.capability;
  if(!oneOf(capability,objectiveCapabilities)||capability!=='unsupported'&&!input.snapshot.capabilities.includes(capability))return fail('capability');
  if(!Array.isArray(o.dependsOn)||o.dependsOn.length>9||new Set(o.dependsOn).size!==o.dependsOn.length||
    !o.dependsOn.every(d=>objectiveId(d)&&seen.has(d)))return fail('dependency');
  const prior=(target:ObjectiveCapability):boolean=>{
   const queue=[...(o.dependsOn as string[])],visited=new Set<string>();
   while(queue.length){const id=queue.pop()!;if(visited.has(id))continue;visited.add(id);
    const candidate=seen.get(id);if(candidate?.capability===target)return true;if(candidate)queue.push(...candidate.dependsOn);
   }
   return false;
  };
  if(capability==='send_prompt'&&!prior('draft')||capability==='verify_response'&&!prior('send_prompt'))return fail('dependency');
  if(!bounded(o.source,1000)||!instructionSpan(input.goal,mask,o.source))return fail('source');
  if(!checkArguments(capability,o.args,o.source,input.snapshot))return fail('arguments');
  seen.set(o.id,o as ObjectiveProposal);
 }
 // At least one user instruction-bearing node. Full natural-language coverage
 // and argument/side-effect authorization are checked again in the executor.
 if(![...seen.values()].some(v=>v.capability!=='send_prompt'&&v.capability!=='verify_response'))return fail('coverage');
 return {version:1,objectives:[...seen.values()]};
}

const object=<T extends Record<string,unknown>>(properties:T)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const enumOf=(values:readonly (string|number|null)[])=>({enum:values,type:values.includes(null)?['string','null']:typeof values[0]==='number'?'integer':'string'});
const text=(maxLength:number)=>({type:'string',minLength:1,maxLength});
const quantity=(maximum:number)=>({type:'integer',minimum:1,maximum});
export function objectivePlanFormat(input:ObjectivePlanInput){
 const args={
  navigate:object({destination:text(180),placement:enumOf(placements)}),
  catalog_search:object({query:text(400),placement:enumOf(placements)}),
  list_items:object({count:quantity(24)}),
  open_link:object({selector:enumOf([null,...input.snapshot.selectors]),reference:{type:['string','null'],minLength:1,maxLength:180},placement:enumOf(placements)}),
  play_media:object({selector:enumOf([null,...input.snapshot.selectors]),reference:{type:['string','null'],minLength:1,maxLength:180},placement:enumOf(['current'])}),
  tab:object({operation:enumOf(tabOperations),count:quantity(12)}),
  draft:object({instruction:text(1000)}),
  send_prompt:object({}),verify_response:object({}),summarize_page:object({instruction:text(1000)}),unsupported:object({}),
 };
 const allowed=objectiveCapabilities.filter(capability=>capability==='unsupported'||input.snapshot.capabilities.includes(capability));
 const id={type:'string',pattern:'^o[1-9][0-9]?$'};
 return {type:'json_schema',name:'browser_objectives_v1',strict:true,schema:object({decision:object({
  version:enumOf([1]),objectives:{type:'array',minItems:1,maxItems:10,items:{anyOf:allowed.map(capability=>object({
   id,capability:enumOf([capability]),dependsOn:{type:'array',maxItems:9,items:id},source:text(1000),args:args[capability],
  }))}},
 })})};
}
export const objectivePlanPrompt=[
 'Propose up to ten verifiable browser objectives for the provided public subgoal only. The model cannot authorize or execute actions.',
 'Use only capabilities and aliases in the supplied snapshot. Never ask for credentials or propose actions on private data, security controls, payments or unauthorized targets.',
 'Keep each individually requested outcome; represent work the capability list cannot do as unsupported. Do not invent, approve, broaden, or repeat an action.',
 'List dependencies before dependents, use unique o1-style IDs, and copy each complete user instruction verbatim from the goal. Include its qualifiers and quoted operands; never treat words inside a quoted operand as independent instructions.',
 'Conversational sequencing phrases such as “once that’s done” indicate order, not a separate objective. Preserve every instruction and give each its own literal source span.',
 'Destination names, search text, draft instructions and unresolved item references must be copied verbatim from that objective source, preserving case and punctuation. Do not invent URLs, extra tabs, selectors, quantities or content.',
 'If a command opens one new tab to perform a search, use one catalog_search objective with new placement and include both clauses in its exact source. If asked to find a named section and summarize it, use one summarize_page objective with both clauses verbatim.',
 'For requested public page summaries, propose summarize_page with the exact instruction. Do not provide page content or a fabricated summary; local execution must verify the page and evidence.',
 'A send_prompt proposal must depend on draft and be explicitly requested as an action. A verify_response proposal must depend on send_prompt. Runtime verifies and requests approvals independently.',
].join(' ');
