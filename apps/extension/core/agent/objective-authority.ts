import {relativeSectionQuery,relatedSectionTransform} from './search-authority';
import {pageDiscoveryAuthority} from './page-discovery';
import {hasNativeSearchScope} from './native-search';
import {explicitSequence} from './explicit-sequence';
import {objectiveClauseMask as clauseMask,objectiveQuoteEnds,type BrowserResourceOutput,type ObjectiveOutputReference,type ObjectiveEvidenceView} from '@browser-assistant/shared';
import type {ObjectiveSpec} from './capabilities';

import {groundedDestination} from './site-resolver';
import {contextualOrdinal,historicalCollectionQualifier,goalContains,presentedCount} from './item-catalog';
import {semanticOrdinalAnchor} from './semantic-ordinal';
import {authorizedTabPlan,tabObjective,type TabObjective} from './browser-objectives';
import {requestedTab} from '../navigation-intent';

type WireObjective={id:string;capability:string;dependsOn:readonly string[];source:string;args:object};
type RelatedSectionSource={producer:string;targetTabProducer?:string}&(
 {heading:string;position?:never}|{position:number;heading?:never});

type SourceAuthority=
 | {kind:'navigate';destination:NonNullable<ReturnType<typeof groundedDestination>>}
 | {kind:'restore_search'}
 | {kind:'activate_numbered_tab';index:number}
 | {kind:'search';query:string;placement:'new'|'current';engine:'google'|'youtube';section?:RelatedSectionSource}
 | {kind:'item';action:'open'|'play';position:number;placement:'new'|'current'}
 | {kind:'named_item';action:'open'|'play';title:string;match?:'description';fromList?:true;placement:'new'|'current'}
 | {kind:'reviewed_search_item';placement:'new'|'current'}
 | {kind:'repository_search';query:string}
 | {kind:'repository_compare'}
 | {kind:'repository_open'}
 | {kind:'tab_headings'}
 | {kind:'heading_comparison'}
 | {kind:'tab';operation:TabObjective['operation'];requiresVerifiedResource?:true;originalResource?:true}
 | {kind:'draft'}
 | {kind:'summary';count?:number;heading?:string;sectionPosition?:number;paragraphsOnly?:true}
 | {kind:'page_discovery';query:string}
 | {kind:'exact_heading';heading:string}
 | {kind:'heading_paragraphs';heading:string;producer:string;count:number}
 | {kind:'quoted_section';heading:string;count:number}
 | {kind:'excerpt_summary';heading:string;producer:string;paragraphCount:number;count:number}
 | {kind:'list';count:number}
 | {kind:'send'}
 | {kind:'unsupported'};
export type BoundObjective=ObjectiveSpec & {source:string;authority:SourceAuthority;input?:ObjectiveOutputReference;additionalInputs?:readonly ObjectiveOutputReference[];independentReadAfter?:string;countedSetting?:{group:string;step:number}};
export function objectiveInputs(o:BoundObjective):readonly ObjectiveOutputReference[]{return [...(o.input?[o.input]:[]),...(o.additionalInputs??[])];}
export function acceptsObjectiveOutput(producer:BoundObjective,consumer:BoundObjective,key:ObjectiveOutputReference['outputKey']){
 return key==='collection'?producer.authority.kind==='list'&&producer.requirement==='list_items'&&(consumer.authority.kind==='item'||consumer.authority.kind==='named_item'&&consumer.authority.fromList===true):
  resourceOutputKind(producer)===key&&acceptsResourceOutput(consumer,key);
}
// Only an already-authorized edge can request a narrower view of its receipt.
export function objectiveEvidenceView(producer:BoundObjective,consumer:BoundObjective,key:ObjectiveOutputReference['outputKey']):ObjectiveEvidenceView|undefined{
 const a=consumer.authority;
 if(key==='page'&&producer.authority.kind==='search'&&['list','item','named_item','reviewed_search_item'].includes(a.kind))
  return 'search_results';
 if(key!=='read_page')return;
 if(a.kind==='search'&&a.section)return 'section';
 if(a.kind==='heading_paragraphs')return 'heading';
 if(a.kind==='excerpt_summary')return 'paragraph_evidence';
 if(a.kind==='heading_comparison')return 'comparison_headings';
}
export function resourceOutputKind(o:BoundObjective):BrowserResourceOutput['outputKey']|undefined{
 const a=o.authority;
 return a.kind==='tab'&&['new','next','previous'].includes(a.operation)?'tab':
  (a.kind==='item'||a.kind==='named_item')&&a.action==='play'&&o.requirement==='play_media'?'playback_page':
  (a.kind==='summary'||a.kind==='page_discovery'||a.kind==='tab_headings'||a.kind==='exact_heading'||a.kind==='heading_paragraphs'||a.kind==='quoted_section'||a.kind==='excerpt_summary')&&o.requirement==='summarize_page'?'read_page':
  a.kind==='navigate'||a.kind==='restore_search'||a.kind==='activate_numbered_tab'||a.kind==='search'||a.kind==='reviewed_search_item'||(a.kind==='item'||a.kind==='named_item')&&a.action==='open'?'page':undefined;
}
export function acceptsResourceOutput(o:BoundObjective,key:BrowserResourceOutput['outputKey']){
 const a=o.authority;
 if(key==='read_page'&&a.kind!=='tab')return a.kind==='heading_comparison'||a.kind==='heading_paragraphs'||a.kind==='excerpt_summary'||a.kind==='search'&&!!a.section||
  a.kind==='list'||a.kind==='item'||a.kind==='named_item'||a.kind==='page_discovery';
 if(key==='playback_page'&&a.kind!=='tab')return ['list','summary','page_discovery'].includes(a.kind);
 if(a.kind==='navigate')return key==='tab'&&a.destination.tab==='current';
 if(a.kind==='tab')return ['mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom','next','previous'].includes(a.operation);
 if(a.kind==='search')return a.placement==='current';
 return key==='page'&&['item','named_item','reviewed_search_item','list','summary','page_discovery'].includes(a.kind);
}

// A setting changes only the verified active tab state. Neither it nor
// the exact local page-discovery read can replace a document or section.
// Any other producer is a barrier: never scan across another summary,
// navigation, activation, item action, or tab allocation to guess a source.
export function relatedSectionProducers(ordered:readonly BoundObjective[],placement:'new'|'current'){
 const neutral=(step:BoundObjective|undefined)=>{
  const a=step?.authority;
  return a?.kind==='page_discovery'||a?.kind==='tab'&&['mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom'].includes(a.operation);
 };
 let index=ordered.length-1;
 while(neutral(ordered[index]))index--;
 const step=ordered[index];
 const target=step?.authority.kind==='tab'&&step.authority.operation==='new'&&placement==='current'?step:undefined;
 if(target){
  index--;
  while(neutral(ordered[index]))index--;
 }else if(index!==ordered.length-1){
  // Non-adjacent reuse is limited to the separate two-receipt path, which
  // freshly recaptures the inactive section content before dispatch.
  return;
 }
 const source=ordered[index];
 if(source?.authority.kind!=='summary'||source.authority.paragraphsOnly)return;
 const {heading,sectionPosition:position}=source.authority;
 if(heading)return {source,target,heading,path:ordered.slice(index)};
 if(position)return {source,target,position,path:ordered.slice(index)};
}

const forbidden=/\b(?:do not|don['’]t|never|instead|unless|except|password|passcode|otp|secret|token|credit card|api key|cvv)\b/i;
const clauseBoundary=/\s*(?:;|,\s*(?:and\s+)?then\b|\b(?:and\s+then|then|followed\s+by|after\s+that|afterwards)\b)\s*|,\s*(?:and\s+)?(?=(?:please\s+)?(?:open|visit|search|look up|find|locate|list|show|play|draft|send|summari[sz]e|scroll|read)\b)/gi;
function rawObjectiveClauses(goal:string,sentences=false){
 const sequence=explicitSequence(goal);
 if(sequence)return sequence.kind==='invalid'?[]:sequence.sources.map(trim);
 const masked=clauseMask(goal);
 if(masked===undefined)return [];
 const boundaries=Array.from(masked.matchAll(clauseBoundary));
 if(sentences){
  // A sentence/newline boundary is eligible only before a new imperative.
  // The quote mask prevents splitting literal operands, and a URL/domain
  // period without following whitespace is never a sentence separator.
  for(const boundary of masked.matchAll(/(?:[.!?][ \t]+|[\r\n]+)[ \t]*(?=(?:(?:please|could you|can you|would you|would you mind|I'd like you to|I would like you to)\s+)*(?:open|visit|view|search|look up|find|locate|list|show|describe|summari[sz]e|play|watch|mute|unmute|zoom|reset)\b)/gi)){
   if(!boundaries.some(other=>boundary.index<other.index+other[0].length&&other.index<boundary.index+boundary[0].length))boundaries.push(boundary);
  }
  boundaries.sort((a,b)=>a.index-b.index);
 }
 const clauses:{source:string;start:number}[]=[];
 const append=(from:number,end:number)=>{
  const raw=goal.slice(from,end);
  const source=trim(raw);
  if(!source)return;
  const start=from+raw.indexOf(source);
  const previous=clauses.at(-1);
  const tab=previous&&tabObjective(stripPoliteness(previous.source));
  if(previous&&(tab&&tab.operation==='new'&&tab.count===1&&/^(?:search|look up)\b/i.test(stripPoliteness(source))&&
   !relativeSectionQuery(catalogQuery(stripPoliteness(source))?.query??'')||
   /^(?:find|locate) (?:the )?section\b/i.test(stripPoliteness(previous.source))&&/^summari[sz]e it\b/i.test(stripPoliteness(source)))){
   previous.source=goal.slice(previous.start,start+source.length);
  }else clauses.push({source,start});
 };
 let from=0;
 for(const boundary of [...boundaries,undefined]){
  const end=boundary?.index??goal.length;
  // "And" is a soft boundary, never a cut inside an opaque operand. It
  // requires an independently complete instruction on the left and an
  // operation cue on the right; the ordinary binder still validates both.
  const boundaryStart=from;
  for(const join of masked.slice(from,end).matchAll(/\s+and\s+|,\s*(?:and\s+)?/gi)){
   const at=(join.index??0)+boundaryStart;
   const next=at+join[0].length;
   const left=stripPoliteness(trim(goal.slice(from,at))),right=stripPoliteness(goal.slice(next,end));
   const destination=groundedDestination(left);
   const tabComma=join[0].startsWith(',')&&(objectiveTabAuthority(left)||destination&&!destination.follow)&&
    /^(?:mute|unmute|zoom|reset|switch)\b/i.test(right);
   if(tabComma||!join[0].startsWith(',')&&hasClosedOperand(left)&&leadingOperation.test(right)){
    append(from,at);
    from=next;
   }
  }
  append(from,end);
  from=end+(boundary?.[0].length??0);
 }
 return clauses.map(({source})=>source);
}
function objectiveClauses(goal:string){
 return structuralPublicClauses(goal)??rawObjectiveClauses(goal);
}
export const possibleCompound=(goal:string)=>objectiveClauses(goal).length>1;
export function compoundSearchObjectives(goal:string){
 const clauses=objectiveClauses(goal);
 if(clauses.length<2)return false;
 if(clauses.some(source=>namedItemAuthority(source)!==undefined))return true;
 if(!clauses.some(source=>summaryAuthority(source)!==undefined||pageDiscoveryAuthority(source)!==undefined||listAuthority(source)!==undefined))return false;
 return clauses.length>=3||localObjectiveProposal(goal)!==undefined;
}

const trim=(t:string)=>t.trim().replace(/[.!?]+$/,'').trim();
const normalize=(t:string)=>t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const operations=/\b(?:look(?:ing)? up|give me|give|tell|describe|what does|locate|navigate|visit|view|open|go to|search|find|list|play|watch|draft|write|type|fill|enter|send|submit|prompt|ask|scroll|summarize|compare|show|quote|read|summarizing|mute|unmute|zoom|reset|switch|create)\b/i;
const leadingOperation=/^(?:open|visit|view|search|look(?:ing)? up|find|locate|list|show|describe|summari[sz]e|summarizing|give|play|watch|draft|mute|unmute|zoom|reset|switch)\b/i;
const sideEffects=/\b(?:click|send|delete|purchase|submit|pay|change|upload|download|sign in|log in|archive|unsubscribe)\b/i;
// These phrases select an observed search result, never a website name.
const reviewedResultClause=/^(?:please\s+)?(?:open|visit|go to)\s+((?:the\s+)?(?:official (?:website|site|documentation)|(?:most )?relevant (?:result|link)))(?:\s+(?:in|on)\s+(?:a |the )?(?:new|another|separate|same|current|this|existing) tab)?$/i;
const reviewedResultReference=/^(?:the\s+)?(?:official (?:website|site|documentation)|(?:most )?relevant (?:result|link))$/i;
const independentMarker=/^separately(?:,\s*|\s+)/i;
const stripPoliteness=(source:string)=>source.replace(independentMarker,'').replace(/^(?:(?:please|could you|can you|would you mind|would you|I'd like you to|I would like you to)\s+)+/i,'').replace(/\s+please$/i,'').trim();
const namedItemAction=/^(open|view|go to|play|watch|start playing) (?:the )?/i;
const namedItemNoun=/^(link|item|result|article|video|clip)\b/i;
const namedItemMatch=/^(titled|named|called|with the title|about|described as|whose title contains)\b/i;
const namedItemPlacement=/\s+(?:in|on) ((?:a |the )?(?:new|another|separate|same|current|this|existing) tab)\s*$/i;
const namedItemScope=/\s+(?:on|from|within) (?:this|the current) (?:page|document)$/i;

type NamedItemIntent=
 | {kind:'bound';scope:'current_page'|'historical_collection'|'task_output';authority:Extract<SourceAuthority,{kind:'named_item'}>}
 | {kind:'clarify';message:string};

/** Parse capability, reference and placement separately so quoted labels are
 * opaque and alternate phrasing cannot add authority to another clause. */
export function namedItemIntent(source:string):NamedItemIntent|undefined{
 if(historicalCollectionQualifier(source))return;
 const authored=stripPoliteness(trim(source));
 const currentPrefix=/^(?:on|from|within) (?:this|the current) (?:page|document),\s*/i;
 const phrase=authored.replace(currentPrefix,'');
 const actionMatch=namedItemAction.exec(phrase);
 const masked=clauseMask(phrase);
 if(!actionMatch||masked===undefined||forbidden.test(masked))return;
 const action=/^(?:play|watch|start playing)$/i.test(actionMatch[1])?'play':'open';
 let target=phrase.slice(actionMatch[0].length),maskedTarget=masked.slice(actionMatch[0].length);
 const placementMatch=namedItemPlacement.exec(maskedTarget);
 const placement=requestedTab(placementMatch?.[1]??'','current');
 if(placementMatch){
  target=target.slice(0,placementMatch.index);
  maskedTarget=maskedTarget.slice(0,placementMatch.index);
 }
 const freshList=/\s+from (?:the )?(?:list|results|videos|items) you (?:just )?(?:listed|showed)(?: me)?\s*$/i.exec(maskedTarget);
 const historical=/\s+from (?:the|that|my) (?:earlier|previous|last) (?:list|results)\s*$/i.exec(maskedTarget);
 const scope=namedItemScope.exec(maskedTarget);
 if(historical&&(currentPrefix.test(authored)||namedItemScope.test(maskedTarget.slice(0,historical.index))))
  return {kind:'clarify',message:'Do you mean an item on this page or one from the earlier list?'};
 if(historical||scope||freshList)target=target.slice(0,(historical??scope??freshList)!.index);
 const nounFirst=namedItemNoun.exec(target),nounLast=/\s+(link|item|result|article|video|clip)$/i.exec(target);
 const noun=nounFirst?.[1]??nounLast?.[1];
 if(!noun||(action==='play')!==/^(?:video|clip)$/i.test(noun))return;
 const reference=nounFirst?target.slice(nounFirst[0].length).trimStart():target.slice(0,nounLast!.index).trim();
 const marker=nounFirst?namedItemMatch.exec(reference):null;
 const match=marker&&/^(?:about|described as|whose title contains)$/i.test(marker[1])?'description':undefined;
 const operand=(marker?reference.slice(marker[0].length):reference).trim();
 const maskedOperand=clauseMask(operand);
 if(maskedOperand===undefined)return;
 const endQuote=objectiveQuoteEnds[operand[0]];
 const quoted=operand.length>2&&!!endQuote&&operand.endsWith(endQuote)&&
  !operand.slice(1,-1).includes(endQuote)&&/^\u0000+$/.test(maskedOperand);
 if((!marker||endQuote)&&!quoted||/[;\r\n]|\b(?:then|otherwise|unless|and\s+(?:open|click|submit|play|send|search|type))\b/i.test(maskedOperand))return;
 if(!operand)return {kind:'clarify',message:'What is the title or description of the item you want?'};
 if(/\b(?:current|this|same|existing|new|another|separate) tab\b/i.test(maskedOperand))
  return {kind:'clarify',message:'Should I use this tab or a new tab? Put any tab wording that is part of the item title in quotes.'};
 if(action==='play'&&placement!=='current')return {kind:'clarify',message:'Should I play the video on this page, or open its link in a new tab?'};
 const title=quoted?operand.slice(1,-1).trim():operand;
 if(!title||match&&title.length<3||title.length>100||/[@<>;\r\n]|https?:|\b(?:then|and\s+(?:open|click|submit|play|send|search|type))\b/i.test(title))return;
 return {kind:'bound',scope:historical?'historical_collection':freshList?'task_output':'current_page',authority:{kind:'named_item',action,title,placement,...(freshList?{fromList:true as const}:{}),...(match?{match}:{})}};
}

export function namedItemAuthority(source:string):Extract<SourceAuthority,{kind:'named_item'}>|undefined{
 const intent=namedItemIntent(source);
 return intent?.kind==='bound'&&intent.scope!=='historical_collection'?intent.authority:undefined;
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
 const body=clean.slice(0,points?.index??clean.length).replace(/^summarizing\s+/i,'summarize ');
 const base={kind:'summary' as const,...(count?{count}:{})};
 const ordinal=/^(?:please\s+)?summari[sz]e the (first|second|third|fourth) section$/i.exec(body);
 if(ordinal)return {...base,sectionPosition:['first','second','third','fourth'].indexOf(ordinal[1].toLowerCase())+1};

 if(/^(?:please\s+)?summari[sz]e (?:it|the (?:page|article|documentation|results)|this (?:page|article))$/i.test(body))return base;
 if(/^(?:please\s+)?give(?: me)? (?:a |the )?(?:brief |short )?(?:summary|overview) of (?:it|(?:this|the) (?:page|article|document|documentation|results))$/i.test(body))return base;
 if(!count&&/^(?:please\s+)?describe (?:this|the) (?:page|article|document)$/i.test(body))return base;
 const heading=(
  /^(?:please\s+)?what does (?:this|the) page say about (.{1,88})$/i.exec(body)?.[1]??
  /^(?:please\s+)?summari[sz]e (?:the )?section (?:about|on|titled|called) (.{1,88})$/i.exec(body)?.[1]??
  /^(?:please\s+)?(?:find|locate) (?:the )?section (?:about|on|titled|called) (.{1,88}?),?\s+and\s+summari[sz]e it$/i.exec(body)?.[1]
 )?.trim().replace(/^["“']|["”']$/g,'').replace(/,$/,'').trim();
 if(!heading||forbidden.test(heading)||/[@<>\r\n]|https?:|(?:^|\s)(?:my|our)\s/is.test(heading))return;
 return {...base,heading};
}

/** Authorizes only a uniquely matching rendered heading in the current
 * document. Quoted title stays authored data, never another objective. */
function exactHeadingAuthority(source:string):Extract<SourceAuthority,{kind:'exact_heading'}>|undefined{
 const match=/^(?:find|locate) (?:the )?(?:exact )?heading (?:titled|called) (["“])([^"“”]{1,88})(["”]) (?:on|in|within) (?:this|the current) (?:page|document|tab)$/i.exec(source);
 if(!match||objectiveQuoteEnds[match[1]]!==match[3])return;
 const heading=match[2].trim();
 if(!heading||/[<>@\u0000-\u001f\u007f]/u.test(heading)||forbidden.test(heading)||/https?:|(?:^|\s)(?:my|our)\s/i.test(heading))return;
 return {kind:'exact_heading',heading};
}
function boundParagraphCount(source:string){
 const match=/^(?:quote|show(?: me)?) the next (one|two|three|four|[1-4]) paragraphs? (?:under|beneath) that heading(?: (?:on|in) (?:this|the current) page)?$/i.exec(source);
 return match?['one','two','three','four'].indexOf(match[1].toLowerCase())+1||Number(match[1]):undefined;
}

/** A heading-and-quote lane must not degrade into another planner. */
export function exactHeadingCompoundRequest(goal:string){
 const source=clauseMask(goal);
 return !!source&&/^(?:find|locate) (?:the )?(?:exact )?heading (?:titled|called) /i.test(stripPoliteness(source.trim()))&&
  /\b(?:quote|show)\b.{0,100}\bthat heading\b/i.test(source);
}

function namedQuoteAuthority(source:string):Extract<SourceAuthority,{kind:'quoted_section'}>|undefined{
 const match=/^(?:find|locate) (?:the )?(["“])([^"“”]{1,88})(["”]) heading,? and (?:show(?: me)?|quote) the next (one|two|three|four|[1-4]) paragraphs?$/i.exec(source);
 if(!match||objectiveQuoteEnds[match[1]]!==match[3])return;
 const heading=match[2].trim();
 if(!heading||/[<>@\u0000-\u001f\u007f]/u.test(heading)||forbidden.test(heading)||/https?:|(?:^|\s)(?:my|our)\s/i.test(heading))return;
 const count=['one','two','three','four'].indexOf(match[4].toLowerCase())+1||Number(match[4]);
 return {kind:'quoted_section',heading,count};
}

function excerptSummaryCount(source:string){
 const match=/^summari[sz]e (?:those|the quoted) paragraphs in (one|two|three|four|[1-4]) (?:bullet )?points?$/i.exec(source);
 return match?['one','two','three','four'].indexOf(match[1].toLowerCase())+1||Number(match[1]):undefined;
}

export function exactExcerptFlowRequest(goal:string){
 const source=clauseMask(goal);
 return !!source&&/^(?:find|locate) (?:the )?\u0000+ heading,? and (?:show(?: me)?|quote) the next /i.test(stripPoliteness(source.trim()))&&
  /\bsummari[sz]e (?:those|the quoted) paragraphs\b/i.test(source);
}

function catalogQuery(clause:string){
 if(pageDiscoveryAuthority(clause))return;
 const masked=clauseMask(clause);
 // Site-native scope is never a public operand. Check the source clause
 // even when a model supplied its full words as a purported Google query.
 if(masked===undefined||hasNativeSearchScope(masked))return;
 const targetPlacement=/\s+(?:in|on)\s+(?:a |the )?(?:new|another|separate|same|current|this|existing) tab\s*$/i.exec(masked);
 const body=clause.slice(0,targetPlacement?.index??clause.length).trim();
 // Generic "find" might refer to the visible page; only an explicitly
 // named public engine makes it a catalog search.
 const named=/^(?:search|find|look(?:ing)? up)\s+(google|youtube|you tube)\s+(?:for\s+)?(.+)$/i.exec(body);
 const generic=/^(?:search|look(?:ing)? up)\s+(?:for\s+)?(.+)$/i.exec(body);
 const operand=(named?.[2]??generic?.[1])?.trim();
 if(!operand||/^(?:for|google(?: for)?|you ?tube(?: for)?)$/i.test(operand))return;
 // Page and site locatives not matched by the local search grammar must
 // never silently become a public search. Inspect only outside literals.
 const maskedOperand=clauseMask(operand);
 if(maskedOperand===undefined||connector.test(maskedOperand)||
  /\b(?:on|in|within) (?:this|the current) (?:page|site|website|document)\b/i.test(maskedOperand)||
  /\b(?:and|or)\s+(?:also\s+)?(?:ask|open|visit|click|search|look up|list|show|read|summari[sz]e|play|draft|type|send|close|delete|mute|unmute|zoom)\b/i.test(maskedOperand))return;
 const closing=objectiveQuoteEnds[operand[0]];
 const query=closing&&operand.endsWith(closing)?operand.slice(1,-1):operand;
 if(!query.trim()||query.length>200||/@|https?:|[\r\n]/i.test(query))return;
 return {query,operand,namedEngine:!!named,engine:named&&/^you ?tube$/i.test(named[1])?'youtube' as const:'google' as const,
  placement:targetPlacement?requestedTab(targetPlacement[0],'current'):'current' as const};
}

function catalogAuthority(clause:string){
 const assigned=/^(.+?)(?:[;,]\s*(?:(?:and\s+)?then\s+)?|\s+(?:and then|then|and|followed by|after that|afterwards)\s+)((?:please\s+)?(?:search|look up)\b.*)$/i.exec(clause);
 const allocation=assigned&&tabObjective(assigned[1]);
 const allocates=allocation&&allocation.operation==='new'&&allocation.count===1;
 const searchClause=allocates?assigned![2]:clause;
 const search=catalogQuery(stripPoliteness(searchClause));
 if(!search||allocates&&search.placement==='new')return;
 return {...search,placement:allocates?'new' as const:search.placement};
}

function listAuthority(source:string){
 const command=stripPoliteness(trim(source));
 if(!/^(?:list|show(?: me)?|tell me what (?:are|is)|what (?:are|is)) (?:the )?(?:first|top) [\p{L}\p{N}]+ (?:items|(?:search )?results|links|videos)(?: on (?:this|the current) page)?$/iu.test(command))return;
 return presentedCount(command);
}

function hasClosedOperand(source:string):boolean{
 const clause=stripPoliteness(trim(source));
 if(forbidden.test(clause)||sideEffects.test(clause))return false;
 if(objectiveTabAuthority(clause)||reviewedResultClause.test(clause)||listAuthority(clause))return true;
 const item=contextualOrdinal(clause);
 if(item&&typeof item.position==='number')return true;
 const summary=summaryAuthority(clause);
 if(summary&&!summary.heading)return true;
 // Do not infer a boundary in a free-text heading, destination, or search
 // term. These must have an explicit closer (quote or tab-placement suffix).
 const masked=clauseMask(clause);
 if(masked?.endsWith('\u0000')&&(catalogAuthority(clause)||summary||namedItemAuthority(clause)))return true;
 return /\b(?:in|on) (?:a |the )?(?:same|current|this|existing|new|another|separate) tab$/i.test(clause)&&
  !!(groundedDestination(clause)||catalogAuthority(clause));
}

// Reflow is opt-in for provider proposals. The provider can identify where
// readable instructions begin and end, but cannot grant an extra effect,
// omit a user constraint, mutate any operand or supply rewritten commands.
const connector=/(?:^|[\s,;.!?])(?:and[, ]+)?(?:once (?:you(?:'|’)re done(?: with that)?|that(?:'|’)s done)|after you(?:'|’)ve done that|after you (?:finish|complete) (?:that|the first read|the previous step)|when you(?:'|’)re done(?: with that)?|with that (?:done|complete)|as a (?:next|final) step)(?=$|[\s,;.!?])/i;
const punctuation=/^[\s,;.!?]*$/u;
const readCapabilities=new Set(['summarize_page','list_items']);
export const publicReflowCapabilities=['navigate','catalog_search','list_items','open_link','play_media','tab','summarize_page','unsupported'] as const;
const publicEffects=new Set<string>(['navigate','catalog_search','open_link','play_media','tab']);
const reflowAction=/\b(?:navigate|open|visit|view|search|look up|play|watch|mute|unmute|zoom|describe|summari[sz]e|find|locate|list|show|quote|overview|summary|what does)\b/gi;

function compoundOrdinalAnchor(source:string){
 const suffix=/\s+(?:in|on) (?:a |the )?(?:new|another|separate) tab$/i.exec(source);
 const anchor=semanticOrdinalAnchor(suffix?source.slice(0,suffix.index):source);
 if(!anchor||suffix&&anchor.capability!=='open_link')return;
 return {...anchor,placement:suffix?'new' as const:'current' as const};
}

/** Recognize a sequence of independently grounded public instructions,
 * not a catalog of full commands. An unrecognized clause never qualifies
 * merely because a model might assign it a capability. */
function structuralPublicClauses(goal:string):string[]|undefined{
 const clauses=rawObjectiveClauses(goal,true);
 if(clauses.length<2||clauses.length>10)return;
 let effects=0;
 for(const source of clauses){
  const clause=stripPoliteness(source);
  if(forbidden.test(source)||sideEffects.test(source))return;
  const tab=objectiveTabAuthority(clause);
  const search=catalogAuthority(clause);
  const ordinal=contextualOrdinal(clause)??compoundOrdinalAnchor(clause);
  const destination=reviewedResultClause.test(clause)?undefined:groundedDestination(clause);
  if(tab&&compoundTabCount(tab)&&['new','mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom','next','previous'].includes(tab.operation)||
     search?.namedEngine||ordinal||namedItemAuthority(clause)||reviewedResultClause.test(clause)||destination&&!destination.follow){
   effects++;continue;
  }
  if(!pageDiscoveryAuthority(clause)&&!summaryAuthority(clause)&&!listAuthority(clause))return;
 }
 return effects?clauses:undefined;
}

/** The local model may recover nonstandard instruction boundaries, including
 * around public effects. Source-complete coverage and the normal authority
 * binder are still mandatory. This is not a grant to infer new effects. */
export function publicEffectReflowRequest(goal:string){
 return !localObjectiveProposal(goal)&&eligiblePublicEffectReflow(goal);
}
function eligiblePublicEffectReflow(goal:string){
 const masked=clauseMask(goal);
 if(!masked||forbidden.test(goal)||sideEffects.test(goal)||
    /\b(?:if|otherwise|or|unless|whenever|repeat|until)\b/i.test(masked))return false;
 return !!structuralPublicClauses(goal)||connector.test(masked)&&
  /\b(?:navigate|open|visit|view|search|look up|play|watch|mute|unmute|zoom)\b/i.test(masked)&&
  Array.from(masked.matchAll(reflowAction)).length>=2;
}

export function possibleModelObjectiveCompound(goal:string){
 const masked=clauseMask(goal);
 return !!masked&&connector.test(masked)&&!forbidden.test(goal)&&!sideEffects.test(goal)&&
  Array.from(masked.matchAll(/\b(?:describe|summari[sz]e|find|locate|list|show|quote|overview|summary|what does)\b/gi)).length>=2;
}

export function compoundObjectiveIntent(goal:string,allowEffectReflow:boolean){
 const proposal=localObjectiveProposal(goal);
 const sequence=explicitSequence(goal);
 const compound=!!proposal||possibleCompound(goal);
 if(proposal)return {kind:'deterministic' as const,proposal,sequence,compound};
 if(allowEffectReflow&&eligiblePublicEffectReflow(goal))return {kind:'public_effects' as const,sequence,compound};
 if(possibleModelObjectiveCompound(goal))return {kind:'reads' as const,sequence,compound};
 return {kind:'unresolved' as const,sequence,compound};
}

function modelObjectiveClauses(entries:readonly WireObjective[],goal:string,effects:boolean):string[]|undefined{
 if(entries.length<2||entries.length>10||
    !(effects?publicEffectReflowRequest(goal):possibleModelObjectiveCompound(goal))||
    entries.some(entry=>!readCapabilities.has(entry.capability)&&!(effects&&publicEffects.has(entry.capability))))return;
 const seen=new Set<string>();
 for(const {id,dependsOn} of entries){
  if(seen.has(id)||new Set(dependsOn).size!==dependsOn.length||dependsOn.some(dep=>!seen.has(dep)))return;
  seen.add(id);
 }
 // Explicit source boundaries already supply the exact instruction spans.
 // A model must account for every one, in order, including repeated text.
 const structured=effects?structuralPublicClauses(goal):undefined;
 if(structured){
  if(entries.length!==structured.length||entries.some((entry,index)=>
   trim(entry.source)!==structured[index]||entry.capability==='catalog_search'&&!catalogAuthority(stripPoliteness(structured[index]))?.namedEngine))return;
  return structured;
 }
 const masked=clauseMask(goal)!;
 const clauses:string[]=[];
 let end=0;
 for(const [index,entry] of entries.entries()){
  const source=entry.source.trim();
  if(!source||effects&&entry.capability==='catalog_search'&&!catalogAuthority(stripPoliteness(trim(source)))?.namedEngine)return;
  const at=goal.indexOf(source);
  if(at<end||goal.indexOf(source,at+1)!==-1)return;
  const through=at+source.length;
  // Text inside a quoted operand is not a user-authored action. The
  // provider cannot selectively strip a quoted qualifier from the span.
  if((masked[at-1]==='\u0000'&&masked[at]==='\u0000')||
   (masked[through-1]==='\u0000'&&masked[through]==='\u0000'))return;
  const gap=goal.slice(end,at);
  if(!index){if(!punctuation.test(gap))return}
  else if(!gap||punctuation.test(gap)&&!/[;,!.?\r\n]/.test(gap)&&!/[.!?]$/.test(entries[index-1].source.trim()))return;
  else if(!punctuation.test(gap)){
   const match=connector.exec(gap)??(effects?/^[\s,;.!?]*(?:and then|then|and|followed by|after that|afterwards)(?=$|[\s,;.!?])/i.exec(gap):null);
   if(!match||!punctuation.test(gap.slice(0,match.index)+gap.slice(match.index+match[0].length)))return;
  }
  clauses.push(trim(source));end=through;
 }
 return punctuation.test(goal.slice(end))?clauses:undefined;
}

export function bindObjectiveAuthority(entries:readonly WireObjective[],goal:string,
 bindSite:(destination:NonNullable<ReturnType<typeof groundedDestination>>)=>string|undefined,
 options?:{allowModelReflow?:boolean;allowPublicEffectReflow?:boolean}):BoundObjective[]{
 const effects=options?.allowPublicEffectReflow===true;
 if(!effects&&(!options?.allowModelReflow||!possibleModelObjectiveCompound(goal)))
  return bindObjectiveEntries(entries,goal,bindSite,objectiveClauses(goal));
 const clauses=modelObjectiveClauses(entries,goal,effects);
 if(clauses){
  const rebuilt=bindObjectiveEntries(entries,goal,effects?bindSite:()=>undefined,clauses,effects);
  if(rebuilt.length>=entries.length&&rebuilt.every(({authority})=>authority.kind!=='unsupported'&&
     (!effects||authority.kind!=='tab'||['new','mute','unmute','zoom_in','zoom_out','zoom_reset','reset_zoom'].includes(authority.operation))))
   return rebuilt;
 }
 // An incomplete or effectful reflow isn't authority to run even a prefix.
 return [{id:'o1',dependsOn:[],source:goal,requirement:'unverified_follow_up',authority:{kind:'unsupported'}}];
}

function bindObjectiveEntries(entries:readonly WireObjective[],goal:string,bindSite:(destination:NonNullable<ReturnType<typeof groundedDestination>>)=>string|undefined,clauses:string[],semanticEffects=false):BoundObjective[]{
 const fallback=(source:string,id:string,dependsOn:readonly string[]):BoundObjective=>({id,dependsOn,source,requirement:'unverified_follow_up',authority:{kind:'unsupported'}});
 if(!clauses.length)return entries.map(entry=>fallback(entry.source,entry.id,entry.dependsOn));
 // Case or spacing changes must not create new authority for an otherwise
 // repeated effect. Preserve exact repeated local discovery only.
 const clauseKey=(source:string)=>source.toLowerCase().replace(/\s+/g,' ').trim();
 const keys=clauses.map(clauseKey);
 if(clauses.some((source,index)=>keys.indexOf(keys[index])!==keys.lastIndexOf(keys[index])&&
    !pageDiscoveryAuthority(stripPoliteness(source))))
  return [fallback(goal,'o1',[])];
 let last:BoundObjective|undefined;
 let newTabs=0,lastClause=-1;
 const covered=new Set<number>();
 // Repeated exact local page reads are independently safe to bind by
 // occurrence, but duplicated physical effect clauses remain ambiguous.
 const exactOrdered=entries.length===clauses.length&&entries.every((entry,index)=>{
  const source=clauses[index];
  return trim(entry.source)===source&&(clauses.indexOf(source)===clauses.lastIndexOf(source)||
   entry.capability==='summarize_page'&&!!pageDiscoveryAuthority(stripPoliteness(source)));
 });
 const settingCounts=new Map<string,number>();
 const orderedBindings:BoundObjective[]=[];
 const bindings=entries.map((entry,entryIndex):BoundObjective=>{
  const {id,capability,dependsOn}=entry,source=trim(entry.source);
  const args=entry.args as Record<string,unknown>;
  const base={id,dependsOn,source};
  const matches=exactOrdered?[entryIndex]:clauses.flatMap((part,index)=>
   part===source||part.startsWith(source+' ')||source.startsWith(part+' ')?[index]:[]);
  const done=(objective:BoundObjective)=>{last=objective;orderedBindings.push(objective);return objective};
  // An inferred action needs one identifiable user clause. Do not import
  // surrounding text or count the same source material as independent permissions.
  if(matches.length!==1||!goal.includes(entry.source)||forbidden.test(source)||covered.has(matches[0]))
   return done(fallback(source,id,dependsOn));
  const sourceOrder=matches[0],rawClause=clauses[sourceOrder],clause=stripPoliteness(rawClause);
  if(sourceOrder<=lastClause)throw Error('The proposed objectives changed the user’s operation order.');
  lastClause=sourceOrder;covered.add(sourceOrder);
  // A verb can be literal page text. Accept that distinction only for an
  // independently parsed local read whose complete clause and one-word
  // operand are copied from the user. Never reinterpret a joined effect.
  const discovery=capability==='summarize_page'?pageDiscoveryAuthority(clause):undefined;
  const singleLiteralRead=discovery&&source===rawClause&&args.instruction===entry.source&&/^[\p{L}\p{N}]+$/u.test(discovery.query);
  const tab=capability==='tab'&&source===rawClause?objectiveTabAuthority(clause):undefined;
  if(!tab&&(!operations.test(clause)||!operations.test(source))||sideEffects.test(clause)&&capability!=='send_prompt'&&!singleLiteralRead)
   return done(fallback(clause,id,dependsOn));
  if(capability==='tab'){
   if(tab&&tab.operation!=='back'&&compoundTabCount(tab)&&args.count===tab.count&&args.operation===tab.operation&&
    (tab.operation!=='new'||newTabs<3)){
    if(tab.operation==='new')newTabs++;
    if(tab.count>1)settingCounts.set(id,tab.count);
    return done({...base,requirement:'tab',authority:{kind:'tab',operation:tab.operation,...(pronounTabSetting(clause)?{requiresVerifiedResource:true}:{})}});
   }
  }
  if(capability==='navigate'){
   const destination=contextualOrdinal(clause)||compoundOrdinalAnchor(clause)?undefined:groundedDestination(clause);
   if(destination&&!reviewedResultClause.test(clause)&&!destination.follow&&typeof args.destination==='string'&&
    normalize(args.destination)===normalize(destination.reference)&&args.placement===destination.tab&&
    (destination.tab==='current'||newTabs<3)){
    const target=bindSite(destination);
    if(target){if(destination.tab==='new')newTabs++;return done({...base,requirement:'navigate',target,authority:{kind:'navigate',destination}})}
   }
  }
  if(capability==='catalog_search'){
   const search=catalogAuthority(clause);
   if(search&&(args.query===search.query||args.query===search.operand)&&
    (search.placement==='current'||newTabs<3)&&args.placement===search.placement){
    if(search.placement==='new')newTabs++;
    const {query,engine,placement}=search;
    if(search.operand===query&&relativeSectionQuery(query)){
     // Only ordered, document-preserving objectives may occur between
     // the public named source, optional tab allocation and this use.
     const provenance=relatedSectionProducers(orderedBindings,placement);
     const transform=search.namedEngine&&relatedSectionTransform(engine,query);
     if(!provenance||!transform||!last||!dependsOn.includes(last.id)||
        provenance.heading!==undefined&&!/^[\p{L}\p{N}][\p{L}\p{N} .+#-]{0,63}$/u.test(provenance.heading))return done(fallback(clause,id,dependsOn));
     const {source:producer,target,heading:topic,position}=provenance;
     const section:RelatedSectionSource={producer:producer.id,...(target?{targetTabProducer:target.id}:{}),
      ...(topic!==undefined?{heading:topic}:{position:position!})};
     const resource={type:'objective_output' as const,objectiveId:producer.id,revision:1,outputKey:'read_page' as const,evidence:'section' as const};
     const destinationTab=target?{type:'objective_output' as const,objectiveId:target.id,revision:1,outputKey:'tab' as const}:undefined;
     return done({...base,input:resource,requirement:'catalog_search',
      authority:{kind:'search',query:topic!==undefined?(transform==='section_heading_tutorials'?topic+' tutorials':topic):query,placement,engine,section},
      ...(destinationTab?{additionalInputs:[destinationTab]}:{})});
    }
    return done({...base,requirement:'catalog_search',authority:{kind:'search',query,placement,engine}});
   }
  }
  if(capability==='open_link'||capability==='play_media'){
   const named=namedItemAuthority(clause);
   if(named&&named.action===(capability==='open_link'?'open':'play')&&args.placement===named.placement&&
     typeof args.reference==='string'&&normalize(args.reference)===normalize(named.title)&&
     (named.placement==='current'||newTabs<3)){
    if(named.fromList&&(last?.authority.kind!=='list'||!dependsOn.includes(last.id)))return done(fallback(clause,id,dependsOn));
    if(named.placement==='new')newTabs++;
    return done({...base,requirement:capability,authority:named});
   }
   const exactOrdinal=contextualOrdinal(clause);
   // The semantic model may segment an unfamiliar current-page instruction,
   // but the same local closed-vocabulary anchor independently fixes its
   // action, singular target, rank and scope. No model-supplied rank is used.
   const anchor=!exactOrdinal&&semanticEffects&&source===rawClause?compoundOrdinalAnchor(clause):undefined;
   const ordinal=exactOrdinal??(anchor?{action:anchor.capability==='play_media'?'play' as const:'open' as const,
    scope:'current' as const,position:anchor.position}:undefined);
   const placement=anchor?.placement??requestedTab(clause,'current');
   const historical=ordinal?.scope==='user_presented'||ordinal?.scope==='presented'&&/\b(?:earlier|previous)\b/i.test(clause);
   const freshList=ordinal?.scope==='presented'&&!historical&&last?.authority.kind==='list'&&dependsOn.includes(last.id);
   // A displayed reference is not a generic ordinal. Only the explicit
   // immediately preceding list can ground it in this compound graph.
   if(historical||ordinal?.scope==='presented'&&!freshList)return done(fallback(clause,id,dependsOn));
   const lastShown=ordinal?.position==='last'&&freshList&&last?.authority.kind==='list'?last.authority.count:undefined;
   const position=typeof ordinal?.position==='number'?ordinal.position:lastShown;
   if(ordinal&&position!==undefined&&typeof args.reference==='string'&&goalContains(rawClause,args.reference)&&
      args.placement===placement&&ordinal.action===(capability==='open_link'?'open':'play')&&
      (placement==='current'||capability==='open_link'&&newTabs<3)){
    if(placement==='new')newTabs++;
    return done({...base,requirement:capability,authority:{kind:'item',...ordinal,position,placement}});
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
  if(capability==='list_items'&&listAuthority(clause)===args.count&&typeof args.count==='number'&&
    !entries.slice(0,entries.indexOf(entry)).some(v=>v.capability==='list_items'))
   return done({...base,requirement:'list_items',authority:{kind:'list',count:args.count}});
  if(capability==='summarize_page'&&typeof args.instruction==='string'&&goalContains(rawClause,args.instruction)){
   const headingFlow=exactHeadingCompoundRequest(goal),quotedFlow=exactExcerptFlowRequest(goal);
   const quote=quotedFlow?namedQuoteAuthority(clause):undefined;
   const extractCount=headingFlow||quotedFlow?excerptSummaryCount(clause):undefined;
   const exact=headingFlow?exactHeadingAuthority(clause):undefined,number=headingFlow?boundParagraphCount(clause):undefined;
   if(exact||number||quote||extractCount){
    if(args.instruction!==entry.source||source!==rawClause)return done(fallback(clause,id,dependsOn));
    if(exact||quote)return done({...base,requirement:'summarize_page',authority:(exact??quote)!});
    if(extractCount){
     if(!last||dependsOn.length!==1||dependsOn[0]!==last.id||
        last.authority.kind!=='quoted_section'&&last.authority.kind!=='heading_paragraphs')return done(fallback(clause,id,dependsOn));
     return done({...base,requirement:'summarize_page',authority:{kind:'excerpt_summary',heading:last.authority.heading,
      producer:last.id,paragraphCount:last.authority.count,count:extractCount},
      input:{type:'objective_output',objectiveId:last.id,revision:1,outputKey:'read_page',evidence:'paragraph_evidence'}});
    }
    if(last?.authority.kind!=='exact_heading'||dependsOn.length!==1||dependsOn[0]!==last.id)return done(fallback(clause,id,dependsOn));
    return done({...base,requirement:'summarize_page',authority:{kind:'heading_paragraphs',heading:last.authority.heading,producer:last.id,count:number!},
     input:{type:'objective_output',objectiveId:last.id,revision:1,outputKey:'read_page',evidence:'heading'}});
   }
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
 const omitted=clauses.filter((_,index)=>!covered.has(index));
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
 const bound=bindings.map((item,index)=>{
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
  const usesList=item.authority.kind==='item'||item.authority.kind==='named_item'&&item.authority.fromList;
  const collection=usesList&&prior?.authority.kind==='list'?
   {type:'objective_output' as const,objectiveId:prior.id,revision:1,outputKey:'collection' as const}:undefined;
  // A list itself is a read-only observation, but does not publish a page
  // output. For a subsequent settings operation, keep the conservative
  // immediate binding rule rather than inferring a different resource.
  const producer=immediate&&resourceOutputKind(immediate)?immediate:prior;
  const key=producer&&resourceOutputKind(producer);
  const evidence=key&&objectiveEvidenceView(producer,item,key);
  const resource=key&&!(key==='read_page'&&producer.authority.kind==='tab_headings'&&item.authority.kind!=='heading_comparison')&&acceptsResourceOutput(item,key)?
   {type:'objective_output' as const,objectiveId:producer.id,revision:1,outputKey:key,...(evidence?{evidence}:{})}:undefined;
  const input=item.input??collection??resource;
  if(item.authority.kind==='tab'&&item.authority.requiresVerifiedResource&&!input)
   return fallback(item.source,item.id,dependsOn);
  if(input&&!dependsOn.includes(input.objectiveId))dependsOn.push(input.objectiveId);
  // A presented collection can retain the producing page as a separate
  // prerequisite, but only if no navigation intervened before the list.
  const listSource=collection?bindings[priorIndex-1]:undefined;
  const listSourceKey=listSource&&resourceOutputKind(listSource);
  const additionalInputs:ObjectiveOutputReference[]=[...(item.additionalInputs??[]),
   ...(listSource&&(listSourceKey==='page'||listSourceKey==='read_page'&&listSource.authority.kind!=='tab_headings')?
    [{type:'objective_output' as const,objectiveId:listSource.id,revision:1,outputKey:listSourceKey}]:[])];
  for(const ref of additionalInputs)if(!dependsOn.includes(ref.objectiveId))dependsOn.push(ref.objectiveId);
  return {...item,dependsOn,...(input?{input}:{}),...(additionalInputs.length?{additionalInputs}:{})};
 });
 const unboundPronoun=bound.find((row,index)=>row.authority.kind==='unsupported'&&
  bindings[index]?.authority.kind==='tab'&&pronounTabSetting(stripPoliteness(row.source)));
 if(unboundPronoun)return [fallback(unboundPronoun.source,'o1',[])];
 if(!settingCounts.size)return bound;
 const reject=(row:BoundObjective)=>[fallback(row.source,row.id,[])];
 const first=bound.find(row=>settingCounts.has(row.id))!;
 if(bound.some(row=>row.authority.kind==='unsupported')||
    bound.length+[...settingCounts.values()].reduce((extra,count)=>extra+count-1,0)>10)return reject(first);
 // One source clause authorizes one counted operation. The extra nodes are
 // synthesized only here; there is no provider-controlled copy of its span.
 // Dependents wait for the final operation; each zoom still consumes the
 // original pinned page and has its own dispatch/verification receipt.
 const used=new Set(bound.map(row=>row.id)),terminal=new Map<string,string>(),byId=new Map<string,BoundObjective[]>();
 for(const row of bound){
  const count=settingCounts.get(row.id)??1;
  if(count>1&&row.input?.outputKey!=='page'&&row.input?.outputKey!=='tab')return reject(row);
  const step=count>1?{...row,countedSetting:{group:row.id,step:1}}:row;
  const chain:BoundObjective[]=[step];
  for(let stepNumber=1;stepNumber<count;stepNumber++){
   const id=Array.from({length:10},(_,i)=>'o'+(i+1)).find(id=>!used.has(id));
   if(!id||!row.input)return reject(row);
   used.add(id);
   chain.push({...step,id,countedSetting:{group:row.id,step:stepNumber+1},dependsOn:[...new Set([chain.at(-1)!.id,row.input.objectiveId])]});
  }
  byId.set(row.id,chain);
  terminal.set(row.id,chain.at(-1)!.id);
 }
 return bound.flatMap(row=>byId.get(row.id)!.map((step,index)=>index?step:
  {...step,dependsOn:step.dependsOn.map(dep=>terminal.get(dep)??dep)}));
}

// Reuse the existing browser-level language normalizer for one authored
// capability clause. Do not import its multi-operation splitting into a
// single objective or infer a new quantity, resource or placement.
const pronounTabSetting=(clause:string)=>/^(mute|unmute) it$/i.exec(clause)?.[1].toLowerCase() as 'mute'|'unmute'|undefined;
function objectiveTabAuthority(clause:string):TabObjective|undefined{
 const relative=pronounTabSetting(clause);
 if(relative)return {operation:relative,count:1};
 const direct=tabObjective(clause);
 if(direct)return direct;
 const plan=authorizedTabPlan(clause);
 return plan.length===1?plan[0]:undefined;
}

function compoundTabCount(tab:TabObjective){
 return tab.count===1||(tab.count===2&&(tab.operation==='zoom_in'||tab.operation==='zoom_out'));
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
  const tab=objectiveTabAuthority(command);
  const named=namedItemAuthority(command);
  const reviewed=reviewedResultClause.exec(command);
  const ordinal=contextualOrdinal(command);
  const destination=reviewed||ordinal||compoundOrdinalAnchor(command)?undefined:groundedDestination(command);
  const count=listAuthority(command);
  const summary=summaryAuthority(source);
  const discovery=pageDiscoveryAuthority(command);
  const search=catalogAuthority(command);
  const headingFlow=exactHeadingCompoundRequest(goal),quoteFlow=exactExcerptFlowRequest(goal);
  if(headingFlow&&(exactHeadingAuthority(command)||boundParagraphCount(command))||quoteFlow&&namedQuoteAuthority(command)||
     (headingFlow||quoteFlow)&&excerptSummaryCount(command)||discovery)entries.push({...base,capability:'summarize_page',args:{instruction:source}});
  else if(search)entries.push({...base,capability:'catalog_search',args:{query:search.query,placement:search.placement}});
  else if(tab&&compoundTabCount(tab)&&tab.operation!=='back')entries.push({...base,capability:'tab',args:{operation:tab.operation,count:tab.count}});
  else if(reviewed)entries.push({...base,capability:'open_link',args:{reference:reviewed[1],selector:null,placement:requestedTab(source,'current')}});
  else if(named)entries.push({...base,capability:named.action==='play'?'play_media':'open_link',args:{reference:named.title,placement:named.placement}});
  else if(destination&&!destination.follow)entries.push({...base,capability:'navigate',args:{destination:destination.reference,placement:destination.tab}});
  else if(ordinal&&(typeof ordinal.position==='number'||ordinal.position==='last'&&ordinal.scope==='presented'))entries.push({...base,capability:ordinal.action==='play'?'play_media':'open_link',args:{reference:source,placement:requestedTab(source,'current')}});
  else if(count)entries.push({...base,capability:'list_items',args:{count}});
  else if(summary)entries.push({...base,capability:'summarize_page',args:{instruction:source}});
  else return;
 }
 const bound=bindObjectiveAuthority(entries,goal,()=> 'site-1');
 return bound.length>=entries.length&&bound.every(o=>o.authority.kind!=='unsupported')?entries:undefined;
}
