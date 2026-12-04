import {describe,expect,it} from 'vitest';
import {VerifiedObjectiveOutput,parseObjectivePlanInput,parseObjectivePlanReply} from '@browser-assistant/shared';
import {bindObjectiveAuthority,exactHeadingCompoundRequest,localObjectiveProposal,type BoundObjective} from './objective-authority';
import {matchesReadOutputCriteria,ObjectiveOutputStore} from './objective-output-store';

const first='Find the heading titled “Install” on this page';
const second='quote the next two paragraphs under that heading';
const goal=first+' and after you finish that, '+second+'.';
const plan=(a=first,b=second)=>[
 {id:'o1',capability:'summarize_page',dependsOn:[],source:a,args:{instruction:a}},
 {id:'o2',capability:'summarize_page',dependsOn:['o1'],source:b,args:{instruction:b}},
];
const bind=(entries:Parameters<typeof bindObjectiveAuthority>[0]=plan(),command=goal)=>bindObjectiveAuthority(entries,command,()=>undefined,{allowModelReflow:true});

describe('source-complete semantic heading flow',()=>{
 it('maps a segmented unfamiliar compound to a typed read-only dependency',()=>{
  const input=parseObjectivePlanInput({mode:'objectives',version:1,goal,snapshot:{surface:'public',capabilities:['summarize_page'],selectors:[]}});
  const parsed=parseObjectivePlanReply({decision:{version:1,objectives:plan()}},input);
  expect(exactHeadingCompoundRequest(goal)).toBe(true);
  expect(localObjectiveProposal(goal)).toBeUndefined();
  const graph=bind(parsed.objectives);
  expect(graph).toMatchObject([
   {id:'o1',requirement:'summarize_page',authority:{kind:'exact_heading',heading:'Install'}},
   {id:'o2',requirement:'summarize_page',authority:{kind:'heading_paragraphs',heading:'Install',producer:'o1',count:2},
    input:{objectiveId:'o1',outputKey:'read_page',revision:1}},
  ]);
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph)).not.toThrow();
 });
 it('understands already structured step boundaries without inference',()=>{
  const command=first+'; then '+second+'.';
  const local=localObjectiveProposal(command);
  expect(local).toBeDefined();
  expect(bindObjectiveAuthority(local!,command,()=>undefined)[1].input).toMatchObject({objectiveId:'o1',outputKey:'read_page'});
 });
 const incomplete=[plan().slice(0,1),plan().slice().reverse(),plan(first,second.replace('two','four')),
  [plan()[0],{...plan()[1],dependsOn:[]}], [plan()[0],{...plan()[1],dependsOn:['o3']}],
  [{...plan()[0],args:{instruction:'Find the heading'}},plan()[1]],
  [plan()[0],{...plan()[1],capability:'navigate'}]];
 incomplete.forEach((entries,index)=>{
  it('fails closed on submitted model plan '+index,()=>{
   expect(bind(entries)).toMatchObject([{authority:{kind:'unsupported'}}]);
  });
 });
 it('fails closed if the model omitted a constraint',()=>{
  expect(bind(plan(),goal.replace('paragraphs','paragraphs if present'))).toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(bind(plan(),goal.replace('under that heading','under that heading in a new tab'))).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('requires a proper verified heading receipt, with no data payload',()=>{
  const graph=bind();
  const taskId=crypto.randomUUID(),outputs=new ObjectiveOutputStore(taskId,graph);
  const page={documentId:'local-document',tabId:1,windowId:1,sourceKey:'a'.repeat(64)};
  const base={outputKey:'read_page' as const,taskId,objectiveId:'o1',revision:1,actionId:4,observationId:'local-observation',page};
  const evidence={kind:'exact_heading' as const,count:1,topicKey:'b'.repeat(64)};
  expect(matchesReadOutputCriteria(graph[0],{kind:'section_summary',count:1,topicKey:'b'.repeat(64)})).toBe(false);
  expect(VerifiedObjectiveOutput.safeParse({...base,read:{...evidence,heading:'Install'}}).success).toBe(false);
  expect(()=>outputs.publish({...base,read:{kind:'exact_heading',count:1}},new Set(['o1']))).toThrow();
  outputs.publish({...base,read:evidence},new Set(['o1']));
  expect(outputs.resolve('o2',graph[1].input!,new Set(['o1']))?.outputKey).toBe('read_page');
  outputs.invalidate('o1',2);
  expect(outputs.resolve('o2',graph[1].input!,new Set(['o1']))).toBeUndefined();
  const falseProducer:BoundObjective={...graph[0],authority:{kind:'page_discovery',query:'Install'}};
  expect(()=>new ObjectiveOutputStore(taskId,[falseProducer,graph[1]])).toThrow();
 });
});


it('binds a dependent paragraph and extractive summary receipt to the exact original page',()=>{
 const taskId=crypto.randomUUID();
 const graph=bind();
 const source:BoundObjective={id:'o3',requirement:'summarize_page',dependsOn:['o2'],source:'Summarize those paragraphs in one point',
  authority:{kind:'excerpt_summary',heading:'Install',producer:'o2',paragraphCount:2,count:1},
  input:{type:'objective_output',objectiveId:'o2',revision:1,outputKey:'read_page'}};
 const store=new ObjectiveOutputStore(taskId,[...graph,source]);
 const page={tabId:1,windowId:1,documentId:'original',sourceKey:'a'.repeat(64)};
 const base={taskId,revision:1,observationId:'read',outputKey:'read_page' as const,page};
 const verified=new Set(['o1','o2','o3']);
 store.publish({...base,objectiveId:'o1',actionId:1,read:{kind:'exact_heading',count:1,topicKey:'b'.repeat(64)}},verified);
 const paragraphs={...base,objectiveId:'o2',actionId:2,read:{kind:'bound_paragraphs' as const,count:2,topicKey:'c'.repeat(64)}};
 const summary={...base,objectiveId:'o3',actionId:3,read:{kind:'extractive_summary' as const,count:1}};
 const mutations=[{tabId:2},{windowId:2},{documentId:'replacement'},{sourceKey:'d'.repeat(64)}];
 for(const mutation of mutations)
  expect(()=>store.publish({...paragraphs,page:{...page,...mutation}},verified)).toThrow('Invalid verified read source');
 expect(()=>store.publish(paragraphs,verified)).not.toThrow();
 for(const mutation of mutations)
  expect(()=>store.publish({...summary,page:{...page,...mutation}},verified)).toThrow('Invalid verified read source');
 expect(()=>store.publish(summary,verified)).not.toThrow();
});
