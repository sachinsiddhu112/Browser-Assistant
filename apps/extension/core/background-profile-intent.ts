import {applicationIntent} from './application-intent';
import {publicResearchUrl} from './research';

export function parseBackgroundProfileIntent(goal:string){
 const placement=/\bin (?:the )?background\b/i;
 if(!placement.test(goal))return;
 const cleaned=goal.replace(placement,'').replace(/\s+,/g,',').trim().replace(/^,\s*/,'').replace(/\s{2,}/g,' ');
 const application=applicationIntent(cleaned);
 if(application)return {kind:'application' as const,application};
 const match=/^(?:please\s+)?open\s+(https:\/\/[^\s,]+)\s*,?\s+and\s+fill\s+(?:(?:the|this)\s+)?(?:application|form)\s+(?:with|using)\s+my\s+(?:saved\s+)?(?:contact\s+)?(?:details|profile)[.!?]?$/i.exec(cleaned);
 if(!match)return;
 const url=publicResearchUrl(match[1]);
 if(url)return {kind:'page' as const,url};
}
