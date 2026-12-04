/** Parse closed, composable lexical slots rather than matching full user
 * sentences. This fast lane can express only a single current-catalog item,
 * never a historical reference, a separate tab, a conditional, or a write. */
type Action='play'|'open';
const requests=[
 {words:['start','playing'],action:'play'}, {words:['begin','playing'],action:'play'},
 {words:['put','on'],action:'play'}, {words:['play'],action:'play'},
 {words:['watch'],action:'play'}, {words:['open'],action:'open'},
] as const;
const localScopes=[
 ['on','this','page'],['in','this','tab'],['on','the','current','page'],['in','the','current','tab'],
 ['on','this','tab'],['in','this','document'],['on','this','document'],
] as const;
const localVideoScopes=[
 ['from','these','video','results'],['from','these','videos'],
 ['from','the','videos','on','this','page'],['from','the','video','results','in','this','tab'],
] as const;
const rankMarkers=[
 ['in','position'],['at','position'],['in','rank'],['at','rank'],
 ['number'],['position'],['rank'],
] as const;
const cardinals=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const ordinals=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'];
const begins=(rest:readonly string[],match:readonly string[])=>match.every((value,index)=>rest[index]===value);
const ends=(rest:readonly string[],match:readonly string[])=>rest.length>=match.length&&begins(rest.slice(-match.length),match);
const polite=(input:string[])=>{
 let rest=input;
 if(rest[0]==='please')rest=rest.slice(1);
 if(['can','could','would'].includes(rest[0])&&rest[1]==='you')rest=rest.slice(2);
 if(rest[0]==='please')rest=rest.slice(1);
 return rest;
};
function parseRank(words:readonly string[]){
 const marker=rankMarkers.find(entry=>begins(words,entry));
 const token=(marker?words.slice(marker.length):words);
 if(token.length!==1)return;
 const ordinal=ordinals.indexOf(token[0])+1;
 if(ordinal)return {position:ordinal,marked:!!marker};
 if(!marker)return; // “four videos” and “one video” are quantities, not ranks.
 const cardinal=cardinals.indexOf(token[0])+1;
 if(cardinal)return {position:cardinal,marked:true};
 const digit=/^([1-9]\d?)(st|nd|rd|th)?$/.exec(token[0]);
 if(!digit)return;
 const position=Number(digit[1]),suffix=position%100>=11&&position%100<=13?'th':
  ({1:'st',2:'nd',3:'rd'} as Record<number,string>)[position%10]??'th';
 if(!digit[2]||digit[2]===suffix)return {position,marked:true};
}
export function currentRankReference(goal:string):{action:Action;position:number;scope:'current'}|undefined{
 if(goal.length>160)return;
 const clean=goal.normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/,'');
 if(!/^[a-z0-9,\s]+$/.test(clean))return;
 let tokens=polite(clean.replace(/,/g,' ').split(/\s+/));
 if(tokens.at(-1)==='please')tokens=tokens.slice(0,-1);
 const scopes=[...localVideoScopes,...localScopes];
 const leading=scopes.find(scope=>begins(tokens,scope)),trailing=scopes.find(scope=>ends(tokens,scope));
 if(leading&&trailing)return;
 const scope=leading??trailing;
 const videoScope=scope&&localVideoScopes.some(candidate=>candidate===scope);
 if(leading)tokens=polite(tokens.slice(leading.length));
 if(trailing)tokens=tokens.slice(0,-trailing.length);
 const request=requests.find(entry=>begins(tokens,entry.words));
 if(!request)return;
 let object=tokens.slice(request.words.length);
 if(object[0]==='the')object=object.slice(1);
 const noun=request.action==='play'?'video':'item';
 const validNoun=(word:string)=>word===noun||videoScope&&request.action==='play'&&word==='one';
 if(request.action==='open'&&(!scope||videoScope))return;
 const nounPositions=object.map((word,index)=>validNoun(word)?index:-1).filter(index=>index>=0);
 if(nounPositions.length!==1)return;
 const [nounIndex]=nounPositions;
 if(nounIndex!==0&&nounIndex!==object.length-1)return;
 const rank=parseRank(nounIndex===0?object.slice(1):object.slice(0,-1));
 if(!rank)return;
 // Preserve the existing unqualified “play the fourth video” follow-up.
 // The current lane requires new evidence, not a fresh interpretation of it.
 if(!rank.marked&&request.words.length===1&&!leading&&!videoScope)return;
 return {action:request.action,position:rank.position,scope:'current'};
}
