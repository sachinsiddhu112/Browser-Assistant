import {describe,expect,it} from 'vitest';
import {classifyDraftFollowup,DraftContinuations} from './draft-continuation';

const target={taskId:'task-1',objectiveId:'draft-1',tabId:7,url:'https://chatgpt.com/',documentId:'doc-abc',observationId:'observation-1',element:'e1',text:'Approved draft'};
const send={observationId:'observation-2',element:'e2'};
function fixture(){
 const values:Record<string,unknown>={};
 let now=1000,queue:Promise<unknown>=Promise.resolve();
 const factory=()=>new DraftContinuations({
  get:async key=>({[key]:structuredClone(values[key])}),
  set:async record=>{Object.assign(values,structuredClone(record))},
  remove:async key=>{delete values[key]},
 },(_key,operation)=>{
  const previous=queue.then(operation);queue=previous.catch(()=>{});return previous;
 },()=>now);
 return {store:factory(),factory,values,expire:()=>{now+=15*60_000}};
}

describe('session draft continuation',()=>{
 it('accounts for a possible write before dispatch and never prepares a second one',async()=>{
  const {store,factory}=fixture();
  const draft=await store.prepare('scope',target);
  expect(draft).toMatchObject({status:'prepared',preWrite:'empty_required',fingerprint:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(await store.markDispatching('scope',draft!.id)).toMatchObject({status:'dispatching'});
  expect(await factory().prepare('scope',target)).toBeNull();
  expect(await factory().markUncertain('scope',draft!.id)).toMatchObject({status:'uncertain'});
  expect(await store.claimSubmission('scope',draft!.id,send)).toBeNull();
  expect(await store.markVerified('scope',draft!.id)).toMatchObject({status:'verified'});
 });
 it('grants only one concurrent submission and converts an interrupted dispatch to read-only checks',async()=>{
  const {store,factory,values}=fixture();
  const d=(await store.prepare('scope',target))!;
  await store.markDispatching('scope',d.id);await store.markVerified('scope',d.id);
  const claims=await Promise.all([store.claimSubmission('scope',d.id,send),factory().claimSubmission('scope',d.id,send)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await factory().load('scope')).toMatchObject({status:'submission_pending',submission:send});
  expect(await factory().discard('scope',d.id)).toBeNull();
  for(let i=1;i<=3;i++)expect(await store.reserveCheck('scope',d.id)).toMatchObject({status:'submission_uncertain',checks:i});
  expect(await store.reserveCheck('scope',d.id)).toBeNull();
  expect(await store.claimSubmission('scope',d.id,send)).toBeNull();
  expect(await store.settleSubmission('scope',d.id,'not_dispatched')).toBeNull();
  await store.settleSubmission('scope',d.id,'verified');
  expect(values).toEqual({});
 });
 it('clears verified-no-effect writes; checks expiry, integrity and scope',async()=>{
  const {store,values,expire}=fixture();
  const draft=(await store.prepare('scope',target))!;
  expect(await store.load('other')).toBeNull();
  await store.markDispatching('scope',draft.id);
  await store.abortWriteBeforeMutation('scope',draft.id);
  expect(values).toEqual({});
  await store.prepare('scope',target);
  (values['ba-draft-session:scope'] as {text:string}).text='different';
  expect(await store.load('scope')).toBeNull();
  await store.prepare('scope',target);
  expire();
  expect(await store.load('scope')).toBeNull();
  expect(values).toEqual({});
  await expect(store.prepare('scope',{...target,text:'my password is private'})).rejects.toThrow('safely');
 });
 it('matches clear follow-ups without treating broad requests as a send',()=>{
  expect(classifyDraftFollowup('Okay now hit the button to generate the post.')).toBe('submit');
  expect(classifyDraftFollowup('Please send that prompt.')).toBe('submit');
  expect(classifyDraftFollowup('Check the original submission.')).toBe('check_submission');
  expect(classifyDraftFollowup('Check whether my prompt was sent.')).toBe('check_submission');
  expect(classifyDraftFollowup('Please submit it now.')).toBe('submit');
  expect(classifyDraftFollowup('Check whether my prompt was sent and send it again.')).toBeNull();
  for(const goal of ['send an email','open ChatGPT and generate a post','do not send it','generate three new drafts','okay'])
   expect(classifyDraftFollowup(goal)).toBeNull();
 });
});
