import {objectiveClauseMask,objectiveQuoteEnds} from '@browser-assistant/shared';

/** Copies one complete quoted payload. An unquoted, generated, or mixed
 * instruction is never treated as permission to insert text verbatim. */
export function literalComposerText(source:string):string|undefined{
 const command=source.trim();
 const prefix=/^(?:(?:please|can you|could you)\s+)*(?:type|enter|insert|draft)\s+(?:(?:the|this|a)\s+exact\s+prompt|(?:the|this|a)\s+prompt(?:\s+(?:verbatim|exactly))?)\s*:\s*/iu.exec(command);
 if(!prefix)return;
 const mask=objectiveClauseMask(command);
 if(mask===undefined)return;
 const at=prefix[0].length,close=objectiveQuoteEnds[command[at]];
 if(!close||mask[at]!=='\u0000')return;
 let through=at;
 while(mask[through]==='\u0000')through++;
 if(command[through-1]!==close||!/^\s*(?:(?:[,;]\s*(?:then\s+)?|\s+(?:and\s+then|then|and)\s+)(?:send|submit)\s+(?:it|(?:the|this)\s+prompt))?[.!?]?\s*$/iu.test(command.slice(through)))return;
 const text=command.slice(at+1,through-1);
 if(!text.trim()||text.length>800||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))return;
 return text;
}
