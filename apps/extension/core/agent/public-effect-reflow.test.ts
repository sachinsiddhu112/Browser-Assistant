import {describe,expect,it} from 'vitest';
import {parseObjectivePlanInput,parseObjectivePlanReply} from '@browser-assistant/shared';
import {bindObjectiveAuthority,localObjectiveProposal,publicEffectReflowRequest,publicReflowCapabilities} from './objective-authority';
import {ObjectiveOutputStore} from './objective-output-store';
import {privateInferenceIntent} from './data-policy';

const search='Search Google for compiler design';
const read='find Handbook on this page';
const mute='mute this tab';
const goal=search+', once you’re done with that, '+read+'; then '+mute+'.';
const plan=()=>[
 {id:'o1',capability:'catalog_search',source:search,dependsOn:[],args:{query:'compiler design',placement:'current'}},
 {id:'o2',capability:'summarize_page',source:read,dependsOn:['o1'],args:{instruction:read}},
 {id:'o3',capability:'tab',source:mute,dependsOn:['o2'],args:{operation:'mute',count:1}},
];
const bind=(entries:Parameters<typeof bindObjectiveAuthority>[0]=plan(),command=goal)=>bindObjectiveAuthority(entries,command,()=>undefined,{allowPublicEffectReflow:true});
describe('source-complete local interpretation of public effects',()=>{
 it('uses typed search and read receipts without allowing the model to supply browser handles',()=>{
  expect(localObjectiveProposal(goal)).toBeUndefined();
  expect(publicEffectReflowRequest(goal)).toBe(true);
  const input=parseObjectivePlanInput({mode:'objectives',version:1,goal,
   snapshot:{surface:'public',selectors:[],capabilities:publicReflowCapabilities}});
  const response=parseObjectivePlanReply({decision:{version:1,objectives:plan()}},input);
  const graph=bindObjectiveAuthority(response.objectives,goal,()=>undefined,{allowPublicEffectReflow:true});
  expect(graph).toMatchObject([
   {authority:{kind:'search',query:'compiler design',placement:'current'}},
   {authority:{kind:'page_discovery',query:'Handbook'},input:{objectiveId:'o1',outputKey:'page',revision:1}},
   {authority:{kind:'tab',operation:'mute'},input:{objectiveId:'o2',outputKey:'read_page',revision:1}},
  ]);
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph)).not.toThrow();
 });
 it('rejects mutated arguments, hallucinated operations, and discarded clauses as a whole',()=>{
  const mutations=[
   [ {...plan()[0],args:{query:'compiler optimization',placement:'current'}}, ...plan().slice(1) ],
   [ {...plan()[0],args:{query:'compiler design',placement:'new'}}, ...plan().slice(1) ],
   [ ...plan().slice(0,2), {...plan()[2],args:{operation:'mute',count:2}} ],
   [ ...plan().slice(0,2), {...plan()[2],capability:'send_prompt',args:{}} ],
   plan().slice(0,2),plan().slice().reverse(),[...plan(),plan()[0]],
  ];
  for(const bad of mutations)expect(bind(bad)).toMatchObject([{authority:{kind:'unsupported'}}]);
  for(const extra of [' if present',' in another tab',' unless it is muted',' but not that tab'])
   expect(bind(plan(),goal.slice(0,-1)+extra)).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('does not expose the effectful route to the existing read-only/cloud fallback',()=>{
  expect(bindObjectiveAuthority(plan(),goal,()=>undefined,{allowModelReflow:true})
   .every(row=>row.authority.kind==='unsupported')).toBe(true);
  expect(privateInferenceIntent(goal.replace(search,'Search my Gmail'))).toBeDefined();
  // Private command gating is enforced before entering the runtime lane.
  expect(bind(plan(),search+' "once you’re done with that, '+read+'; then '+mute+'"'))
   .toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('never turns authored site-native search into a public operand, even if echoed verbatim',()=>{
  const native=search.replace('Google','this website');
  const command=goal.replace(search,native);
  // The native request does not authorize sending the phrase to any public engine.
  const first={...plan()[0],source:native,args:{query:'this website for compiler design',placement:'current'}};
  expect(bind([first,...plan().slice(1)],command)).toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(localObjectiveProposal(native+'; then '+mute)).toBeUndefined();
  // Explicitly quoted locatives are still public literal search operands.
  const literal='Search Google for “search this website”';
  expect(localObjectiveProposal(literal+'; then '+mute)?.[0].args).toMatchObject({query:'search this website'});
 });
 it('keeps an explicit document operand local and rejects ambiguous engine in semantic reflow',()=>{
  const document='Search this page for compiler design';
  const proposed={...plan()[0],source:document,args:{query:'this page for compiler design',placement:'current'}};
  expect(bind([proposed,...plan().slice(1)],goal.replace(search,document))).toMatchObject([{authority:{kind:'unsupported'}}]);
  const ordinary=document+'; then '+mute;
  expect(localObjectiveProposal(ordinary)?.[0].capability).toBe('summarize_page');
  const unspecified='Search for compiler design';
  expect(bind([{...plan()[0],source:unspecified},...plan().slice(1)],goal.replace(search,unspecified)))
   .toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(localObjectiveProposal(unspecified+'; then '+mute)?.[0].capability).toBe('catalog_search');
 });
 it('preserves zero-model compilation for ordinary deterministic boundaries',()=>{
  const ordinary=search+'; then '+read+'; then '+mute;
  expect(publicEffectReflowRequest(ordinary)).toBe(false);
  expect(localObjectiveProposal(ordinary)).toHaveLength(3);
 });
});
