import {describe,expect,it} from 'vitest';
import {bindObjectiveAuthority,possibleCompound} from './objective-authority';

const goal='Open GitHub in this tab; then search Google for JavaScript';
const nav={id:'o1',capability:'navigate',dependsOn:[],source:'Open GitHub in this tab',args:{destination:'GitHub',placement:'current'}};
const search={id:'o2',capability:'catalog_search',dependsOn:['o1'],source:'search Google for JavaScript',args:{query:'JavaScript',placement:'current'}};
describe('objective authority',()=>{
 it('binds model proposals to local authority and preserves user order',()=>{
  expect(possibleCompound(goal)).toBe(true);
  expect(bindObjectiveAuthority([nav,search],goal,()=> 'site-1')).toMatchObject([
   {id:'o1',requirement:'navigate',target:'site-1'},
   {id:'o2',requirement:'catalog_search',dependsOn:['o1'],authority:{query:'JavaScript',placement:'current'}},
  ]);
  expect(()=>bindObjectiveAuthority([search,nav],goal,()=> 'site-1')).toThrow(/order/);
 });
 it('does not turn omissions, an invented query or a new tab into authority',()=>{
  expect(bindObjectiveAuthority([nav],goal,()=> 'site-1')).toEqual([
   expect.objectContaining({requirement:'unverified_follow_up'}),
  ]);
  for(const args of [{query:'private data',placement:'current'},{query:'JavaScript',placement:'new'}]){
   expect(bindObjectiveAuthority([nav,{...search,args}],goal,()=> 'site-1')[1]).toMatchObject({requirement:'unverified_follow_up'});
  }
 });
 it('grounds a reviewed named-type result in an immediately preceding authorized Google search',()=>{
  const how='Search Google for React documentation; then open the official website';
  const first={...search,id:'o1',source:'Search Google for React documentation',dependsOn:[],args:{query:'React documentation',placement:'current'}};
  const second={id:'o2',capability:'open_link',source:'open the official website',dependsOn:['o1'],args:{reference:'official website',placement:'current'}};
  expect(bindObjectiveAuthority([first,second],how,()=>undefined)[1]).toMatchObject({requirement:'open_link',authority:{kind:'reviewed_search_item',placement:'current'}});
  expect(bindObjectiveAuthority([first,{...second,dependsOn:[]}],how,()=>undefined)[1].requirement).toBe('unverified_follow_up');
  expect(bindObjectiveAuthority([first,{...second,args:{...second.args,placement:'new'}}],how,()=>undefined)[1].requirement).toBe('unverified_follow_up');
 });
 it('binds only the explicitly requested visible summary count',()=>{
  const goal='summarize it in five points';
  const summary={id:'o1',capability:'summarize_page',source:goal,dependsOn:[],args:{instruction:goal}};
  expect(bindObjectiveAuthority([summary],goal,()=>undefined)[0].authority).toEqual({kind:'summary',count:5});
  const excessive='summarize it in nine points';
  expect(bindObjectiveAuthority([{...summary,source:excessive,args:{instruction:excessive}}],excessive,()=>undefined)[0].requirement).toBe('unverified_follow_up');
 });
});
