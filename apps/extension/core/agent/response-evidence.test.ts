import {expect,it,vi} from 'vitest';
import {SubmittedTurnEvidence} from '@browser-assistant/shared';
import {captureResponseEvidence} from './response-evidence';

it('pins the exact observed user turn without using transcript text as its identity',()=>{
 const url='https://chatgpt.com/c/fixture';
 const turn=()=>({getAttribute:(name:string)=>name==='data-message-author-role'?'user':null,textContent:'same prompt'});
 const original=turn();
 let current=original;
 vi.stubGlobal('location',{href:url});
 vi.stubGlobal('document',{querySelectorAll:()=>[current],querySelector:()=>null});
 try{
  const first=captureResponseEvidence(url,'same prompt');
  expect(first).toMatchObject({promptMatches:true,userTurnKey:expect.any(String)});
  expect(captureResponseEvidence(url,'same prompt')?.userTurnKey).toBe(first?.userTurnKey);
  current=turn();
  expect(captureResponseEvidence(url,'same prompt')?.userTurnKey).not.toBe(first?.userTurnKey);
  expect(captureResponseEvidence('https://chatgpt.com/c/other','same prompt')).toBeNull();
 }finally{vi.unstubAllGlobals()}
});

it('accepts only structural submitted-turn evidence',()=>{
 const base={taskId:crypto.randomUUID(),submitObservationId:'obs',turnKey:crypto.randomUUID(),previousUserCount:1,
  page:{tabId:3,windowId:4,documentId:'unique',sourceKey:'a'.repeat(64)}};
 expect(SubmittedTurnEvidence.safeParse(base).success).toBe(true);
 expect(SubmittedTurnEvidence.safeParse({...base,prompt:'Private prompt'}).success).toBe(false);
 expect(SubmittedTurnEvidence.safeParse({...base,page:{...base.page,url:'https://example.com'}}).success).toBe(false);
});
