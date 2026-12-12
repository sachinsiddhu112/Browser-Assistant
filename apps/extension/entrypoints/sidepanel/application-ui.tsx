import {assertSiteAccess} from '../../core/page-access';
import {assertTabOriginAllowed} from '../../core/blocked-origins';
import React,{useEffect,useRef,useState} from 'react';
import {applicationIntent,inspectJobPage,jobMatches} from '../../core/application-intent';
import {emptyProfile,Profile,type Profile as ContactProfile} from '../../core/profile';
import {discoverResearchSources,validateResearchSources,type ResearchSource} from '../../core/research';
import {Session} from '../../core/session';
import {ResearchDispatch,ResearchEffectUncertain,type PublicLanding} from '../../core/research-dispatch';

type Intent=NonNullable<ReturnType<typeof applicationIntent>>;
type Review={intent:Intent;dispatch:ResearchDispatch;source:PublicLanding;choices:ResearchSource[];stage:'posting'|'form';backgroundWindowId?:number};
const jobPage=async(dispatch:ResearchDispatch,source:PublicLanding)=>{
 try{
  const target=await dispatch.verifyPage(source);
  const [row]=await browser.scripting.executeScript({target,func:inspectJobPage});
  await dispatch.verifyPage(source);
  if(row?.documentId!==source.documentId||!row.result||row.result.url!==source.url)throw Error();
  return row.result;
 }catch{throw Error('The selected job page changed. Recheck the posting before continuing.')}
};
const resultsPage=async(dispatch:ResearchDispatch,source:PublicLanding)=>{
 try{
  const target=await dispatch.verifyPage(source);
  const [row]=await browser.scripting.executeScript({target,func:discoverResearchSources});
  await dispatch.verifyPage(source);
  if(row?.documentId!==source.documentId)throw Error();
  return validateResearchSources(row.result);
 }catch{throw Error('The original search document changed. Run the application search again.')}
};
export async function panelRequest(type:string,extra:object={}){
 const result=await browser.runtime.sendMessage({type,...extra});
 if(!result?.ok)throw new Error(result?.error??'The task could not be completed.');
 return result;
}
export function useApplication(onDraft:(s:Session)=>void){
 const [review,setReview]=useState<Review|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const ctl=useRef<AbortController|null>(null);
 useEffect(()=>()=>ctl.current?.abort(),[]);
 function clear(){setReview(null);setMessage('');setError('')}
 function stop(){ctl.current?.abort();clear()}
 async function start(intent:Intent,scope?:{windowId:number;placement:'background'}){
  if(ctl.current)return;clear();
  const controller=new AbortController();ctl.current=controller;setBusy(true);
  try{
   const [anchor]=await browser.tabs.query({active:true,...(scope?{windowId:scope.windowId}:{currentWindow:true})});
   if(anchor?.id===undefined||anchor.incognito)throw new Error('Open a regular Chrome window to find an application.');
   setMessage('Finding matching job postings…');
   const dispatch=new ResearchDispatch(anchor.windowId,intent.query,browser.storage.session,'application',undefined,scope?.placement);
   const anchorId=anchor.id;
   const result=await dispatch.openSearch(controller.signal,async()=>{
    const tab=await browser.tabs.get(anchorId);
    if(tab.windowId!==anchor.windowId||tab.incognito||!tab.active||tab.url!==anchor.url||tab.pendingUrl)
     throw Error('The original tab changed before the search.');
    await assertTabOriginAllowed(tab,true);
   });
   const choices=await resultsPage(dispatch,result);
   controller.signal.throwIfAborted();
   if(!choices.length)throw new Error('No supported result was found. Open a verified application form and use Fill from my profile.');
   setReview({intent,dispatch,source:{...result,active:false},choices,stage:'posting',...(scope?{backgroundWindowId:scope.windowId}:{})});setMessage('');
  }catch(e){if(!controller.signal.aborted||e instanceof ResearchEffectUncertain){setMessage('');setError(e instanceof Error?e.message:'Could not locate a job posting.')}}
  finally{ctl.current=null;setBusy(false)}
 }
 async function pick(selected:ResearchSource){
  if(!review||ctl.current||!review.choices.some(x=>x.url===selected.url&&x.title===selected.title))return;
  const controller=new AbortController();ctl.current=controller;setBusy(true);setError('');
  try{
   await assertSiteAccess(selected.url);
   if(!await browser.permissions.request({origins:[new URL(selected.url).origin+'/*']}))throw new Error('Access to this site was not granted.');
   controller.signal.throwIfAborted();setMessage('Checking the selected page…');
   const {dispatch,source}=review;
   const landing=await dispatch.openApprovedApplication(selected.url,controller.signal,async()=>{
    let choices:ResearchSource[];
    if(review.stage==='posting')choices=await resultsPage(dispatch,source);
    else {
     const posting=await jobPage(dispatch,source);
     if(!jobMatches(review.intent.role,review.intent.organization,posting,review.intent.location))
      throw Error('The verified job posting changed.');
     choices=validateResearchSources(posting.links);
    }
    if(!choices.some(x=>x.url===selected.url&&x.title===selected.title))
     throw Error('The reviewed link changed. No tab was opened.');
   });
   const page=await jobPage(dispatch,landing);
   controller.signal.throwIfAborted();
   if(review.stage==='posting'&&!jobMatches(review.intent.role,review.intent.organization,page,review.intent.location))throw new Error('Could not verify the requested title, employer, or location on this page. Pick another posting, or review the page yourself.');
   if(review.stage==='posting'&&!page.inlineForm){
    const choices=validateResearchSources(page.links).filter(x=>x.url!==selected.url);
    if(!choices.length)throw new Error('I found the job but not a supported application link. The posting is open for you to continue.');
    setReview({...review,source:{...landing,active:false},choices,stage:'form'});setMessage('');return;
   }
   if(!page.inlineForm)throw new Error('There is no supported form on this page. If the site needs a manual step, finish it and use Fill from my profile.');
   setReview(null);setMessage('');
   const response=await panelRequest('DRAFT_PROFILE',{...(review.backgroundWindowId!==undefined?{backgroundProfile:true,windowId:review.backgroundWindowId}:{}),expectedTab:{id:landing.tabId,url:landing.url,documentId:landing.documentId}});
   if(controller.signal.aborted){await panelRequest('STOP').catch(()=>{});return}
   onDraft(Session.parse(response.session));
  }catch(e){
   if(e instanceof ResearchEffectUncertain)setReview(null);
   if(!controller.signal.aborted||e instanceof ResearchEffectUncertain){
    setMessage('');setError(e instanceof Error?e.message:'Could not prepare the application.');
   }
  }
  finally{ctl.current=null;setBusy(false)}
 }
 return {review,busy,message,error,start,pick,clear,stop};
}

export function ApplicationCards({flow}:{flow:ReturnType<typeof useApplication>}){
 if(!flow.review&&!flow.busy&&!flow.error)return null;
 return <section className="card review" aria-label="Job application">
  <h2>{flow.review?.stage==='form'?'Choose the application form':'Find the application'}</h2>
  {flow.review&&<>
   <p>{flow.review.intent.role} at {flow.review.intent.organization}{flow.review.intent.location?' · '+flow.review.intent.location:''}</p>
   <p className="muted">Check the destination before opening. Nothing will be filled or submitted yet.</p>
   <ul className="choice-list">{flow.review.choices.map(item=><li key={item.url}>
    <button className="secondary full application-destination" type="button" disabled={flow.busy} onClick={()=>void flow.pick(item)}>{item.title}<small>{item.url}</small></button>
   </li>)}</ul>
  </>}
  {flow.message&&<p>{flow.message}</p>}
  {flow.error&&<p role="alert" className="error">{flow.error}</p>}
  {(flow.busy||flow.review)&&<button className="quiet" type="button" onClick={flow.stop}>Cancel application task</button>}
 </section>;
}

export function SavedDetails({onFill,disabled,active}:{onFill:()=>void;disabled:boolean;active:boolean}){
 const [value,setValue]=useState<ContactProfile>(emptyProfile),[status,setStatus]=useState(''),[working,setWorking]=useState(false);
 const loaded=useRef(false);
 const fields=[['firstName','First name'],['lastName','Last name'],['email','Email address'],['phone','Phone number']] as const;
 useEffect(()=>{
  if(active)void load();
 },[active]);
 async function load(){
  if(loaded.current)return;loaded.current=true;setWorking(true);
  try{setValue(Profile.parse((await panelRequest('GET_PROFILE')).profile));setStatus('')}
  catch(e){loaded.current=false;setStatus(e instanceof Error?e.message:'Could not load saved details.')}
  finally{setWorking(false)}
 }
 async function save(remove=false){
  const parsed=Profile.safeParse(value);
  if(!remove&&!parsed.success){setStatus('Check that the email and phone number are valid.');return}
  setWorking(true);
  try{
   const r=await panelRequest(remove?'DELETE_PROFILE':'SAVE_PROFILE',remove?{}:{profile:parsed.data});
   setValue(Profile.parse(r.profile));setStatus(remove?'Saved details deleted.':'Saved on this device.');
  }catch(e){setStatus(e instanceof Error?e.message:'Could not update saved details.')}
  finally{setWorking(false)}
 }
 return <div className="settings-body draft-fields">
   <p>Save contact details once. They stay on this device and are used only in a draft you review.</p>
   {fields.map(([key,label])=><label key={key}>{label}<input type={key==='email'?'email':key==='phone'?'tel':'text'} maxLength={key==='email'?120:key==='phone'?35:80} disabled={working} value={value[key]} onChange={e=>{const text=e.currentTarget.value;setValue(v=>({...v,[key]:text}));setStatus('')}}/></label>)}
   <button type="button" className="primary" disabled={working} onClick={()=>void save()}>Save details</button>
   <button type="button" className="secondary" disabled={disabled||working} onClick={onFill}>Fill from my profile</button>
   <button type="button" className="quiet" disabled={working} onClick={()=>void save(true)}>Delete saved details</button>
   {status&&<p className="muted" aria-live="polite">{status}</p>}
 </div>;
}
