import {presentedCount} from '../agent/item-catalog';
import {summaryAuthority,type BoundObjective} from '../agent/objective-authority';
import type {ReadOnlyContinuationRequirement} from './contracts';

export type ReadOnlySelection={taskId:string;requirement:ReadOnlyContinuationRequirement};

/** Require a new standalone command. A historic record never supplies the
 * page address, list count, topic, excerpts or permission. */
export function readOnlyContinuationObjective(goal:string,requirement:ReadOnlyContinuationRequirement):BoundObjective|undefined{
 const base={id:'o1',source:goal,dependsOn:[]};
 if(requirement==='summarize_page'){
  const authority=summaryAuthority(goal);
  return authority?{...base,requirement,authority}:undefined;
 }
 if(requirement!=='list_items')return;
 const count=presentedCount(goal.replace(/\bsearch\s+results\b/gi,'results'));
 const command=goal.normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim();
 if(!count||!/^(?:(?:please|can you|could you) )*(?:list|show(?: me)?|tell me what (?:are|is)|what (?:are|is)) (?:the )?(?:first|top) [a-z0-9]+ (?:items|(?:search )?results|links|videos)(?: (?:on|from) (?:this|the current) page)?$/.test(command))return;
 return {...base,requirement,authority:{kind:'list',count}};
}
