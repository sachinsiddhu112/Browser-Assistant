/** Conservative spelling repair for grammatical words, not destinations,
 * action verbs, ranks or free-form instructions. Never autocorrect negation,
 * historical references, placement, or an arbitrary user command. */
const vocabulary=['check','current','page','tab','video','result','item','link'] as const;
const forbidden=/\b(?:not|never|unless|except|instead|earlier|previous|last|before|new|another|separate|send|submit|delete|close|download|upload|password|secret)\b/i;
function oneEdit(a:string,b:string){
 if(a===b||Math.abs(a.length-b.length)>1)return false;
 if(a.length===b.length){
  const differences=Array.from(a).map((c,i)=>c!==b[i]?i:-1).filter(i=>i>=0);
  return differences.length===1||differences.length===2&&differences[1]===differences[0]+1&&
   a[differences[0]]===b[differences[1]]&&a[differences[1]]===b[differences[0]];
 }
 const [long,short]=a.length>b.length?[a,b]:[b,a];
 for(let i=0;i<long.length;i++)if(long.slice(0,i)+long.slice(i+1)===short)return true;
 return false;
}
export function repairOrdinalGrammar(goal:string){
 if(goal.length>160||forbidden.test(goal)||!/^[a-z0-9\s,.!?]+$/i.test(goal))return;
 const tokens=goal.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/,/g,' ').split(/\s+/);
 // Never rewrite numbers or effect words. A correction is useful only when
 // the repaired full sentence independently passes the ordinal authority.
 const fixed=tokens.map(token=>{
  if(token.length<4||vocabulary.some(word=>word===token)||['play','watch','open','visit','view','listen','look','inspect','please','this','then','from','the','and','one','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'].includes(token))return token;
  const options=vocabulary.filter(word=>oneEdit(token,word));
  return options.length===1?options[0]:token;
 });
 if(fixed.join(' ')===tokens.join(' '))return;
 const command=fixed.join(' ');
 // Only the explicit current-page ordinal lane permits automatic correction.
 // Action and number must be unmodified, and the entire input must parse.
 if(!/\b(?:current|this) (?:tab|page)\b/.test(command)||!tokens.some(t=>/^(?:play|watch|open|visit|view)$/.test(t)))return;
 return command;
}

/** Detect an explicit but unresolved numeric request for clarification.
 * This is deliberately looser than the semantic authorization envelope. */
export function ordinalClarificationAnchor(goal:string){
 if(goal.length>160||forbidden.test(goal)||!/^[a-z0-9\s,.!?]+$/i.test(goal))return;
 const actions=[...goal.matchAll(/\b(play|watch|open|visit|view)\b/gi)];
 const positions=[...goal.matchAll(/\b([1-9]|1[0-2])(?:st|nd|rd|th)?\b/g)];
 if(actions.length!==1||positions.length!==1||!/\b(?:current|this) (?:tab|page)\b/i.test(goal))return;
 return {action:/^(?:play|watch)$/i.test(actions[0][1])?'play' as const:'open' as const,position:Number(positions[0][1])};
}
