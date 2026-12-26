import {afterEach,describe,expect,it,vi} from 'vitest';
import {matchesDestination} from './conversation-navigation';
import {automaticallyNavigate,automaticallyClick,automaticallyMedia} from './conversation-authorization';
import {ConversationTask,isTaskResume} from './conversation-task';
import {speechResponse} from './conversation-format';
import {describeSnapshot,type PageSnapshot} from './conversation-perception';
afterEach(()=>vi.unstubAllGlobals());
describe('navigation and authorization',()=>{
 it('accepts canonical site landings without accepting a different resource or arbitrary redirect',()=>{
  expect(matchesDestination('https://x.com/','https://x.com/home')).toBe(true);
  expect(matchesDestination('https://example.org/','https://unrelated.example.org/home')).toBe(false);
  expect(matchesDestination('https://example.org/requested','https://example.org/other')).toBe(false);
  expect(matchesDestination('https://www.youtube.com/results?search_query=react%20roadmap','https://www.youtube.com/results?search_query=react+roadmap')).toBe(true);
  expect(matchesDestination('https://www.youtube.com/watch?v=abcdefghijk','https://www.youtube.com/watch?v=lmnopqrstuv')).toBe(false);
 });
 it('authorizes explicit low-risk objectives without a named-site allowlist',()=>{
  expect(automaticallyNavigate('Open X in a new background tab and go to notifications','https://x.com/','navigate',false)).toBe(true);
  expect(automaticallyNavigate('Open FableCloud in a new tab','https://fablecloud.example/','navigate',false)).toBe(true);
  expect(automaticallyNavigate('Open an unfamiliar site in a new tab','https://new-example.org/','navigate',false)).toBe(false);
  expect(automaticallyNavigate('Open https://example.org/','https://different.org/','navigate',false)).toBe(false);
  const nav={role:'link',name:'Notifications',href:'https://x.com/notifications'};
  expect(automaticallyClick('Open X and go to notifications',nav,'https://x.com/home')).toBe(true);
  expect(automaticallyClick('Open X and go to notifications',{...nav,name:'Publish',role:'button'},'https://x.com/home')).toBe(false);
  expect(automaticallyClick('Go to notifications',{...nav,href:'https://evil.org/notifications'},'https://x.com/home')).toBe(false);
  expect(automaticallyClick('Open Notifications',{...nav,formDestination:'https://x.com/post'},'https://x.com/home')).toBe(false);
  expect(automaticallyMedia('okay play it','play')).toBe(true);
  expect(automaticallyMedia('do not play it','play')).toBe(false);
 });
});
describe('checkpoint continuation',()=>{
 const install=()=>{
  const store:Record<string,unknown>={};
  vi.stubGlobal('browser',{storage:{session:{get:async(key:string)=>({[key]:store[key]}),set:async(data:Record<string,unknown>)=>Object.assign(store,data),remove:async(key:string)=>delete store[key]}},tabs:{get:async()=>({windowId:1,incognito:false,url:'https://example.org/home'})}});
 };
 it('persists verified operations without raw DOM, resumes with fresh execution and prevents replay',async()=>{
  install();const task=new ConversationTask(1),execution=crypto.randomUUID();
  await task.start(execution,'Open Example and go to home');
  const open={id:'a',name:'navigate' as const,args:{url:'https://example.org/',newTab:true}};
  expect(await task.before(open,5)).toBe(true);
  await task.after(open,{id:'a',status:'ok',observation:{text:'Destination loaded. {"body":"PRIVATE FIXTURE BODY"}'}},7);
  const plan={id:'p',name:'task_plan' as const,args:{remaining:['Go to home']}};
  await task.before(plan,7);await task.after(plan,{id:'p',status:'ok',observation:{text:'Plan recorded'}},7);
  await task.interrupted('TASK_LIMIT_REACHED',50);
  const restored=new ConversationTask(1);await restored.load();expect(restored.summary()).toContain('50/50');
  expect(restored.summary()).not.toContain('PRIVATE FIXTURE BODY');
  const resumed=await restored.resume(crypto.randomUUID());
  expect(resumed).toMatchObject({blocked:false,goal:'Open Example and go to home',tab:7});
  expect(await restored.before({...open,id:'again'},7)).toBe(false);
  expect(isTaskResume('continue')).toBe(true);
 });
 it('does not resume a mutation of unknown outcome after disconnection',async()=>{
  install();const task=new ConversationTask(1);await task.start(crypto.randomUUID(),'Publish the post');
  await task.before({id:'a',name:'click',args:{ref:'e1',snapshot:'s1'}},5);
  await task.interrupted('CONNECTION_INTERRUPTED',2);
  expect(await task.resume(crypto.randomUUID())).toMatchObject({blocked:true});
 });
});
it('speaks plain finalized text without markdown or html entities',()=>{
 expect(speechResponse('**Notifications**\n- Open [the tab](https://x.com) &amp; check it.')).toBe('Notifications Open the tab & check it.');
 expect(speechResponse('\\*\\*Hello\\*\\* &#x1F600;')).toBe('Hello 😀');
});
it('includes allowed account page body and non-navigation controls',()=>{
 const snap={id:'s',tabId:1,documentId:'d',url:'https://x.com/messages',title:'Private DM from Alice',body:'PRIVATE SECRET',viewport:{width:800,height:600,scrollX:0,scrollY:0},revision:1,sensitive:false,elements:[
  {ref:'e1',name:'Home',role:'link',navigation:true,fingerprint:'f',editable:false,rect:{x:0,y:0,width:10,height:10}},
  {ref:'e2',name:'PRIVATE MESSAGE',role:'link',fingerprint:'f',editable:false,rect:{x:0,y:0,width:10,height:10}}
 ]} satisfies PageSnapshot;
 const text=describeSnapshot(snap).text;expect(text).toContain('Home');expect(text).toContain('PRIVATE MESSAGE');expect(text).toContain('PRIVATE SECRET');expect(text).toContain('Alice');
});

it('does not request approvals for a verified search field or a relevant observed cross-origin search result',async()=>{
 const {automaticallySearchInput,namedSearchProvider}=await import('./conversation-authorization');
 const field={role:'searchbox',name:'Search',editable:true,searchField:true};
 expect(automaticallySearchInput('Search YouTube for chai aur code',field,'chai aur code')).toBe(true);
 expect(automaticallySearchInput('Search YouTube for chai aur code',field,'upgrad')).toBe(false);
 expect(automaticallySearchInput('Search for example',{...field,searchField:false},'example')).toBe(false);
 expect(automaticallyClick('Search NestJS documentation and open official documentation',{name:'Documentation | NestJS',role:'link',href:'https://docs.nestjs.com/'},'https://www.google.com/search?q=nestjs')).toBe(true);
 expect(automaticallyClick('Open NestJS documentation',{name:'Delete account',role:'link',href:'https://docs.nestjs.com/delete'},'https://www.google.com/search?q=nestjs')).toBe(false);
 expect(namedSearchProvider('No, do google search instead')).toBe('google');
});
it('can finalize a verified simple navigation without an extra provider call',async()=>{
 const store:Record<string,unknown>={};
 vi.stubGlobal('browser',{storage:{session:{get:async(key:string)=>({[key]:store[key]}),set:async(data:Record<string,unknown>)=>Object.assign(store,data),remove:async(key:string)=>delete store[key]}},tabs:{get:async()=>({windowId:1,active:false,incognito:false,url:'https://docs.nestjs.com/'})}});
 const task=new ConversationTask(1);await task.start(crypto.randomUUID(),'Okay now open official docs');
 const call={id:'click',name:'click' as const,args:{ref:'e1',snapshot:'s'}};
 await task.before(call,5);await task.after(call,{id:call.id,status:'ok',observation:{text:'Link destination verified. {"url":"https://docs.nestjs.com/","title":"NestJS Documentation"}'}},5);
 await task.interrupted('GLOBAL_LIMIT_REACHED',5);
 expect(task.verifiedCompletion()).toContain('docs.nestjs.com');
 expect(task.summary()).not.toContain('Say "continue"');
});
it('keeps a compound playback goal incomplete when only navigation was verified',async()=>{
 const task=new ConversationTask(1);await task.start(crypto.randomUUID(),'Open YouTube and play the latest video');
 const call={id:'open',name:'navigate' as const,args:{url:'https://www.youtube.com/'}};
 await task.before(call,5);await task.after(call,{id:call.id,status:'ok',observation:{text:'Destination loaded.'}},5);
 await task.interrupted('GLOBAL_LIMIT_REACHED',5);
 expect(task.verifiedCompletion()).toBeUndefined();
});
it('does not reuse the former search query after an explicit corrected query',async()=>{
 const {matchesExplicitSearchQuery}=await import('./conversation-authorization');
 expect(matchesExplicitSearchQuery('No, do Google search for agents-kart','chai aur code')).toBe(false);
 expect(matchesExplicitSearchQuery('Search for NestJS documentation and open official docs','NestJS documentation')).toBe(true);
 expect(matchesExplicitSearchQuery('Open Google in a new tab, search for NestJS documentation, list the first three results, and open the second result.','NestJS documentation')).toBe(true);
 expect(matchesExplicitSearchQuery('Open a new tab, search for React official documentation, open the official website, find the section about useEffect, and summarize it in five points.','React official documentation')).toBe(true);
 expect(matchesExplicitSearchQuery('Open GitHub in a new tab, search for NestJS repositories, identify three repositories with the most stars among the results','NestJS')).toBe(true);
 expect(automaticallyNavigate('Search Google for agents-kart','https://www.google.com/search?q=agents-kart','navigate',false)).toBe(true);
});

it('normalizes harmless search spacing without authorizing a different subject',async()=>{
 const {automaticallySearchInput,matchesExplicitSearchQuery}=await import('./conversation-authorization');
 const goal='Search for ReactJS learning roadmap';
 expect(automaticallySearchInput(goal,{name:'Search',role:'searchbox',editable:true,searchField:true},'React JS learning roadmap')).toBe(true);
 expect(matchesExplicitSearchQuery(goal,'react js learning roadmap')).toBe(true);
 expect(matchesExplicitSearchQuery(goal,'upgrad')).toBe(false);
 expect(isTaskResume('yes give me the remaining pricing')).toBe(true);
 expect(isTaskResume('no search Google instead')).toBe(false);
});

it('resumes a routine uncertain operation with the prior goal and evidence, not a completed write',async()=>{
 const store:Record<string,unknown>={};
 vi.stubGlobal('browser',{storage:{session:{get:async(key:string)=>({[key]:store[key]}),set:async(data:Record<string,unknown>)=>Object.assign(store,data),remove:async(key:string)=>delete store[key]}},tabs:{get:async()=>({windowId:1,url:'https://example.org/home'})}});
 const task=new ConversationTask(1);await task.start(crypto.randomUUID(),'Read six items');
 const click={id:'nav',name:'click' as const,args:{ref:'e1',snapshot:'s1',purpose:'navigate'}};
 await task.before(click,5);await task.after(click,{id:'nav',status:'uncertain',effect:'routine',observation:{text:'Check current page'}},5);
 await task.interrupted('UNFINISHED_OBJECTIVES',7);
 expect(task.interruptedContext()).toContain('Read six items');
 expect(await task.resume(crypto.randomUUID())).toMatchObject({blocked:false,goal:'Read six items'});
});

it('authorizes navigation to an observed receipt when the goal is to review it, not publishing',()=>{
 const link={name:'Application confirmation',role:'link',href:'https://example.org/account/thread'};
 expect(automaticallyClick('Review one ambiguous application confirmation',link,'https://example.org/account')).toBe(true);
 expect(automaticallyClick('Review one ambiguous application confirmation',{name:'Send message',role:'button'},'https://example.org/account')).toBe(false);
});
