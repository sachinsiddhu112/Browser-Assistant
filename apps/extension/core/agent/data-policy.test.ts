import {expect,it} from 'vitest';
import {privateInferenceIntent} from './data-policy';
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
