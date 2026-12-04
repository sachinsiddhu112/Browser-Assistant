import {pageDiscoveryAuthority} from './page-discovery';
import type {BrowserResourceOutput,ObjectiveOutputReference} from '@browser-assistant/shared';
import type {ObjectiveSpec} from './capabilities';

import {groundedDestination} from './site-resolver';
import {contextualOrdinal,goalContains,presentedCount} from './item-catalog';
import {tabObjective,type TabObjective} from './browser-objectives';
import {requestedTab} from '../navigation-intent';

type WireObjective={id:string;capability:string;dependsOn:readonly string[];source:string;args:object};
type SourceAuthority=
 | {kind:'navigate';destination:NonNullable<ReturnType<typeof groundedDestination>>}
 | {kind:'restore_search'}
 | {kind:'search';query:string;placement:'new'|'current';engine:'google'|'youtube'}
 | {kind:'item';action:'open'|'play';position:number;placement:'new'|'current'}
 | {kind:'named_item';action:'open'|'play';title:string;match?:'description';placement:'new'|'current'}
 | {kind:'reviewed_search_item';placement:'new'|'current'}
 | {kind:'repository_search';query:string}
 | {kind:'repository_compare'}
 | {kind:'repository_open'}
 | {kind:'tab';operation:TabObjective['operation']}
 | {kind:'draft'}
 | {kind:'summary';count?:number;heading?:string;sectionPosition?:number;paragraphsOnly?:true}
 | {kind:'page_discovery';query:string}
 | {kind:'list';count:number}
 | {kind:'send'}
 | {kind:'unsupported'};
export type BoundObjective=ObjectiveSpec & {source:string;authority:SourceAuthority;input?:ObjectiveOutputReference;additionalInputs?:readonly ObjectiveOutputReference[];independentReadAfter?:string};
export function objectiveInputs(o:BoundObjective):readonly ObjectiveOutputReference[]{return [...(o.input?[o.input]:[]),...(o.additionalInputs??[])];}
export function resourceOutputKind(o:BoundObjective):BrowserResourceOutput['outputKey']|undefined{
 const a=o.authority;
 return a.kind==='tab'&&a.operation==='new'?'tab':
  (a.kind==='item'||a.kind==='named_item')&&a.action==='play'&&o.requirement==='play_media'?'playback_page':
  (a.kind==='summary'||a.kind==='page_discovery')&&o.requirement==='summarize_page'?'read_page':
  a.kind==='navigate'||a.kind==='restore_search'||a.kind==='search'||a.kind==='reviewed_search_item'||(a.kind==='item'||a.kind==='named_item')&&a.action==='open'?'page':undefined;
}
export function acceptsResourceOutput(o:BoundObjective,key:BrowserResourceOutput['outputKey']){
 const a=o.authority;
 if(key==='read_page'&&a.kind!=='tab')return false;
 if(key==='playback_page'&&a.kind!=='tab')return ['list','summary','page_discovery'].includes(a.kind);
 if(a.kind==='navigate')return key==='tab'&&a.destination.tab==='current';
 if(a.kind==='tab')return ['mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom'].includes(a.operation);
 if(a.kind==='search')return a.placement==='current';
 return key==='page'&&['item','named_item','reviewed_search_item','list','summary','page_discovery'].includes(a.kind);
}

const forbidden=/\b(?:do not|don't|never|instead|unless|except|password|passcode|otp|secret|token|credit card|api key|cvv)\b/i;
const markers=/\s*(?:;|,\s*(?:and\s+)?then\b|\b(?:and\s+then|then|followed\s+by|after\s+that|afterwards)\b)\s*/i;
const commaAction=/,\s*(?:and\s+)?(?=(?:please\s+)?(?:open|visit|search|find|locate|list|show|play|draft|send|summari[sz]e|scroll|read)\b)/i;
function objectiveClauses(goal:string){
 const sections=goal.split(markers).flatMap(part=>part.split(commaAction)).map(trim).filter(Boolean);
 const clauses:string[]=[];
 // Keep a tab allocation with the search it authorizes and a section lookup
 // with the read it supplies, rather than turning either into a second effect.
 for(const part of sections){
  const previous=clauses.at(-1);
  const tab=previous&&tabObjective(previous);
  if(previous&&(tab&&tab.operation==='new'&&tab.count===1&&/^(?:please\s+)?search\b/i.test(part)||
   /^(?:please\s+)?(?:find|locate) (?:the )?section\b/i.test(previous)&&/^summari[sz]e it\b/i.test(part))){
   const from=goal.indexOf(previous),through=goal.indexOf(part,from+previous.length);
   if(from>=0&&through>=0){clauses[clauses.length-1]=goal.slice(from,through+part.length);continue}
  }
  clauses.push(part);
 }
 return clauses;
}
export const possibleCompound=(goal:string)=>objectiveClauses(goal).length>1;
export function compoundSearchObjectives(goal:string){
 const clauses=objectiveClauses(goal);
 return clauses.length>=2&&clauses.some(source=>namedItemAuthority(source)!==undefined)||clauses.length>=3&&clauses.some(source=>summaryAuthority(source)!==undefined||pageDiscoveryAuthority(source)!==undefined||presentedCount(source)!==undefined);
}

const trim=(t:string)=>t.trim().replace(/[.!?]+$/,'').trim();
const normalize=(t:string)=>t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const operations=/\b(?:navigate|visit|view|open|search|find|list|play|watch|draft|write|type|fill|enter|send|submit|prompt|ask|scroll|summarize|compare|show|read|mute|unmute|zoom|reset|switch|create)\b/i;
const sideEffects=/\b(?:click|send|delete|purchase|submit|pay|change|upload|download|sign in|log in|archive|unsubscribe)\b/i;
// These phrases select an observed search result, never a website name.
const reviewedResultClause=/^(?:please\s+)?(?:open|visit|go to)\s+((?:the\s+)?(?:official (?:website|site|documentation)|(?:most )?relevant (?:result|link)))(?:\s+(?:in|on)\s+(?:a |the )?(?:new|another|separate|same|current|this|existing) tab)?$/i;
const reviewedResultReference=/^(?:the\s+)?(?:official (?:website|site|documentation)|(?:most )?relevant (?:result|link))$/i;
const independentMarker=/^separately(?:,\s*|\s+)/i;
const stripPoliteness=(source:string)=>source.replace(independentMarker,'').replace(/^(?:(?:please|could you|can you|would you|I'd like you to|I would like you to)\s+)+/i,'').replace(/\s+please$/i,'').trim();
export function namedItemAuthority(source:string):Extract<SourceAuthority,{kind:'named_item'}>|undefined{
 const phrase=stripPoliteness(trim(source));
 if(forbidden.test(phrase))return;
 const row=/^(open|view|play|watch) (?:the )?(link|item|result|article|video) (titled|named|called|about) (.+?)(?: on (?:this|the current) page)?(?: in (?:a |the )?(?:new|another|same|current|this) tab)?$/i.exec(phrase);
 if(!row)return;
 const action=/^(?:play|watch)$/i.test(row[1])?'play':'open';
 if((action==='play')!==/^video$/i.test(row[2]))return;
 const match=/^about$/i.test(row[3])?'description':undefined;
 const title=row[4].trim().replace(/^["“']|["”']$/g,'').trim();
 const placement=requestedTab(phrase,'current');
 if(!title||match&&title.length<3||title.length>100||/[@<>;\r\n]|https?:|\b(?:then|and\s+(?:open|click|submit|play|send|search|type))\b/i.test(title)||action==='play'&&placement!=='current')return;
 return {kind:'named_item',action,title,placement,...(match?{match}:{})};
}

export function summaryAuthority(clause:string):Extract<SourceAuthority,{kind:'summary'}>|undefined{
 const clean=stripPoliteness(trim(clause));
 const excerpts=/^(?:please\s+)?(?:find|locate) (?:the )?(.{1,88}?) heading,?\s+and\s+(?:show|quote) (?:me )?the next (one|two|three|four|[1-4]) paragraphs?$/i.exec(clean);
 if(excerpts){
  const heading=trim(excerpts[1]).replace(/^["“']|["”']$/g,'').trim();
  if(!heading||forbidden.test(heading)||/[@<>\r\n]|https?:|(?:^|\s)(?:my|our)\s/is.test(heading))return;
  const count=['one','two','three','four'].indexOf(excerpts[2].toLowerCase())+1||Number(excerpts[2]);
  return {kind:'summary',heading,count,paragraphsOnly:true};
 }
 const points=/\s+in\s+([\p{L}\p{N}]+)\s+(?:bullet\s+)?points?$/iu.exec(clean);
 const count=points?(['one','two','three','four','five','six','seven','eight'].indexOf(points[1].toLowerCase())+1||
  (/^[1-8]$/.test(points[1])?Number(points[1]):0)):undefined;
 if(count===0)return;
 const body=clean.slice(0,points?.index??clean.length);
 const base={kind:'summary' as const,...(count?{count}:{})};
 const ordinal=/^(?:please\s+)?summari[sz]e the (first|second|third|fourth) section$/i.exec(body);
 if(ordinal)return {...base,sectionPosition:['first','second','third','fourth'].indexOf(ordinal[1].toLowerCase())+1};

 if(/^(?:please\s+)?summari[sz]e (?:it|the (?:page|article|documentation|results)|this (?:page|article))$/i.test(body))return base;
 if(!count&&/^(?:please\s+)?describe (?:this|the) (?:page|article|document)$/i.test(body))return base;
 const heading=(
  /^(?:please\s+)?what does (?:this|the) page say about (.{1,88})$/i.exec(body)?.[1]??
  /^(?:please\s+)?summari[sz]e (?:the )?section (?:about|on|titled|called) (.{1,88})$/i.exec(body)?.[1]??
  /^(?:please\s+)?(?:find|locate) (?:the )?section (?:about|on|titled|called) (.{1,88}?),?\s+and\s+summari[sz]e it$/i.exec(body)?.[1]
 )?.trim().replace(/^["“']|["”']$/g,'').replace(/,$/,'').trim();
 if(!heading||forbidden.test(heading)||/[@<>\r\n]|https?:|(?:^|\s)(?:my|our)\s/is.test(heading))return;
 return {...base,heading};
}

export function bindObjectiveAuthority(entries:readonly WireObjective[],goal:string,bindSite:(destination:NonNullable<ReturnType<typeof groundedDestination>>)=>string|undefined):BoundObjective[]{
 const clauses=objectiveClauses(goal);
 const fallback=(source:string,id:string,dependsOn:readonly string[]):BoundObjective=>({id,dependsOn,source,requirement:'unverified_follow_up',authority:{kind:'unsupported'}});
 let last:BoundObjective|undefined;
 let newTabs=0,lastClause=-1;
 const covered=new Set<string>();
 const bindings=entries.map((entry):BoundObjective=>{
  const {id,capability,dependsOn}=entry,source=trim(entry.source);
  const args=entry.args as Record<string,unknown>;
  const base={id,dependsOn,source};
  const matches=clauses.filter(part=>part===source||part.startsWith(source+' ')||source.startsWith(part+' '));
  const done=(objective:BoundObjective)=>{last=objective;return objective};
  // An inferred action needs one identifiable user clause. Do not import
  // surrounding text or count the same source material as independent permissions.
  if(matches.length!==1||!goal.includes(entry.source)||forbidden.test(source)||covered.has(matches[0]))
   return done(fallback(source,id,dependsOn));
  const rawClause=matches[0],clause=stripPoliteness(rawClause),sourceOrder=clauses.indexOf(rawClause);
  if(sourceOrder<=lastClause)throw Error('The proposed objectives changed the user’s operation order.');
  lastClause=sourceOrder;covered.add(rawClause);
  if(!operations.test(clause)||!operations.test(source)||sideEffects.test(clause)&&capability!=='send_prompt')
   return done(fallback(clause,id,dependsOn));
  if(capability==='tab'){
   const tab=tabObjective(clause);
   if(tab&&tab.operation!=='back'&&tab.count===1&&args.count===1&&args.operation===tab.operation&&
    (tab.operation!=='new'||newTabs<3)){
    if(tab.operation==='new')newTabs++;
    return done({...base,requirement:'tab',authority:{kind:'tab',operation:tab.operation}});
   }
  }
  if(capability==='navigate'){
   const destination=groundedDestination(clause);
   if(destination&&!reviewedResultClause.test(clause)&&!destination.follow&&typeof args.destination==='string'&&
    normalize(args.destination)===normalize(destination.reference)&&args.placement===destination.tab&&
    (destination.tab==='current'||newTabs<3)){
    const target=bindSite(destination);
    if(target){if(destination.tab==='new')newTabs++;return done({...base,requirement:'navigate',target,authority:{kind:'navigate',destination}})}
   }
  }
  const assignedSearch=/^(.+?)(?:,\s*|\s+(?:and then|then|and)\s+)((?:please\s+)?search\b.*)$/i.exec(clause);
  const tabAllocation=assignedSearch&&tabObjective(assignedSearch[1]);
  const allocatesTab=tabAllocation&&tabAllocation.operation==='new'&&tabAllocation.count===1;
  const searchClause=allocatesTab?assignedSearch![2]:clause;
  if(capability==='catalog_search'&&!pageDiscoveryAuthority(clause)&&/^\s*(?:please\s+)?(?:search|find|look up)\b/i.test(searchClause)&&typeof args.query==='string'&&
   args.query.length<=200&&goalContains(clause,args.query)&&!/@|https?:|[\r\n]/i.test(args.query)){
   const match=/\b(?:search|look up|find)\s+(?:(google|youtube|you tube)\s+)?(?:for\s+)?(.+)$/i.exec(searchClause);
   const query=match?.[2].replace(/\s+(?:in|on)\s+(?:a |the )?(?:new|another|separate|same|current|this|existing) tab$/i,'').trim();
   if(query&&normalize(query)===normalize(args.query)){
    const placement=allocatesTab?'new':requestedTab(searchClause,'current'),engine=match?.[1]&&/^you ?tube$/i.test(match[1])?'youtube':'google';
    if((placement==='current'||newTabs<3)&&args.placement===placement){
     if(placement==='new')newTabs++;
     return done({...base,requirement:'catalog_search',authority:{kind:'search',query,placement,engine}});
    }
   }
  }
  if(capability==='open_link'||capability==='play_media'){
   const named=namedItemAuthority(clause);
   if(named&&named.action===(capability==='open_link'?'open':'play')&&args.placement===named.placement&&
     typeof args.reference==='string'&&normalize(args.reference)===normalize(named.title)&&
     (named.placement==='current'||newTabs<3)){
    if(named.placement==='new')newTabs++;
    return done({...base,requirement:capability,authority:named});
   }
   const ordinal=contextualOrdinal(clause),placement=requestedTab(clause,'current');
   if(ordinal&&typeof ordinal.position==='number'&&typeof args.reference==='string'&&goalContains(rawClause,args.reference)&&
      args.placement===placement&&ordinal.action===(capability==='open_link'?'open':'play')&&
      (placement==='current'||capability==='open_link'&&newTabs<3)){
    if(placement==='new')newTabs++;
    return done({...base,requirement:capability,authority:{kind:'item',...ordinal,position:ordinal.position,placement}});
   }
   const search=last?.authority;
   if(capability==='open_link'&&search?.kind==='search'&&search.engine==='google'&&last&&dependsOn.includes(last.id)&&
      reviewedResultClause.test(clause)&&
      typeof args.reference==='string'&&reviewedResultReference.test(args.reference)&&goalContains(clause,args.reference)&&
      args.placement===placement&&(placement==='current'||newTabs<3)){
    if(placement==='new')newTabs++;
    return done({...base,requirement:'open_link',authority:{kind:'reviewed_search_item',placement}});
   }
  }
  if(capability==='list_items'&&presentedCount(clause)===args.count&&typeof args.count==='number'&&
    !entries.slice(0,entries.indexOf(entry)).some(v=>v.capability==='list_items'))
   return done({...base,requirement:'list_items',authority:{kind:'list',count:args.count}});
  if(capability==='summarize_page'&&typeof args.instruction==='string'&&goalContains(rawClause,args.instruction)){
   const discovery=pageDiscoveryAuthority(clause);
   if(discovery)return done({...base,requirement:'summarize_page',authority:{kind:'page_discovery',query:discovery.query}});
   const authority=summaryAuthority(clause);
   if(authority)return done({...base,requirement:'summarize_page',authority});
  }
  if(capability==='draft'&&/^\s*(?:please\s+)?(?:draft|write|type|enter|fill)\b/i.test(clause)&&
    typeof args.instruction==='string'&&goalContains(clause,args.instruction))
   return done({...base,requirement:'draft',authority:{kind:'draft'}});
  if(capability==='send_prompt'&&/^\s*(?:please\s+)?(?:send|submit)\b/i.test(clause)&&
    last?.requirement==='draft'&&dependsOn.includes(last.id))
   return done({...base,requirement:'send_prompt',authority:{kind:'send'}});
  // Unsupported quantities and effects never inherit another clause's authority.

  return done(fallback(clause,id,dependsOn));
 });
 const omitted=clauses.filter(part=>!covered.has(part));
 if(omitted.length){
  const used=new Set(bindings.map(o=>o.id));
  const next=Array.from({length:10},(_,i)=>'o'+(i+1)).find(id=>!used.has(id));
  if(!next)throw Error('The plan omitted part of this request. Narrow the task before continuing.');
  return [fallback(omitted[0],next,[])];
 }
 // Preserve written order and dependencies around physical effects. The
 // sole exception is an explicitly separate read of the same verified page.
 const pureRead=(o:BoundObjective|undefined)=>o?.requirement==='summarize_page'&&
  (o.authority.kind==='page_discovery'||o.authority.kind==='summary'&&(o.authority.paragraphsOnly||!/^\s*(?:please\s+)?(?:find|locate)\b/i.test(stripPoliteness(o.source))));
 return bindings.map((item,index)=>{
  if(index>1&&independentMarker.test(item.source)&&pureRead(item)&&pureRead(bindings[index-1])){
   let parentIndex=index-1;
   while(parentIndex>=0&&pureRead(bindings[parentIndex]))parentIndex--;
   const parent=bindings[parentIndex],key=parent&&resourceOutputKind(parent),previous=bindings[index-1];
   if(parent&&key==='page'&&(item.dependsOn.every(id=>id===parent.id||id===previous.id))&&
      acceptsResourceOutput(item,key)){
    return {...item,dependsOn:[parent.id],independentReadAfter:previous.id,
     input:{type:'objective_output' as const,objectiveId:parent.id,revision:1,outputKey:key}};
   }
  }
  const dependsOn=[...new Set([...item.dependsOn,...(index?[bindings[index-1].id]:[])])];
  // Carry a verified resource across intervening tab settings only. These
  // operations preserve the document and active tab; navigation, reads that
  // can navigate, and unknown effects are deliberately barriers.
  let priorIndex=index-1;
  while(priorIndex>=0){
   const a=bindings[priorIndex].authority;
   if(a.kind!=='tab'||!['mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom'].includes(a.operation))break;
   priorIndex--;
  }
  const prior=bindings[priorIndex];
  const immediate=bindings[index-1];
  const collection=item.authority.kind==='item'&&prior?.authority.kind==='list'?
   {type:'objective_output' as const,objectiveId:prior.id,revision:1,outputKey:'collection' as const}:undefined;
  // A list itself is a read-only observation, but does not publish a page
  // output. For a subsequent settings operation, keep the conservative
  // immediate binding rule rather than inferring a different resource.
  const producer=immediate&&resourceOutputKind(immediate)?immediate:prior;
  const key=producer&&resourceOutputKind(producer);
  const resource=key&&acceptsResourceOutput(item,key)?{type:'objective_output' as const,objectiveId:producer.id,revision:1,outputKey:key}:undefined;
  const input=collection??resource;
  if(input&&!dependsOn.includes(input.objectiveId))dependsOn.push(input.objectiveId);
  // A presented collection can retain the producing page as a separate
  // prerequisite, but only if no navigation intervened before the list.
  const listSource=collection?bindings[priorIndex-1]:undefined;
  const additionalInputs:ObjectiveOutputReference[]=listSource&&resourceOutputKind(listSource)==='page'?
   [{type:'objective_output',objectiveId:listSource.id,revision:1,outputKey:'page'}]:[];
  for(const ref of additionalInputs)if(!dependsOn.includes(ref.objectiveId))dependsOn.push(ref.objectiveId);
  return {...item,dependsOn,...(input?{input}:{}),...(additionalInputs.length?{additionalInputs}:{})};
 });
}


/** Compile wholly understood clauses without a provider. This is only a
 * proposal: the same local authority binder validates every source and argument.
 * Unknown or mixed-effect clauses fall back to semantic interpretation. */
export function localObjectiveProposal(goal:string):WireObjective[]|undefined{
 const clauses=objectiveClauses(goal);
 if(clauses.length<2||clauses.length>10)return;
 const entries:WireObjective[]=[];
 for(const [index,source] of clauses.entries()){
  if(forbidden.test(source))return;
  const id='o'+(index+1),dependsOn=index?['o'+index]:[];
  const base={id,dependsOn,source};
  const command=stripPoliteness(source);
  const tab=tabObjective(command);
  const named=namedItemAuthority(command);
  const reviewed=reviewedResultClause.exec(command);
  const destination=reviewed?null:groundedDestination(command);
  const ordinal=contextualOrdinal(command);
  const count=presentedCount(command);
  const summary=summaryAuthority(source);
  const discovery=pageDiscoveryAuthority(command);
  const search=/^(?:please\s+)?search\s+(?:(google|youtube|you tube)\s+)?for\s+(.+)$/i.exec(command);
  const query=search?.[2].replace(/\s+(?:in|on)\s+(?:a |the )?(?:new|another|separate|same|current|this|existing) tab$/i,'').trim();
  if(discovery)entries.push({...base,capability:'summarize_page',args:{instruction:source}});
  else if(query&&query.length<=200&&!/@|https?:|[\r\n]/i.test(query))entries.push({...base,capability:'catalog_search',args:{query,placement:requestedTab(source,'current')}});
  else if(tab&&tab.count===1&&tab.operation!=='back')entries.push({...base,capability:'tab',args:{operation:tab.operation,count:1}});
  else if(reviewed)entries.push({...base,capability:'open_link',args:{reference:reviewed[1],selector:null,placement:requestedTab(source,'current')}});
  else if(named)entries.push({...base,capability:named.action==='play'?'play_media':'open_link',args:{reference:named.title,placement:named.placement}});
  else if(destination&&!destination.follow)entries.push({...base,capability:'navigate',args:{destination:destination.reference,placement:destination.tab}});
  else if(ordinal&&typeof ordinal.position==='number')entries.push({...base,capability:ordinal.action==='play'?'play_media':'open_link',args:{reference:source,placement:requestedTab(source,'current')}});
  else if(count)entries.push({...base,capability:'list_items',args:{count}});
  else if(summary)entries.push({...base,capability:'summarize_page',args:{instruction:source}});
  else return;
 }
 const bound=bindObjectiveAuthority(entries,goal,()=> 'site-1');
 return bound.length===entries.length&&bound.every(o=>o.authority.kind!=='unsupported')?entries:undefined;
}
