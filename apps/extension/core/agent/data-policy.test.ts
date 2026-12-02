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
