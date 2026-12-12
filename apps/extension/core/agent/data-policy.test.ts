import {expect,it} from 'vitest';
import {plannerTabs,privateInferenceIntent,publicObjectiveDisclosure} from './data-policy';
it('does not treat a public service or email-themed website name as private data',()=>{
 expect(privateInferenceIntent('Open Gmail in new tab')).toBeUndefined();
 expect(privateInferenceIntent('Open the Email Geeks website')).toBeUndefined();
});
it('keeps private operands, secrets and incognito requests out of cloud inference',()=>{
 expect(privateInferenceIntent('Open Gmail in new tab and check in which companies I applied today for job')).toBe('private_mail');
 expect(privateInferenceIntent('Find Itron job application emails')).toBe('private_mail');
 expect(privateInferenceIntent('List items from my account')).toBe('private_mail');
 expect(privateInferenceIntent('Type the API key')).toBe('credentials');
 expect(privateInferenceIntent('Open a new tab',true)).toBe('incognito');
 expect(privateInferenceIntent('Check the next page',false,true)).toBe('private_mail');
});

it('isolates only explicitly bound, current public lanes within a private task',async()=>{
 const {objectiveInferenceRoute,privateInferenceSurface}=await import('./data-policy');
 const wholeGoal='Open React documentation, then read my inbox';
 const source='Open React documentation';
 expect(objectiveInferenceRoute({wholeGoal,source})).toEqual({goal:source,cloud:'none'});
 expect(objectiveInferenceRoute({wholeGoal,source,provenPublicLane:'navigation'})).toEqual({goal:source,cloud:'navigation'});
 expect(objectiveInferenceRoute({wholeGoal,source:'read my inbox',provenPublicLane:'navigation'}).cloud).toBe('none');
 expect(objectiveInferenceRoute({wholeGoal,source:'Open Vue',provenPublicLane:'navigation'}).cloud).toBe('none');
 expect(objectiveInferenceRoute({wholeGoal,source,provenPublicLane:'navigation',privateSurface:privateInferenceSurface('https://service.example/account/profile')}).cloud).toBe('none');
 expect(objectiveInferenceRoute({wholeGoal,source,provenPublicLane:'navigation',incognito:true}).cloud).toBe('none');
 expect(objectiveInferenceRoute({wholeGoal:'Open React documentation, then search Vite',source:'search Vite'})).toEqual({goal:'search Vite',cloud:'scoped'});
 expect(privateInferenceSurface('https://react.dev/reference/react')).toBe(false);
});

it('permits only a verbatim disclosure of eligible public intent and never sends redacted or protected operands',()=>{
 const goal='Search Google for compiler design; then find Handbook on this page';
 expect(publicObjectiveDisclosure(goal)).toBe(true);
 expect(publicObjectiveDisclosure(goal,{incognito:true})).toBe(false);
 expect(publicObjectiveDisclosure(goal,{privateSurface:true})).toBe(false);
 for(const protectedGoal of [
  'Read my Gmail inbox', 'Search Google for someone@example.com',
  'Open https://example.com then find Handbook on this page',
  'Search Google for 1234567890', 'Search Google for abcdefghijklmnopqrstuvwx',
  'Find the API key', 'a'.repeat(1001),
 ])expect(publicObjectiveDisclosure(protectedGoal)).toBe(false);
});


it('separates the task from the active tab and projects origins without paths or private sites',()=>{
 expect(plannerTabs([
  {id:1,active:true,url:'https://www.youtube.com/watch?v=private'},
  {id:2,active:false,url:'https://x.com/notifications'},
  {id:3,active:false,url:'https://accounts.google.com/login'},
  {id:4,active:false,url:'https://example.com/',pendingUrl:'https://example.org/'},
 ],2)).toEqual([
  {id:'t1',origin:'https://www.youtube.com',active:true,task:false},
  {id:'t2',origin:'https://x.com',active:false,task:true},
  {id:'t3',origin:null,active:false,task:false},
  {id:'t4',origin:null,active:false,task:false},
 ]);
});
