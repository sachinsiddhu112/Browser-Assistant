import {describe,expect,it} from 'vitest';
import {BrowserResourceRegistry,type LiveResource} from './resource-registry';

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
