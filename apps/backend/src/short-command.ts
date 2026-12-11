import {HttpException} from '@nestjs/common';

export type ShortCommandInput={mode:'short_command';goal:string;site:'youtube'|'google'|'chatgpt'|'other'};
export function parseShortCommandInput(value:unknown):ShortCommandInput{
 const body=value as Partial<ShortCommandInput>|null;
 if(!body||Object.keys(body).length!==3||body.mode!=='short_command'||typeof body.goal!=='string'||
    !body.goal.trim()||body.goal.length>300||!['youtube','google','chatgpt','other'].includes(body.site??''))
  throw new HttpException('Invalid short command',400);
 return {mode:body.mode,goal:body.goal,site:body.site!};
}
const object=(properties:Record<string,unknown>)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const kind=(value:string)=>({type:'string',enum:[value]});
const text={type:'string',minLength:1,maxLength:300};
export const shortCommandFormat={type:'json_schema',name:'short_browser_command',strict:true,schema:object({
 decision:{anyOf:[
  object({kind:kind('answer'),text}),
  object({kind:kind('clarify'),text}),
  object({kind:kind('search'),query:text,site:{type:'string',enum:['google','youtube']},placement:{type:'string',enum:['current','new','background']}}),
  object({kind:kind('delegate'),prompt:text}),
  object({kind:kind('get_current_tab_details')}),
  object({kind:kind('background_research'),query:text}),
  object({kind:kind('continue')}),
 ]},
})};
export const shortCommandPrompt=[
 'Interpret one short user request. The site field describes the active website and is context only.',
 'Use get_current_tab_details when the user asks which page, site or tab is currently open. The extension will read Chrome metadata locally.',
 'Use background_research only for an explicit request to search public sources and read or summarize results in the background. Copy the exact search query substring; the extension presents verified sources for approval. A search with no follow-up uses search.',
 'Use answer for a short stable factual question. Give a concise answer for display in the panel. For live or uncertain facts, use clarify and ask if the user wants a web search. Do not claim to have searched.',
 'Use search only for an explicitly requested Google or YouTube search with no follow-up action. Copy the exact query substring from the goal. Explicit destination wins. Default to YouTube on YouTube and Google elsewhere. Use background only when requested, new for an explicit new tab, otherwise current.',
 'Use delegate for an explicit request to ask ChatGPT. Copy the exact prompt substring. If the writing request lacks a topic, ask for it using clarify.',
 'Use clarify when a destination, operation or required argument is ambiguous. Ask one specific short question. Use continue for other browser actions or multi-step commands. Do not grant permission or claim execution.',
].join(' ');
