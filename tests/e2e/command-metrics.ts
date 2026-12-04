import type {TestInfo} from '@playwright/test';

type Counts=Partial<Record<'verifiedObjectives'|'tabsCreated'|'navigationsObserved'|'playbacksVerified'|
 'submissionsObserved'|'responsesVerified'|'cloudRequests'|'onDeviceRequests'|'readRows'|'readPages'|'resultItems'|'summaryPoints'|
 'muteChangesVerified'|'zoomChangesVerified',number>>;
type Outcome='completed'|'partial'|'blocked'|'uncertain';

/** Only attach already asserted measurements. Do not include the command,
 * fixture URLs, provider requests, outcomes' raw text or full diagnostics. */
export function measureCommand(){
 const start=performance.now();
 return (info:TestInfo,id:string,outcome:Outcome,counts:Counts)=>info.attach('verified-browser-command-metrics-v2',{
  contentType:'application/json',
  body:JSON.stringify({id,outcome,taskResultMs:Math.round(performance.now()-start),...counts}),
 });
}
