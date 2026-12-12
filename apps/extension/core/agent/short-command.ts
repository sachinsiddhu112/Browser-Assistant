import {hasNativeSearchScope} from './native-search';
import {pageDiscoveryAuthority} from './page-discovery';
import {summaryAuthority} from './objective-authority';
import {z} from 'zod';
import {plannerHeaders} from '../cloud-account';
import {maskCloudText} from '../cloud-client';
import {PLANNER_ORIGIN} from '../cloud-config';
import {assertOriginAllowed} from '../blocked-origins';
import {paymentUrl} from '../page-access';
import {privateInferenceIntent,privateInferenceSurface} from './data-policy';

const message=z.string().trim().min(1).max(300);
const decision=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('answer'),text:message}).strict(),
 z.object({kind:z.literal('clarify'),text:message}).strict(),
 z.object({kind:z.literal('search'),query:message.max(200),site:z.enum(['google','youtube']),placement:z.enum(['current','new','background'])}).strict(),
 z.object({kind:z.literal('delegate'),prompt:message.max(260)}).strict(),
 z.object({kind:z.literal('continue')}).strict(),
]);
export async function interpretShortCommand(goal:string,url:string|undefined,signal:AbortSignal){
 if(hasNativeSearchScope(goal)||pageDiscoveryAuthority(goal)||summaryAuthority(goal))return;
 if(goal.length>300||privateInferenceIntent(goal)||privateInferenceSurface(url)||(url?.startsWith('https:')&&paymentUrl(url))||maskCloudText(goal)!==goal)return;
 // Eligibility only. The model decides whether the command is a question,
 // public search, delegation, or a task for the existing browser runner.
 if(!/^(?:(?:please|can (?:you|u)|could you|would you)\s+)*(?:what|who|where|when|why|how|is|are|search|ask)\b/i.test(goal))return;
 // Keep explicit provider searches on the existing executor, which owns
 // ordered search follow-ups and their verified result lists.
 if(/^search\s+(?:google|youtube|you tube)\s+for\s+/i.test(goal)&&
    !/\b(?:background|without switching)\b/i.test(goal))return;
 const host=url?new URL(url).hostname:'';
 const site=/^(?:www\.)?youtube\.com$/.test(host)?'youtube':host==='chatgpt.com'?'chatgpt':host==='www.google.com'?'google':'other';
 await assertOriginAllowed(PLANNER_ORIGIN);
 const response=await fetch(PLANNER_ORIGIN+'/planner/next',{
  method:'POST',headers:await plannerHeaders(),redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
  signal:AbortSignal.any([signal,AbortSignal.timeout(14_000)]),body:JSON.stringify({mode:'short_command',goal,site}),
 });
 if(!response.ok)return;
 const parsed=decision.safeParse((await response.json())?.decision);
 return parsed.success?parsed.data:undefined;
}
