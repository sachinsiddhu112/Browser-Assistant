import {parseSiteIntent} from './site-intent';

const ordinals:Record<string,number>={first:1,second:2,third:3,one:1,two:2,three:3};
type Source={title:string;url:string};
/** An explicit ordinal can only refer to the numbered, verified source list. */
export function sourceFollowup(input:string,sources:readonly Source[]){
 const match=/^(?:please\s+)?open\s+(?:the\s+)?(?:(?:source|result)\s+(first|second|third|one|two|three|[1-3])|(first|second|third|[1-3])\s+(?:source|result|one))(?:\s+in\s+(?:a\s+)?new\s+tab)?(?:[,;]?\s+then\s+(.+?))?[.!?]?$/i.exec(input.trim());
 if(!match)return null;
 const token=(match[1]??match[2]).toLowerCase();
 const number=ordinals[token]??Number(token);
 const goal=match[3]?.trim();
 const source=sources[number-1];
 const site=source&&parseSiteIntent('Open '+source.url);
 if(!source||!site)return {type:'missing' as const,number};
 return {type:'site' as const,number,title:source.title,site:{...site,goal}};
}
