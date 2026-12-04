import {describe,expect,it} from 'vitest';
import {coversExplicitSequence,explicitSequence} from './explicit-sequence';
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


it('validates model-assisted numbered sequences against authored sources without requiring a deterministic proposal',()=>{
 const a='Search Google for compiler design',b='Could you open the link listed at position two from this tab',d='Mute this tab';
 const goal='1. '+a+'\n2. '+b+'\n3. '+d;
 const sequence=explicitSequence(goal)!;
 expect(localObjectiveProposal(goal)).toBeUndefined();
 const entries=[
  {id:'o1',capability:'catalog_search',source:a,dependsOn:[],args:{query:'compiler design',placement:'current'}},
  {id:'o2',capability:'open_link',source:b,dependsOn:['o1'],args:{reference:b,placement:'current'}},
  {id:'o3',capability:'tab',source:d,dependsOn:['o2'],args:{operation:'mute',count:1}},
 ];
 const graph=bindObjectiveAuthority(entries,goal,()=>undefined,{allowPublicEffectReflow:true});
 expect(coversExplicitSequence(sequence,graph)).toBe(true);
 expect(coversExplicitSequence(sequence,graph.slice(0,2))).toBe(false);
 expect(coversExplicitSequence(sequence,[graph[0],graph[2],graph[1]])).toBe(false);
 expect(coversExplicitSequence(sequence,[graph[0],{...graph[1],source:b+' in a new tab'},graph[2]])).toBe(false);
});

it('retains repeated authored reads and collapses only validated counted settings',()=>{
 const goal='1. Find cache on this page; 2. Find cache on this page; 3. Mute this tab';
 const sequence=explicitSequence(goal)!;
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=>undefined);
 expect(coversExplicitSequence(sequence,graph)).toBe(true);
 expect(coversExplicitSequence(sequence,[graph[0],graph[2]])).toBe(false);
 const zoom='First, open https://example.com/guide in this tab; Next, zoom in twice; Finally, mute this tab';
 const zoomSequence=explicitSequence(zoom)!;
 const expanded=bindObjectiveAuthority(localObjectiveProposal(zoom)!,zoom,()=> 'site-1');
 expect(expanded).toHaveLength(4);
 expect(coversExplicitSequence(zoomSequence,expanded)).toBe(true);
 expect(coversExplicitSequence(zoomSequence,[expanded[0],expanded[2],expanded[1],expanded[3]])).toBe(false);
 expect(coversExplicitSequence({kind:'invalid'},expanded)).toBe(false);
});
