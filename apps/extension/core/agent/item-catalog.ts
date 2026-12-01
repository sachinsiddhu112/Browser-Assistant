import type {PageItem} from '@browser-assistant/shared';
import {clearNavigationReference} from '../navigation-intent';

export type BoundItem=PageItem & {url:string;nodeRef?:string};
const words=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'];
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function ordinal(text:string){
 const clean=norm(text).replace(/^(?:the|number|item|result|video) /,'')
  .replace(/ (?:one|item|result|link|video|card|product|song)$/,'');
 const word=words.indexOf(clean);
 if(word!==-1)return word+1;
 const n=/^([1-9]\d?)(?:st|nd|rd|th)?$/.exec(clean);
 return n?Number(n[1]):null;
}
export function resolveItem(items:readonly BoundItem[],type:'title'|'position'|'description',value:string,group?:string){
 const selected=group?items.filter(i=>i.groupId===group):items;
 if(type==='position'){
  const position=ordinal(value);
  if(position===null)return [];
  const groups=[...new Set(selected.filter(i=>i.collection==='content').map(i=>i.groupId))];
  const pool=group?selected:groups.length?selected.filter(i=>groups.includes(i.groupId)):selected;
  return pool.filter(i=>i.position===position);
 }
 const target=norm(value);
 if(!target)return [];
 const exact=selected.filter(i=>norm(i.title)===target);
 if(type==='title'||exact.length)return exact;
 if(target.length<3)return [];
 return selected.filter(i=>(' '+norm(i.title)+' ').includes(' '+target+' '));
}
export function goalContains(goal:string,value:string){
 const term=norm(value);
 return !!term&&(' '+norm(goal)+' ').includes(' '+term+' ');
}
export function explicitItemOpen(goal:string,item:BoundItem,items:readonly BoundItem[]){
 if(/\b(?:and|then|after that)\b/i.test(goal))return false;
 const group=items.filter(x=>x.groupId===item.groupId),index=group.findIndex(x=>x.id===item.id);
 if(index<0)return false;
 if(items.filter(x=>norm(x.title)===norm(item.title)).length===1&&clearNavigationReference(goal,item.title,index,group.map(x=>({label:x.title}))))return true;
 const preferred=items.some(x=>x.collection==='content')?items.filter(x=>x.collection==='content'):items;
 if(new Set(preferred.map(x=>x.groupId)).size!==1||!preferred.some(x=>x.id===item.id))return false;
 return [words[index], 'item '+(index+1),'result '+(index+1),String(index+1)+(['st','nd','rd'][index]??'th')]
  .some(reference=>clearNavigationReference(goal,reference,index,group.map(x=>({label:x.title}))));
}
