import {expect,it} from 'vitest';
import {buildCommitIdentity,diagnosticBuildReport} from './diagnostic-build';

it('reports a full source revision and a versioned diagnostic envelope',()=>{
 const sha='a67b06c6c1136ac636ff530f52b562e914edc26d';
 expect(diagnosticBuildReport('0.11.0',sha.toUpperCase(),[])).toMatchObject({
  extensionVersion:'0.11.0',buildCommit:sha,buildCommitStatus:'verified_checkout',clientContractVersion:1,events:[],metrics:{scope:'retained_events',eventCount:0,terminal:null},
 });
});
it.each([null,undefined,'a67b06c', 'https://example.org/private', 'a'.repeat(41),{sha:'a'.repeat(40)}])('never exports an unverified build identifier: %s',value=>{
 expect(buildCommitIdentity(value)).toBeUndefined();
 expect(diagnosticBuildReport('0.11.0',value,[])).toMatchObject({buildCommit:null,buildCommitStatus:'unavailable'});
});

it('exports approved structural metadata without arguments or invalid values hidden under known keys',()=>{
 const privateText='https://example.org/private?q=PRIVATE_PAGE_TEXT';
 const taskId='93ace01d-e3ff-f63b-cee4-7e853bf15964';
 const polluted={
  provider:'cloud',action:'send_prompt',stage:'verification',verification:'uncertain',recovery:1,
  taskId,objectiveId:'o1',objective:'send_prompt',objectiveRevision:2,requirementId:'submission_confirmed',
  code:'RECONCILIATION_REQUIRED',dispatchState:'uncertain',sideEffect:'possible',outcomeAttempt:2,
  url:privateText,text:privateText,arguments:{query:privateText},correlationId:privateText,backendBuildCommit:privateText,
 } as const;
 const invalid={...polluted,action:privateText};
 const report=diagnosticBuildReport('0.11.0',null,[polluted,invalid as unknown as typeof polluted]);
 expect(JSON.parse(JSON.stringify(report)).events).toEqual([{
  provider:'cloud',action:'send_prompt',stage:'verification',verification:'uncertain',recovery:1,
  taskId,objectiveId:'o1',objective:'send_prompt',objectiveRevision:2,requirementId:'submission_confirmed',
  code:'RECONCILIATION_REQUIRED',dispatchState:'uncertain',sideEffect:'possible',outcomeAttempt:2,
 }]);
 expect(JSON.stringify(report)).not.toContain('PRIVATE_PAGE_TEXT');
});

it('keeps structural inference reasons and rejects arbitrary strings in that slot',()=>{
 const event={provider:'on-device',action:'plan',stage:'planning',verification:'not_attempted',recovery:0} as const;
 const permitted={...event,inferenceReason:'semantic_reference_resolution' as const};
 const report=diagnosticBuildReport('0.11.0',null,[permitted,{...event,inferenceReason:'private arbitrary text'} as unknown as typeof permitted]);
 expect(report.events[0].inferenceReason).toBe('semantic_reference_resolution');
 expect(report.events[1].inferenceReason).toBeUndefined();
 expect(JSON.stringify(report)).not.toContain('private arbitrary text');
});
