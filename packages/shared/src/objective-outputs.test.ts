import {describe,expect,it} from 'vitest';
import {ObjectiveInput,ObjectiveOutputReference} from './objective-outputs';

describe('typed objective input views and derived arguments',()=>{
 const source={type:'objective_output',objectiveId:'o3',revision:2,outputKey:'read_page',evidence:'section'};
 const derived={type:'derived_section_query',source,destination:'youtube',transform:'section_heading_tutorials',disclosure:'review_exact_query'};
 it('structurally separates literal, local resource, and reviewed derived inputs',()=>{
  expect(ObjectiveInput.parse(derived)).toEqual(derived);
  const google={...derived,destination:'google',transform:'section_heading'};
  expect(ObjectiveInput.parse(google)).toEqual(google);
  expect(ObjectiveInput.parse({type:'literal',value:'Storage limits'})).toMatchObject({type:'literal'});
  expect(ObjectiveInput.parse({type:'context_resource',resourceId:crypto.randomUUID()})).toMatchObject({type:'context_resource'});
 });
 it('does not accept a model selector, alternate sink, private payload or unreviewed transform',()=>{
  for(const candidate of [
   {...derived,source:{...source,evidence:'heading'}},
   {...derived,source:{...source,outputKey:'page'}},
   {...derived,source:{...source,selector:'main'}},
   {...derived,destination:'google'},
   {...derived,transform:'section_heading'},
   {...derived,disclosure:'skip_review'},
   {...derived,transform:'entire_section'},
   {...derived,text:'private payload'},
  ])expect(ObjectiveInput.safeParse(candidate).success).toBe(false);
  expect(ObjectiveOutputReference.safeParse({...source,outputKey:'collection'}).success).toBe(false);
 });
});
