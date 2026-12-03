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
