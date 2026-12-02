import {expect,it} from 'vitest';
import {validateObjectivePlan,verifiesCapability} from './capabilities';

it('accepts independent supported objectives and dependencies in topological order',()=>{
 const rows=[
  {id:'o1',requirement:'navigate',target:'site-1',dependsOn:[]},
  {id:'o2',requirement:'tab',dependsOn:[]},
  {id:'o3',requirement:'draft',dependsOn:['o1','o2']},
 ] as const;
 expect(validateObjectivePlan(rows)).toEqual(rows);
 expect(verifiesCapability('draft','navigate')).toBe(false);
 expect(verifiesCapability('catalog_search','youtube_search')).toBe(true);
});
it('rejects duplicates, cycles, dangling dependencies, and arbitrary target strings',()=>{
 const tab={id:'o1',requirement:'tab',dependsOn:[]} as const;
 expect(()=>validateObjectivePlan([tab,tab])).toThrow();
 expect(()=>validateObjectivePlan([{...tab,dependsOn:['o1']}])).toThrow();
 expect(()=>validateObjectivePlan([{...tab,dependsOn:['o3']}])).toThrow();
 expect(()=>validateObjectivePlan([{...tab,requirement:'navigate',target:'https://example.org'}])).toThrow();
});
