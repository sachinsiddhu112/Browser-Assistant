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

it('exports only stable private-safe metrics on the terminal assistant turn after the exact user turn',()=>{
 const url='https://chatgpt.com/c/criteria';
 class PlainResponse {
  innerText='A clear response.';
  textContent=this.innerText;
  children=[];
  childNodes=[];
  status='complete';
  getAttribute(name:string){return name==='data-message-author-role'?'assistant':name==='data-message-status'?this.status:null}
  querySelectorAll(){return []}
  querySelector(){return null}
  closest(){return null}
  getClientRects(){return [{}]}
  checkVisibility(){return true}
 }
 const response=new PlainResponse();
 const user={getAttribute:(name:string)=>name==='data-message-author-role'?'user':null,textContent:'exact approved prompt'};
 let busy=false;
 vi.stubGlobal('HTMLElement',PlainResponse);
 vi.stubGlobal('location',{href:url});
 vi.stubGlobal('document',{querySelectorAll:()=>[user,response],querySelector:()=>busy?{}:null});
 try{
  const criteria={kind:'length' as const,limit:18,exclusive:true};
  const read=(prompt='exact approved prompt')=>captureResponseEvidence(url,prompt,criteria);
  const initial=read();
  expect(initial?.metrics).toEqual({asciiLength:17});
  expect(initial?.responseTurnKey).toBe(read()?.responseTurnKey);
  response.innerText='A short response.';
  expect(read()?.metrics).toEqual(initial?.metrics);
  expect(read()?.responseTurnKey).not.toBe(initial?.responseTurnKey);
  response.innerText='A clear response.';
  expect(JSON.stringify(initial)).not.toMatch(/A clear response|exact approved prompt/);
  expect(read('different prompt')?.metrics).toBeUndefined();
  busy=true;expect(read()?.metrics).toBeUndefined();busy=false;
  response.status='cancelled';expect(read()?.metrics).toBeUndefined();response.status='complete';
  for(const value of ['https://example.com', 'example.com', 'An emoji 🎉', 'First line\nSecond line']){
   response.innerText=value;expect(read()?.metrics).toBeUndefined();
  }
  const weighted={...criteria,counting:'x_weighted' as const};
  response.innerText='早安，世界';
  expect(captureResponseEvidence(url,'exact approved prompt',weighted)?.metrics).toBeUndefined();
  response.innerText='早安, cafe\u0301!';
  expect(captureResponseEvidence(url,'exact approved prompt',weighted)?.metrics).toEqual({xWeightedLength:11});
  for(const value of ['https://example.com','x.中国','127.0.0.1','Good morning 🚀','1\uFE0F\u20E3','a\u200db','Good morning\nEverywhere']){
   response.innerText=value;
   expect(captureResponseEvidence(url,'exact approved prompt',weighted)?.metrics).toBeUndefined();
  }
 }finally{vi.unstubAllGlobals()}
});
