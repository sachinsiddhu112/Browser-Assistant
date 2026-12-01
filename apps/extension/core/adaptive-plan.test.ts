import {expect,it,vi} from 'vitest';
import {Replan,runAdaptive,type AdaptiveState} from './adaptive-plan';
import {prepareOrderedPlan} from './ordered-plan';

const signal=()=>new AbortController().signal;
const step=(action:string,value:string|null=null,tab='default')=>({action,value,tab});
const reply=(...steps:unknown[])=>({steps,question:null,resume:false});
const fixed=(...ops:string[])=>prepareOrderedPlan(reply(...ops.map(x=>step(x))),'Browser controls','typed');

it('uses one model call when every step verifies',async()=>{
 const plan=vi.fn(async()=>fixed('zoom_in','mute','scroll_down'));
 const perform=vi.fn(async()=> 'verified' as const);
 await runAdaptive({plan,perform,signal:signal(),view:async()=> 'web',pendingMail:false,ask:vi.fn()});
 expect(plan).toHaveBeenCalledOnce();expect(perform).toHaveBeenCalledTimes(3);
});

it('replans on a deviation with completed and remaining operation identifiers',async()=>{
 let view:'web'|'blank'='web',opened=false;
 const plan=vi.fn(async(s:AdaptiveState)=>s.completed.length?fixed('new_tab'):fixed('zoom_in','previous_tab','mute'));
 const performed:string[]=[];
 await runAdaptive({plan,view:async()=>view,signal:signal(),pendingMail:false,ask:vi.fn(),perform:async s=>{
  if(s.kind!=='native')throw Error('Expected browser control');
  performed.push(s.command);
  if(s.command==='Previous tab'&&!opened){opened=true;view='blank';throw new Replan('destination_changed','changed',true)}
  return 'verified';
 }});
 expect(performed).toEqual(['Zoom in','Previous tab','Open a blank new tab']);
 expect(plan.mock.calls[1][0]).toEqual({view:'blank',completed:[{action:'zoom_in',outcome:'verified'},{action:'previous_tab',outcome:'destination_changed'}],remaining:['mute'],pendingMail:false});
});

it('replans invalid model output before acting, without repeating opaque failures',async()=>{
 const plan=vi.fn(async(s:AdaptiveState)=>{if(!s.completed.length)throw new Replan('invalid_plan','repair');return fixed('mute')});
 const perform=vi.fn(async()=>{throw new Error('Tab control failed')});
 await expect(runAdaptive({plan,perform,view:async()=> 'web',signal:signal(),pendingMail:false,ask:vi.fn()})).rejects.toThrow('Tab control failed');
 expect(perform).toHaveBeenCalledTimes(1);expect(plan).toHaveBeenCalledTimes(2);
});

it('allows implicit mailbox navigation, validates the anchor, and requires a bound continuation',()=>{
 const s=reply(step('ensure_site','Gmail','new'),step('mail_find_application','Itron'));
 const goal='Can you look up my job application from Itron?';
 expect(prepareOrderedPlan(s,goal,'typed',undefined,{mailFlow:true}).steps).toMatchObject([
  {kind:'open',reuse:true,site:{origin:'https://mail.google.com'}},{kind:'mail-find',query:'Itron',application:true},
 ]);
 expect(()=>prepareOrderedPlan(s,'Open Gmail in a new tab and look for Itron','typed',undefined,{mailFlow:true})).toThrow(/explicitly/);
 expect(()=>prepareOrderedPlan(reply(step('mail_find','Rubrik')),goal,'typed')).toThrow(/requested mail search term/);
 expect(()=>prepareOrderedPlan(reply(step('mail_next')),goal,'typed')).toThrow(/no approved/);
 expect(prepareOrderedPlan({...reply(step('mail_next')),resume:true},'Yes, check the next page','typed',{request:goal,page:{},mail:{}}).steps).toEqual([{kind:'mail-next'}]);
});

it('permits a semantically phrased page operation but not a new address or changed literal text',()=>{
 expect(prepareOrderedPlan(reply(step('page_task','Open the second visible result')),'Take me to result number two','typed').steps)
  .toEqual([{kind:'page',goal:'Open the second visible result'}]);
 expect(()=>prepareOrderedPlan(reply(step('page_task','Open https://other.example')),'Look at this','typed')).toThrow(/unverified destination/);
 expect(()=>prepareOrderedPlan(reply(step('type_search','different text')),'Type my exact text','typed')).toThrow(/changed words/);
});

it('uses a bounded repair instead of replaying a completed action',async()=>{
 const plan=vi.fn(async(s:AdaptiveState)=>{
  if(!s.completed.length)return fixed('zoom_in','mute');
  if(s.completed.some(x=>x.outcome==='invalid_plan'))return fixed('mute');
  return fixed('zoom_in','mute');
 });
 const acts:string[]=[];
 await runAdaptive({plan,view:async()=> 'web',signal:signal(),pendingMail:false,ask:vi.fn(),perform:async s=>{
  if(s.kind!=='native')throw Error('Expected native operation');
  acts.push(s.command);
  if(s.command==='Mute this tab'&&acts.length===2)throw new Replan('tab_changed','rebind');
  return 'verified';
 }});
 expect(acts).toEqual(['Zoom in','Mute this tab','Mute this tab']);
 expect(plan).toHaveBeenCalledTimes(3);
});
