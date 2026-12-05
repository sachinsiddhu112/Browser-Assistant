import {CurrentOrdinalInterpretation} from '@browser-assistant/shared';

const cardinals=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const ordinals=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'];
const actions={play:'play_media',watch:'play_media',open:'open_link',visit:'open_link',view:'open_link'} as const;
const targets={play_media:new Set(['clip','video']),open_link:new Set(['item','link'])} as const;
const scopes=new Set(['on this page','from this page','in this page','on the current page','from the current page',
 'in this tab','from this tab','in the current tab','from the current tab','on this tab','on the current tab','on this document','in this document','from this document','on the current document','in the current document','from the current document']);
const glue=new Set(['please','can','could','would','you','for','me','the','at','in','position','number','numbered','rank','listed']);
type Token={value:string;start:number;end:number};
function tokens(source:string):Token[]{
 return [...source.matchAll(/[a-z]+|\d+(?:st|nd|rd|th)?/gi)].map(m=>({value:m[0].toLowerCase(),start:m.index,end:m.index+m[0].length}));
}
function position(token:string,rankMarker:boolean){
 const ordinal=ordinals.indexOf(token)+1;
 if(ordinal)return ordinal;
 const m=/^([1-9]|1[012])(st|nd|rd|th)?$/.exec(token);
 // A correctly suffixed ordinal is explicit even without a rank marker.
 // Bare digits and cardinal words still require an authored rank marker.
 if(!rankMarker&&!m?.[2])return;
 const cardinal=cardinals.indexOf(token)+1;
 if(cardinal)return cardinal;
 if(!m)return;
 const rank=Number(m[1]);
 if(!m[2]||m[2]=== (rank===1?'st':rank===2?'nd':rank===3?'rd':'th'))return rank;
}
function one<T>(items:T[]){return items.length===1?items[0]:undefined}

/** Local policy is a closed vocabulary with four independent authored anchors.
 * Unaccounted words, historical scope, another effect, negation, conditions and
 * cardinal quantities never reach this model lane. Connector words may be
 * arranged naturally; a model may clarify the reading, not supply authority. */
export function semanticOrdinalAnchor(goal:string){
 if(goal.length>160||!/^[a-z0-9 ,.!?]+$/i.test(goal)||/[.!?].*[a-z0-9]/i.test(goal))return;
 const all=tokens(goal);
 const action=one(all.filter(t=>Object.hasOwn(actions,t.value)));
 if(!action)return;
 const capability=actions[action.value as keyof typeof actions];
 const target=one(all.filter(t=>targets[capability].has(t.value)));
 if(!target)return;
 const scope=one(all.flatMap((_,i)=>[3,4].flatMap(n=>{
  const ts=all.slice(i,i+n);
  return ts.length===n&&scopes.has(ts.map(t=>t.value).join(' '))?
   [{start:ts[0].start,end:ts[n-1].end}]:[];
 })));
 if(!scope)return;
 const rank=one(all.filter(t=>ordinals.includes(t.value)||cardinals.includes(t.value)||/^\d/.test(t.value)));
 if(!rank)return;
 const at=all.indexOf(rank),previous=all[at-1]?.value;
 const explicitRankMarker=['number','numbered','rank','position'].includes(previous??'');
 const rankPosition=position(rank.value,explicitRankMarker);
 if(!rankPosition)return;
 // Sentence punctuation and spaces are harmless between phrases, but an
 // evidence phrase must itself be a single contiguous phrase.
 const scopeText=goal.slice(scope.start,scope.end);
 if(!scopes.has(scopeText.toLowerCase().replace(/ +/g,' ')))return;
 for(const t of all){
  if(t===action||t===target||t===rank||t.start>=scope.start&&t.end<=scope.end)continue;
  if(!glue.has(t.value))return;
 }
 // Exclude questions about an action and descriptions rather than instructions.
 // Recognize a leading current scope, politeness, and a finite imperative or
 // a positive addressed modal. This is not a parser for the object ordering.
 const request=all.filter(t=>t.start<scope.start||t.end>scope.end).map(t=>t.value);
 if(request[0]==='please')request.shift();
 if(['can','could','would'].includes(request[0])&&request[1]==='you')request.splice(0,2);
 if(request[0]==='please')request.shift();
 if(request[0]!==action.value)return;
 const copy=(t:{start:number;end:number})=>goal.slice(t.start,t.end);
 return {capability,position:rankPosition,evidence:{action:copy(action),rank:copy(rank),target:copy(target),scope:scopeText}};
}
export function bindSemanticOrdinal(raw:string,anchor:NonNullable<ReturnType<typeof semanticOrdinalAnchor>>){
 let response:unknown;
 try{response=JSON.parse(raw)}catch{return}
 const parsed=CurrentOrdinalInterpretation.safeParse(response);
 if(!parsed.success)return;
 const {capability,reference,evidence}=parsed.data;
 if(capability!==anchor.capability||reference.position!==anchor.position||
  evidence.action!==anchor.evidence.action||evidence.rank!==anchor.evidence.rank||
  evidence.target!==anchor.evidence.target||evidence.scope!==anchor.evidence.scope)return;
 return {action:capability==='play_media'?'play' as const:'open' as const,scope:'current' as const,position:reference.position};
}

const text=(maxLength:number)=>({type:'string',minLength:1,maxLength});
const object=(properties:Record<string,unknown>)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
export const semanticOrdinalFormat=object({
 version:{type:'integer',enum:[1]},relationship:{type:'string',enum:['new_task']},
 scope:{type:'string',enum:['current_page']},quantity:{type:'integer',enum:[1]},placement:{type:'string',enum:['current']},
 capability:{type:'string',enum:['open_link','play_media']},
 reference:object({kind:{type:'string',enum:['ordinal']},position:{type:'integer',minimum:1,maximum:12}}),
 evidence:object({action:text(20),rank:text(24),target:text(20),scope:text(48)}),
});
export const semanticOrdinalPrompt=[
 'Interpret a single explicit positive user instruction about one item in the current document.',
 'Copy the exact authored action word, rank token, singular item noun, and whole current-document scope phrase into evidence.',
 'Distinguish one item at an ordinal position from a quantity of items. Do not infer an unstated rank, action, or resource scope.',
 'Use play_media for playing one video or open_link for opening one ordinary link.',
 'Return only the structured interpretation. This is not tool execution and never includes a URL, selector, or resource handle.',
].join(' ');
