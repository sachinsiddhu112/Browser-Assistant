import {objectiveClauseMask} from '@browser-assistant/shared';

type ExplicitSequence={kind:'invalid'}|{kind:'numbered'|'spoken';sources:readonly string[]};
const numbered=/^(?:step\s+)?([1-9]\d?)(?:[.)]|:|\s+[-–])\s+/i;
const spoken=/^(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|next|finally)[,:]\s+/i;
const ordinals=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
const condition=/\b(?:if|unless|otherwise|provided that|in case|depending on|until|whenever|on condition)\b/i;

/** Extract an explicit ordered structure, not a guessed split on general
 * prose. Location and punctuation are meaningful only outside quotations.
 * A declared but malformed sequence must not fall through as a single task. */
export function explicitSequence(goal:string):ExplicitSequence|undefined{
 const mask=objectiveClauseMask(goal);
 // Treat Step N labels and bullet-style numbering as declared only when
 // there are multiple lines/semicolons. This leaves ordinary single requests
 // like "First, show me the title" in the usual interpretation path.
 if(!/[\n;]/.test(goal))return;
 const head=(mask??goal).trimStart();
 const isNumbered=numbered.test(head),isSpoken=spoken.test(head);
 if(!isNumbered&&!isSpoken)return;
 if(mask===undefined)return {kind:'invalid'};
 const segments:Array<{source:string;masked:string}>=[];
 let start=0;
 for(const boundary of [...mask.matchAll(/[;\r\n]+/g),undefined]){
  const end=boundary?.index??mask.length;
  const raw=goal.slice(start,end);
  const before=raw.length-raw.trimStart().length;
  if(raw.trim())segments.push({source:raw.trim(),masked:mask.slice(start+before,end).trimEnd()});
  start=end+(boundary?.[0].length??0);
 }
 if(isSpoken&&segments.filter(segment=>spoken.test(segment.masked)).length<2)return;
 if(segments.length<2||segments.length>10)return {kind:'invalid'};
 const sources:string[]=[];
 for(const [index,{source,masked}] of segments.entries()){
  const marker=(isNumbered?numbered:spoken).exec(masked);
  if(!marker)return {kind:'invalid'};
  const key=marker[1].toLowerCase();
  const inOrder=isNumbered?Number(key)===index+1:
   key===ordinals[index]||key==='next'&&index>0||key==='finally'&&index===segments.length-1;
  if(!inOrder||condition.test(masked.slice(marker[0].length)))return {kind:'invalid'};
  const operand=source.slice(marker[0].length).trim();
  if(!operand)return {kind:'invalid'};
  sources.push(operand);
 }
 return {kind:isNumbered?'numbered':'spoken',sources};
}


/** Compare against the actual authored sequence, not the optional model-free
 * proposal. Only locally synthesized counted settings share one source slot.
 * Two separate reads with identical wording remain two authored instructions. */
export function coversExplicitSequence(sequence:ExplicitSequence,graph:readonly {
 id:string;source:string;authority:{kind:string};countedSetting?:{group:string;step:number}
}[]|undefined){
 if(sequence.kind==='invalid'||!graph?.length)return false;
 const clean=(source:string)=>source.trim().replace(/[.!?]+$/,'').trim();
 const authored=sequence.sources.map(clean),seen=new Set<string>(),groups=new Set<string>();
 let index=0,previous:typeof graph[number]|undefined;
 for(const objective of graph){
  if(objective.authority.kind==='unsupported'||seen.has(objective.id))return false;
  seen.add(objective.id);
  const counted=objective.countedSetting;
  if(counted&&counted.step>1){
   if(objective.authority.kind!=='tab'||previous?.countedSetting?.group!==counted.group||
      previous.countedSetting.step+1!==counted.step||clean(previous.source)!==clean(objective.source))return false;
  }else{
   if(counted&&(counted.step!==1||counted.group!==objective.id||groups.has(counted.group)||objective.authority.kind!=='tab'))return false;
   if(counted)groups.add(counted.group);
   if(authored[index++]!==clean(objective.source))return false;
  }
  previous=objective;
 }
 return index===authored.length;
}
