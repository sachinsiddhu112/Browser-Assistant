// A fail-closed relevance check, not a factual entailment or quality score.
// Runs locally over the same freshly verified evidence given to the model.
const stop=new Set(('a an and are as at be been but by can does for from has have in into is it its may not of on or should so that the their then they this to was were when where which while will with your').split(' '));
const segmenter=new Intl.Segmenter(undefined,{granularity:'word'});
const numeric=/^[+\-\u2212]?\p{Nd}/u;
const fields=(text:string)=>{
 const normalized=text.normalize('NFKC').toLowerCase();
 const words=Array.from(segmenter.segment(normalized)).flatMap(({segment,isWordLike})=>
  isWordLike&&/^\p{L}[\p{L}\p{M}'’]*$/u.test(segment)&&!stop.has(segment)&&
   (segment.length>=3||/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(segment))?[segment]:[]);
 const numbers=Array.from(normalized.matchAll(/[+\-\u2212]?\p{Nd}+(?:[.,]\p{Nd}+)*/gu),m=>m[0].replace('\u2212','-').replace(/^\+/,''));
 return new Set([...words,...numbers]);
};

export function countedSummaryGrounded(points:readonly string[],excerpts:readonly string[]){
 if(!points.length||points.length>8||!excerpts.length||excerpts.length>16||
  points.some(p=>!p||p.length>220)||excerpts.some(e=>!e||e.length>450))return false;
 const evidence=excerpts.map(fields);
 return points.every(point=>{
  // Check each independently written assertion against a single source
  // excerpt. Unrelated snippets can't combine to supply missing numbers.
  const clauses=point.split(/(?<=[.!?;])\s+/u);
  return clauses.every(clause=>{
   const terms=[...fields(clause)],numbers=terms.filter(t=>numeric.test(t)),words=terms.filter(t=>!numeric.test(t));
   const required=Math.max(1,Math.ceil(words.length/3));
   return words.length>0&&evidence.some(row=>numbers.every(n=>row.has(n))&&
    words.filter(word=>row.has(word)).length>=required);
  });
 });
}
