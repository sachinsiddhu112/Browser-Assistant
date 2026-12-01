import type {Page} from '@playwright/test';
import type {AgentContext,AgentDecision} from '../../packages/shared/src/agent';

export async function stubAgentPlan(page:Page,steps:Record<string,AgentDecision[]>){
 await page.evaluate(steps=>{
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
   availability:async()=> 'available',
   create:async()=>{
    let index=0;
    return {destroy(){},prompt:async(raw:string)=>{
     const context=JSON.parse(raw) as AgentContext;
     const decision=steps[context.goal]?.[index++];
     if(!decision)throw Error('No unified fixture decision for this step');
     return JSON.stringify({decision});
    }};
   },
  }});
 },steps);
}
