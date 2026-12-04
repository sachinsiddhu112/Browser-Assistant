import {describe,expect,it} from 'vitest';
import {explicitSequence} from './explicit-sequence';
import {bindObjectiveAuthority,localObjectiveProposal} from './objective-authority';

describe('explicit objective sequences',()=>{
 it('uses contiguous typed numbering to preserve amount, resource scope, and dependency order',()=>{
  const goal='Step 1 - Search Google for “project; step 3. docs”\n2. Show me the first three results\n3: Open the second result';
  const proposal=localObjectiveProposal(goal);
  expect(proposal).toBeDefined();
  expect(proposal?.map(step=>step.source)).toEqual([
   'Search Google for “project; step 3. docs”','Show me the first three results','Open the second result',
  ]);
  expect(bindObjectiveAuthority(proposal!,goal,()=>undefined)).toMatchObject([
   {authority:{kind:'search',query:'project; step 3. docs',placement:'current'}},
   {authority:{kind:'list',count:3},input:{objectiveId:'o1'}},
   {authority:{kind:'item',position:2},input:{objectiveId:'o2'}},
  ]);
 });
 it('compiles spoken sequencing markers without treating them as rank requests',()=>{
  const goal='First, mute this tab; Next, zoom in once; Finally, unmute this tab';
  const proposal=localObjectiveProposal(goal)!;
  expect(proposal).toMatchObject([
   {id:'o1',dependsOn:[],args:{operation:'mute'}},
   {id:'o2',dependsOn:['o1'],args:{operation:'zoom_in'}},
   {id:'o3',dependsOn:['o2'],args:{operation:'unmute'}},
  ]);
  expect(explicitSequence('First, mute this tab; Next, unmute this tab')?.kind).toBe('spoken');
 });
 it.each([
  '1. Mute this tab; 3. Zoom in once',
  '1. Mute this tab; 1. Zoom in once',
  '1. Mute this tab; 2. If that works, zoom in once',
  '1. Mute this tab; 2. Zoom in once unless this is the wrong tab',
  '1. Mute this tab; 2. Zoom in once; 3. “Unclosed',
  'First, mute this tab; Third, zoom in once',
  'First, mute this tab; Finally, zoom in once; Next, unmute this tab',
 ])('rejects malformed, reordered and conditional sequences: %s',goal=>{
  expect(explicitSequence(goal)).toEqual({kind:'invalid'});
  expect(localObjectiveProposal(goal)).toBeUndefined();
 });
 it('cannot promote user text containing a marker to an extra operation',()=>{
  const goal='1. Search Google for “word; 2. Mute this tab”\n2. Show me the first three results';
  const proposal=localObjectiveProposal(goal);
  expect(proposal?.map(step=>step.capability)).toEqual(['catalog_search','list_items']);
  const injected=[...proposal!,{id:'o3',capability:'tab',source:'Mute this tab',dependsOn:['o1'],args:{operation:'mute',count:1}}];
  expect(bindObjectiveAuthority(injected,goal,()=>undefined)[2].authority.kind).toBe('unsupported');
 });
});
