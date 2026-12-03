import {describe,expect,it,vi} from 'vitest';
import {captureApplicationEvidence,mailboxPage,mailPreviewCount,privateMailbox,requestsTodayApplications} from './private-mail';
describe('local inbox preview',()=>{
 it('recognizes common count and preview requests without interpreting mutations',()=>{
  expect(mailPreviewCount('read first five mails')).toBe(5);
  expect(mailPreviewCount('Could you show me the latest 3 messages in my inbox?')).toBe(3);
  expect(mailPreviewCount('summarize 7 visible emails on this page')).toBe(7);
  for(const text of ['Read 11 emails','Delete first five mails','read five emails and reply','read five emails from Chrome'])expect(mailPreviewCount(text)).toBeNull();
 });
 it('matches mail documents by exact HTTPS origin',()=>{
  expect(privateMailbox('https://mail.google.com/mail/u/0/#inbox')).toBe(true);
  expect(privateMailbox('https://mail.google.com.example.org/')).toBe(false);
  expect(privateMailbox('https://accounts.google.com/')).toBe(false);
 });
});

it('checks local list rows below the viewport, filters applications, and binds the Older click',()=>{
 const element=(value='')=>({textContent:value,getBoundingClientRect:()=>({width:80,height:20,top:5000}),closest:()=>null});
 const rows=[
  ['Itron Careers','Application update','Your application was received'],
  ['Itron sales','Product newsletter','New product'],
  ['Rubrik Careers','Job application update','Under review'],
 ].map(([sender,subject,snippet])=>({...element(),querySelector:(q:string)=>element(q.startsWith('.yP')?sender:q.startsWith('.bog')?subject:snippet)}));
 const click=vi.fn();
 const older={...element(),click,getAttribute:(k:string)=>k==='aria-label'?'Older':null,matches:()=>false};
 const url='https://mail.google.com/mail/u/0/#inbox';
 const list={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?list:null,querySelectorAll:()=>[older]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{
  const search={query:'Itron',application:true};
  const result=mailboxPage(url,search);
  expect(result).toMatchObject({scanned:3,next:true,total:1,matches:[{subject:'Application update'}]});
  expect(mailboxPage(url,search,true,'wrong')).toBeNull();
  expect(click).not.toHaveBeenCalled();
  expect(mailboxPage(url,search,true,result?.page??null)).toMatchObject({next:true});
  expect(click).toHaveBeenCalledOnce();
 }finally{vi.unstubAllGlobals()}
});

it('treats a company-name output request as part of a read-only dated scan',()=>{
 expect(requestsTodayApplications("check today's job application confirmation emails, and list the company names.")).toBe(true);
 expect(requestsTodayApplications('check in which companies I applied today for job')).toBe(true);
 expect(requestsTodayApplications("check today's job application confirmation emails and forward them")).toBe(false);
 expect(requestsTodayApplications("check today's job application confirmation emails and list the company names and email them")).toBe(false);
});

it('uses full date attributes and explicit preview employer evidence, without guessing bare times or ATS names',()=>{
 const url='https://mail.google.com/mail/u/0/#inbox';
 const el=(textContent='')=>({textContent,getBoundingClientRect:()=>({width:80,height:20}),closest:()=>null});
 const rows=[
 ['Application received','Thank you for applying to Example Labs for the developer position.','Thu, Dec 3, 2026, 9:10 AM'],
 ['Application confirmation','We have received your application with Acme Systems.','3 Dec 2026'],
 ['Thank you for applying to Older Corp','Receipt','Dec 2, 2026'],
 ['Thank you for applying to Unknown Corp','Receipt','9:30 AM'],
 ['Application received: Workday','Thank you for your application.','Dec 3, 2026'],
 ].map(([subject,snippet,date])=>({...el(),querySelector:(q:string)=>el(q.startsWith('.bog')?subject:q==='.y2'?snippet:''),
 querySelectorAll:()=>[{getAttribute:(attr:string)=>attr==='aria-label'?date:null}]}));
 const main={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?main:null,querySelectorAll:()=>[]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{expect(captureApplicationEvidence(url,'2026-12-03')).toMatchObject({companies:['Example Labs','Acme Systems'],scanned:5,ambiguous:2,missingDate:1,missingEmployer:1,hasMore:false})}
 finally{vi.unstubAllGlobals()}
});
