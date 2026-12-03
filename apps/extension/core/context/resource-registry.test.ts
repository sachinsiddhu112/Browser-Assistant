import {describe,expect,it} from 'vitest';
import {BrowserResourceRegistry,SessionResources,sessionResourceKey,type LiveResource} from './resource-registry';

const current=(overrides:Partial<LiveResource>={}):LiveResource=>({
 browserSessionId:'browser-a',windowId:1,tabId:3,documentId:'document-a',origin:'https://example.com',
 permission:true,blocked:false,observedAt:100,...overrides,
});
describe('browser resource registry',()=>{
 it('preserves one document identity and independent task relationships without raw content',()=>{
  const scope=new BrowserResourceRegistry('browser-a',()=>100);
  const actual=current({}) as LiveResource&{url:string;privateText:string};
  actual.url='https://example.com/private?token=remove';actual.privateText='Private content';
  const first=scope.record(actual,'first','private')!;
  const second=scope.record(current(),'second','public')!;
  expect(first.id).toBe(second.id);
  expect(scope.listForTask('first')).toMatchObject([{classification:'private'}]);
  expect(scope.listForTask('second')).toHaveLength(1);
  expect(JSON.stringify(second)).not.toMatch(/token|Private content|\/private/);
 });
 it('does not select stale, revoked, blocked, cross-session, or replaced bindings',()=>{
  const registry=new BrowserResourceRegistry('browser-a',()=>101);
  const resource=registry.record(current(),'task')!;
  expect(registry.select(resource.id,current({observedAt:99}))).toBeUndefined();
  expect(registry.select(resource.id,current({browserSessionId:'browser-b'}))).toBeUndefined();
  expect(registry.select(resource.id,current({windowId:2}))).toBeUndefined();
  expect(registry.select(resource.id,current())).toMatchObject({id:resource.id});
  expect(registry.select(resource.id,current({documentId:'document-b',observedAt:101}))).toBeUndefined();
  expect(registry.get(resource.id)?.status).toBe('navigated');
  expect(registry.select(resource.id,current())).toBeUndefined();
  const next=registry.record(current({documentId:'document-b',observedAt:101}),'task')!;
  expect(registry.record(current(),'stale-task')).toBeUndefined();
  expect(registry.select(next.id,current({documentId:'document-b',permission:false,observedAt:101}))).toBeUndefined();
  expect(registry.get(next.id)?.status).toBe('invalidated');
  expect(registry.record(current({blocked:true}),'blocked-task')).toBeUndefined();
 });
 it('tracks activation without making inactive documents executable from history',()=>{
  const registry=new BrowserResourceRegistry('browser-a',()=>100);
  const former=registry.record(current({active:true}),'task')!;
  const latter=registry.record(current({tabId:9,active:true}),'task')!;
  expect(registry.get(former.id)?.status).toBe('inactive');
  expect(registry.get(latter.id)?.status).toBe('active');
  expect(registry.select(former.id,current({active:false}))).toMatchObject({status:'inactive'});
  registry.markActiveTab(1,3);
  expect(registry.get(former.id)?.status).toBe('active');
  expect(registry.get(latter.id)?.status).toBe('inactive');
 });
 it('keeps closed records historical and temporary context can be cleared',()=>{
  const registry=new BrowserResourceRegistry('browser-a',()=>100);
  const item=registry.record(current(),'task')!;
  registry.invalidateTab(3,'closed');
  expect(registry.listForTask('task')).toMatchObject([{status:'closed'}]);
  expect(registry.select(item.id,current())).toBeUndefined();
  registry.clear();
  expect(registry.listForTask('task')).toEqual([]);
 });
});

it('preserves a revocation tombstone and requires a fresh resource after access is restored',()=>{
 const registry=new BrowserResourceRegistry('browser-a',()=>100);
 const previous=registry.record(current(),'task')!;
 registry.invalidateLive();
 expect(registry.get(previous.id)?.status).toBe('invalidated');
 expect(registry.select(previous.id,current())).toBeUndefined();
 const fresh=registry.record(current(),'new-task')!;
 expect(fresh.id).not.toBe(previous.id);
 expect(registry.get(previous.id)?.status).toBe('invalidated');
});

describe('session resource metadata',()=>{
 const chat='00000000-0000-4000-8000-000000000001',task='00000000-0000-4000-8000-000000000002';
 const setup=()=>{
  const rows:Record<string,unknown>={'assistant.chat.1':{id:chat}};
  const storage={
   async get(keys:string|string[]|null){return Object.fromEntries(Object.entries(rows).filter(([key])=>keys===null||(Array.isArray(keys)?keys.includes(key):keys===key)))},
   async set(items:Record<string,unknown>){Object.assign(rows,structuredClone(items))},
   async remove(keys:string|string[]){for(const key of Array.isArray(keys)?keys:[keys])delete rows[key]},
  };
  const store=()=>new SessionResources(storage,async fn=>fn());
  return {rows,store};
 };
 it('restores a resource across panel recreation but requires fresh binding',async()=>{
  const {store}=setup(),registry=await store().open(1,chat);
  const binding=current({browserSessionId:registry.browserSessionId,observedAt:Date.now()});
  const resource=registry.record(binding,task)!;
  await store().remember(chat,resource);
  const restored=await store().open(1,chat);
  expect(restored.browserSessionId).toBe(registry.browserSessionId);
  expect(restored.get(resource.id)).toMatchObject({taskIds:[task]});
  expect(restored.select(resource.id,{...binding,observedAt:Date.now()})).toMatchObject({id:resource.id});
  expect(restored.select(resource.id,{...binding,permission:false})).toBeUndefined();
 });
 it('preserves navigation invalidation across panel recreation',async()=>{
  const {store}=setup(),registry=await store().open(1,chat);
  const binding=current({browserSessionId:registry.browserSessionId,observedAt:Date.now()});
  const resource=registry.record(binding,task)!;
  await store().remember(chat,resource);
  await store().invalidate(p=>p.tabId===binding.tabId,'navigated');
  await store().remember(chat,resource);
  const restored=await store().open(1,chat);
  expect(restored.get(resource.id)?.status).toBe('navigated');
  expect(restored.select(resource.id,binding)).toBeUndefined();
 });
 it('does not persist private resources or restore a different conversation',async()=>{
  const {rows,store}=setup(),registry=await store().open(1,chat);
  const resource=registry.record(current({browserSessionId:registry.browserSessionId,observedAt:Date.now()}),task,'private')!;
  await store().remember(chat,resource);
  expect((await store().open(1,chat)).get(resource.id)).toBeUndefined();
  const other='00000000-0000-4000-8000-000000000003';
  rows['assistant.chat.1']={id:other};
  expect((await store().open(1,other)).browserSessionId).not.toBe(registry.browserSessionId);
  await store().clear(1);
  expect(rows[sessionResourceKey(1)]).toBeUndefined();
 });
});

it('checks historical route identity, including pushState, and expires old observations',()=>{
 let now=100;
 const registry=new BrowserResourceRegistry('browser-a',()=>now);
 const a='a'.repeat(64),b='b'.repeat(64);
 const first=registry.record(current({sourceKey:a}),'task-a')!;
 expect(registry.selectForRestoration(first.id,current({sourceKey:a}))).toMatchObject({id:first.id});
 expect(registry.selectForRestoration(first.id,current({sourceKey:b}))).toBeUndefined();
 expect(registry.get(first.id)?.status).toBe('navigated');
 const second=registry.record(current({sourceKey:b}),'task-b')!;
 expect(second.id).not.toBe(first.id);
 now+=15*60_000+1;
 expect(registry.selectForRestoration(second.id,current({sourceKey:b,observedAt:now}))).toBeUndefined();
});

it('does not make previously persisted hashless records or malformed hashes executable',()=>{
 const registry=new BrowserResourceRegistry('browser-a',()=>100);
 const old=registry.record(current(),'old-task')!;
 expect(registry.selectForRestoration(old.id,current())).toBeUndefined();
 expect(registry.record(current({sourceKey:'not a URL fingerprint'}),'task')).toBeUndefined();
});
