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
});
