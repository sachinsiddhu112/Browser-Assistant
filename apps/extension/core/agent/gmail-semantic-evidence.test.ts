import {expect,it} from 'vitest';
import {verifyMailSemanticEvidence} from './gmail-semantic-evidence';

const day='2026-12-05';
const evidence={day,excerpts:['We acknowledge receipt of your job application.','Hiring organisation: Example Labs.']};
const response={classification:'application_received',employer:'Example Labs',employerRef:1,confirmationRef:0};
const verify=(overrides:Partial<typeof response>={},source=evidence,date=day)=>
 verifyMailSemanticEvidence(JSON.stringify({...response,...overrides}),source,date);

it('accepts exact employer and receipt references on the verified day',()=>{
 expect(verify()).toBe('Example Labs');
 expect(verify({},evidence,'2026-12-04')).toBeUndefined();
});

it('rejects bad references, hallucinations, competing employers and platforms',()=>{
 expect(verify({employerRef:0})).toBeUndefined();
 expect(verify({confirmationRef:1})).toBeUndefined();
 expect(verify({employer:'Invented Inc'})).toBeUndefined();
 expect(verify({}, {...evidence,excerpts:[...evidence.excerpts,'Prospective employer: Another Co']})).toBeUndefined();
 expect(verify({employer:'Workday'},{day,excerpts:[evidence.excerpts[0],'Hiring company: Workday']})).toBeUndefined();
 expect(verifyMailSemanticEvidence(JSON.stringify({...response,url:'https://example.org'}),evidence,day)).toBeUndefined();
});
