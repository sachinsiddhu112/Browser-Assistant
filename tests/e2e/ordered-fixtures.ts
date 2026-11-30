import type {Page} from '@playwright/test';

type Step={action:string;value:string|null;tab:'new'|'current'|'default'};
export const step=(action:string,value:string|null=null,tab:Step['tab']='default'):Step=>({action,value,tab});
export async function stubOrderedPlan(page:Page,plans:Record<string,Step[]>){
 await page.evaluate(data=>{
  const world=globalThis as any;
  const original=world.LanguageModel;
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
   availability:async()=> 'available',
   create:async (options:{initialPrompts:{content:string}[]})=>{
    if(!options.initialPrompts[0]?.content.includes('Plan the newest user command')){
     if(!original?.create)throw Error('Fixture has no page model.');
     return original.create(options);
    }
    return {destroy:()=>{},prompt:async(raw:string)=>{
     const {goal}=JSON.parse(raw);
     const steps=data[goal];
     if(!steps)throw Error('No test plan fixture for '+goal);
     return JSON.stringify({steps,question:null,resume:false});
    }};
   },
  }});
 },plans);
}
