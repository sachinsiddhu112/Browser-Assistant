import {objectiveClauseMask,objectiveQuoteEnds} from '@browser-assistant/shared';
import type {SectionEvidence} from './section-evidence';

export type ConditionalRead={
 kind:'conditional_read';
 predicate:{kind:'exact_rendered_heading';scope:'current_main_document';heading:string};
 consequent:{kind:'quote_section_paragraphs';count:number};
};
export type ConditionalSetting={
 kind:'conditional_setting';
 predicate:ConditionalRead['predicate'];
 consequent:{kind:'tab_setting';operation:'mute'|'unmute'};
};
type ConditionalIntent=ConditionalRead|ConditionalSetting|{kind:'unsupported'};
const introductory=/^(?:if|unless|provided that|in case|depending on|only if)\b/i;
const additional=/^when\b[^,]+,\s*(?:then\s+)?(?:open|click|send|read|show|quote|summari[sz]e|list|mute|unmute)\b|\bonly if\b|(?:;|,\s*then)\s*(?:if|unless|provided that)\b/i;
const amount='(one|two|three|four|[1-4])';
const leadingAction=new RegExp('^(?:show|quote) (?:me )?the next '+amount+' paragraphs?$', 'i');
const invertedAction=new RegExp('^(?:show|quote) (?:me )?the next '+amount+' paragraphs? under (?:the )?heading (.+?) only if that heading is (?:visible|rendered) on (?:this|the current) page$', 'i');

function literalHeading(raw:string){
 const close=objectiveQuoteEnds[raw[0]];
 if(!close||!raw.endsWith(close))return;
 const heading=raw.slice(1,-1).trim();
 if(!heading||heading.length>88||!/[\p{L}\p{N}]/u.test(heading)||/[@<>\r\n]|https?:|[\u0000-\u001f]/i.test(heading))return;
 // Reject several adjacent quoted phrases masquerading as a single label.
 if(objectiveClauseMask(raw)!=='\u0000'.repeat(raw.length)||heading.includes(close))return;
 return heading;
}

/** Interpret only explicit, bounded conditionals. A provider cannot supply
 * the condition, comparison, alternate branch, action or requested count. */
export function conditionalReadIntent(goal:string):ConditionalIntent|undefined{
 const command=goal.trim().replace(/^please\s+/i,'').replace(/[.!?]+$/,'').trim();
 const masked=objectiveClauseMask(command);
 if(!introductory.test(command)&&!additional.test(masked??command))return;
 if(masked===undefined)return {kind:'unsupported'};
 let heading:string|undefined,value:string|undefined,setting:'mute'|'unmute'|undefined;
 const inverted=invertedAction.exec(command);
 if(inverted){heading=literalHeading(inverted[2]);value=inverted[1]}
 else{
  // The predicate delimiter must be outside the user's literal heading.
  const delimiter=masked.indexOf(',');
  const follow=delimiter>=0?command.slice(delimiter+1).trim():'';
  const action=leadingAction.exec(follow);
  const tabSetting=/^(mute|unmute) (?:this|the current) tab$/i.exec(follow);
  const condition=delimiter>=0?command.slice(0,delimiter).trim():'';
  const first=/^if (?:the )?heading\s+(.+?)\s+is (?:visible|rendered) on (?:this|the current) page$/i.exec(condition);
  const second=/^if (?:this|the current) page has (?:a|the) (?:visible|rendered) heading (?:called|titled|named)\s+(.+)$/i.exec(condition);
  if((action||tabSetting)&&(first||second)){
   heading=literalHeading((first??second)![1]);value=action?.[1];
   setting=tabSetting?.[1].toLowerCase() as typeof setting;
  }
 }
 if(!heading)return {kind:'unsupported'};
 const predicate={kind:'exact_rendered_heading' as const,scope:'current_main_document' as const,heading};
 if(setting)return {kind:'conditional_setting',predicate,consequent:{kind:'tab_setting',operation:setting}};
 if(!value)return {kind:'unsupported'};
 const count=Number(value)||['one','two','three','four'].indexOf(value.toLowerCase())+1;
 return {kind:'conditional_read',predicate,consequent:{kind:'quote_section_paragraphs',count}};
}

export type ConditionalReadResult=
 | {status:'not_matched'}
 | {status:'unknown'}
 | {status:'matched_insufficient'}
 | {status:'matched';heading:string;paragraphs:readonly string[]};

/** Callers establish the same current page, tab and document identity.
 * Both snapshots must agree; uncertainty never authorizes the consequent. */
export function confirmConditionalRead(before:SectionEvidence|undefined,after:SectionEvidence|undefined,count:number):ConditionalReadResult{
 if(!Number.isInteger(count)||count<1||count>4)return {status:'unknown'};
 if(before?.status==='missing'&&after?.status==='missing')return {status:'not_matched'};
 if(before?.status!=='verified'||after?.status!=='verified'||before.heading!==after.heading||
  JSON.stringify(before.excerpts.slice(0,count))!==JSON.stringify(after.excerpts.slice(0,count)))return {status:'unknown'};
 if(after.excerpts.length<count)return {status:'matched_insufficient'};
 return {status:'matched',heading:after.heading,paragraphs:after.excerpts.slice(0,count)};
}
