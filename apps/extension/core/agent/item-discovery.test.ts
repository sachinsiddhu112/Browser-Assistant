import {describe,expect,it} from 'vitest';
import {OrdinalDiscovery} from './item-discovery';
import type {BoundItem} from './item-catalog';
const scope={tabId:1,documentId:'doc',url:'https://www.youtube.com/results?search_query=React',position:4,kind:'video' as const};
const item=(position:number):BoundItem=>({id:'e'+position,observationId:'obs',kind:'video',position,groupId:'g1',collection:'content',
 title:'Video '+position,url:'https://www.youtube.com/watch?v='+String(position).padStart(11,'0')});
const prefix=[item(1),item(2),item(3)];
describe('bounded ordinal discovery',()=>{
 it('expands until the exact requested rank is available',()=>{
  const discovery=new OrdinalDiscovery();
  expect(discovery.inspect(scope,prefix)).toBe('expand');
  expect(discovery.reserve(scope,prefix)).toBe(true);
  expect(discovery.inspect(scope,[...prefix,item(4)])).toBe('ready');
  expect(discovery.reserve(scope,[...prefix,item(4)])).toBe(false);
 });
 it('rejects rank drift, missing slots, changed documents and ambiguous groups',()=>{
  const discovery=new OrdinalDiscovery();
  discovery.reserve(scope,prefix);
  expect(discovery.inspect(scope,[{...prefix[0],title:'Different title'},...prefix.slice(1),item(4)])).toBe('changed');
  expect(new OrdinalDiscovery().inspect(scope,[...prefix,item(5)])).toBe('unavailable');
  const other=new OrdinalDiscovery();other.reserve(scope,prefix);
  expect(other.inspect({...scope,documentId:'other'},prefix)).toBe('changed');
  const regrouped=new OrdinalDiscovery();regrouped.reserve(scope,prefix);
  expect(regrouped.inspect(scope,[...prefix,item(4)].map(row=>({...row,groupId:'replacement'})))).toBe('changed');
  expect(new OrdinalDiscovery().inspect(scope,[...prefix,{...item(4),groupId:'g2'}])).toBe('ambiguous');
 });
 it('bounds repeated scrolls and elapsed time',()=>{
  let now=0;const discovery=new OrdinalDiscovery(()=>now);
  for(let i=0;i<3;i++)expect(discovery.reserve(scope,prefix)).toBe(true);
  expect(discovery.reserve(scope,prefix)).toBe(false);
  const timed=new OrdinalDiscovery(()=>now);timed.reserve(scope,prefix);now=8001;
  expect(timed.inspect(scope,prefix)).toBe('unavailable');
 });
});

it('rejects duplicated identities and invalid ranks rather than compacting results',()=>{
 const duplicate={...item(1),id:'e4',position:4};
 expect(new OrdinalDiscovery().inspect(scope,[...prefix,duplicate])).toBe('ambiguous');
 expect(new OrdinalDiscovery().inspect(scope,[...prefix,{...item(4),position:0}])).toBe('ambiguous');
 expect(new OrdinalDiscovery().inspect(scope,[...prefix,{...item(4),position:4.5}])).toBe('ambiguous');
});

it('expands only one stable rendered public content group',()=>{
 const local={...scope,url:'https://example.org/docs',kind:'content_link' as const};
 const links=prefix.map((row,i)=>({...row,kind:'link' as const,title:'Article '+i,url:'https://example.org/'+i}));
 const fourth={...links[0],id:'e4',position:4,title:'Fourth article',url:'https://example.org/4',kind:'card' as const};
 const discovery=new OrdinalDiscovery();
 expect(discovery.inspect(local,[])).toBe('unavailable');
 const active=new OrdinalDiscovery();
 expect(active.reserve(local,links)).toBe(true);
 expect(active.inspect(local,[...links,fourth])).toBe('ready');
 expect(active.inspect(local,[...links,{...fourth,groupId:'g2'}])).toBe('ambiguous');
});

const virtualScope={...scope,url:'https://example.org/catalog',kind:'content_link' as const};
const ranked=(position:number,changes:Partial<BoundItem>={}):BoundItem=>({
 ...item(position),kind:'card',url:'https://example.org/catalog/'+position,
 title:'Catalog item '+position,groupId:'ranked-1',logicalSize:20,...changes,
});

it('binds the fourth logical rank through a recycled viewport with a surviving anchor',()=>{
 const discovery=new OrdinalDiscovery();
 expect(discovery.reserve(virtualScope,[ranked(1),ranked(2),ranked(3)])).toBe(true);
 expect(discovery.inspect(virtualScope,[ranked(3,{id:'e1'}),ranked(4,{id:'e2'})])).toBe('ready');
});

it('does not compact or accept a virtual list with missing ranks or lost overlap',()=>{
 const gap=new OrdinalDiscovery();
 expect(gap.reserve(virtualScope,[ranked(1),ranked(3)])).toBe(true);
 expect(gap.inspect(virtualScope,[ranked(3),ranked(4)])).toBe('unavailable');
 const skip=new OrdinalDiscovery();
 expect(skip.reserve(virtualScope,[ranked(1),ranked(2)])).toBe(true);
 expect(skip.inspect(virtualScope,[ranked(3),ranked(4)])).toBe('changed');
});

it('rejects changed containers, moving identities, and mismatched logical sizes',()=>{
 for(const next of [[ranked(3),ranked(4,{url:ranked(1).url,title:ranked(1).title})],
  [ranked(3,{groupId:'ranked-2'}),ranked(4,{groupId:'ranked-2'})],
  [ranked(3,{logicalSize:21}),ranked(4,{logicalSize:21})]]){
  const discovery=new OrdinalDiscovery();
  expect(discovery.reserve(virtualScope,[ranked(1),ranked(2),ranked(3)])).toBe(true);
  expect(discovery.inspect(virtualScope,next)).toBe('changed');
 }
 expect(new OrdinalDiscovery().inspect(virtualScope,[ranked(1),ranked(2,{logicalSize:3})])).toBe('ambiguous');
});


it('seals a discovery after competing groups or duplicate identities appear',()=>{
 for(const ambiguous of [[...prefix,{...item(4),groupId:'other'}],[...prefix,{...item(1),position:4}]]){
  const discovery=new OrdinalDiscovery();
  expect(discovery.reserve(scope,prefix)).toBe(true);
  expect(discovery.inspect(scope,ambiguous)).toBe('ambiguous');
  expect(discovery.inspect(scope,[...prefix,item(4)])).toBe('changed');
  expect(discovery.reserve(scope,prefix)).toBe(false);
 }
});
it('does not grant selection authority to a late target outside the discovery lifetime',()=>{
 let now=0;const discovery=new OrdinalDiscovery(()=>now);
 expect(discovery.reserve(scope,prefix)).toBe(true);
 now=8001;
 expect(discovery.inspect(scope,[...prefix,item(4)])).toBe('unavailable');
 expect(discovery.reserve(scope,prefix)).toBe(false);
});

it('seals a lost content group and rejects changed item kinds even when title and URL survive',()=>{
 const initial=[ranked(1),ranked(2),ranked(3)];
 const lost=new OrdinalDiscovery();
 expect(lost.reserve(virtualScope,initial)).toBe(true);
 expect(lost.inspect(virtualScope,[])).toBe('changed');
 expect(lost.inspect(virtualScope,[...initial,ranked(4)])).toBe('changed');
 const replaced=new OrdinalDiscovery();
 expect(replaced.reserve(virtualScope,initial)).toBe(true);
 expect(replaced.inspect(virtualScope,[ranked(3,{kind:'link'}),ranked(4)])).toBe('changed');
 expect(replaced.reserve(virtualScope,initial)).toBe(false);
});
