import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {parseDynamicAgentDecision,plannerErrorCodes,type AgentTaskState} from '../packages/shared/src/agent.ts';
import {parseObjectivePlanInput,parseObjectivePlanReply} from '../packages/shared/src/objective-plan.ts';

const shaPattern=/^[0-9a-f]{40}$/;
const correlationPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);

type SmokeConfig={baseUrl:string;revision:string;approved:boolean;token?:string};
type SmokeCase='health'|'objectives_v1'|'next_action_v1';
type Result={probe:SmokeCase;ok:boolean;code:string;httpStatus?:number;correlationId?:string;durationMs:number};
function configuration(config:SmokeConfig){
 if(!config.approved||!shaPattern.test(config.revision))throw new Error('SMOKE_CONFIGURATION_REQUIRED');
 let parsed:URL;
 try{parsed=new URL(config.baseUrl)}catch{throw new Error('SMOKE_INVALID_ORIGIN')}
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash||parsed.pathname!=='/'||
    parsed.port||!/(?:^|[.-])(?:staging|preview)(?:[.-]|$)/i.test(parsed.hostname)||
    /(?:^|[.-])(?:prod|production)(?:[.-]|$)/i.test(parsed.hostname)||
    !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(parsed.hostname)||
    /\.(?:local|internal|localhost|test|invalid)$/i.test(parsed.hostname))
  throw new Error('SMOKE_INVALID_ORIGIN');
 if(config.token!==undefined&&!/^[-_A-Za-z0-9]{32,128}$/.test(config.token))throw new Error('SMOKE_INVALID_TOKEN');
 return parsed.origin;
}

async function limitedJson(response:Response):Promise<unknown>{
 if(!response.body)return null;
 const reader=response.body.getReader();let total=0,output='';
 const decoder=new TextDecoder();
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   total+=value.byteLength;
   if(total>32768)throw new Error('SMOKE_INVALID_RESPONSE');
   output+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(output+decoder.decode()) as unknown;
 }finally{await reader.cancel().catch(()=>undefined)}
}
function requestOptions(method:string,token?:string,body?:unknown):RequestInit{
 return {method,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
  signal:AbortSignal.timeout(18_000),headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),
   ...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})};
}

export async function runProviderSmoke(config:SmokeConfig,send:typeof fetch=fetch):Promise<Result[]>{
 const origin=configuration(config);
 const results:Result[]=[];
 const probe=async(name:SmokeCase,path:string,method:string,validate:(body:unknown,response:Response)=>boolean,body?:unknown)=>{
  const began=performance.now();
  let response:Response|undefined;
  let data:unknown;
  let code='SMOKE_TRANSPORT_FAILURE',ok=false;
  try{
   response=await send(origin+path,requestOptions(method,name==='health'?undefined:config.token,body));
   code='SMOKE_INVALID_RESPONSE';
   data=await limitedJson(response);
   if(!response.ok)code=record(data)&&typeof data.code==='string'&&plannerErrorCodes.some(v=>v===data.code)?data.code:'SMOKE_HTTP_FAILURE';
   else{
    code=name==='health'?'SMOKE_REVISION_MISMATCH':'SMOKE_INVALID_DECISION';
    if(validate(data,response)){ok=true;code='OK'}
   }
  }catch{}
  const raw=record(data)?data.correlationId:null;
  const header=response?.headers.get('x-planner-correlation-id');
  const correlationId=typeof raw==='string'&&correlationPattern.test(raw)?raw:header&&correlationPattern.test(header)?header:undefined;
  results.push({probe:name,ok,code,durationMs:Math.round(performance.now()-began),
   ...(response?{httpStatus:response.status}:{}),...(correlationId?{correlationId}:{})});
  return ok;
 };
 // No model request unless the approved staging build is positively matched.
 if(!await probe('health','/health','GET',(body,response)=>{
  if(!record(body)||body.status!=='ok'||body.service!=='browser-assistant')return false;
  const header=response.headers.get('x-browser-assistant-revision');
  return (body.revision!==undefined||header!==null)&&
   (body.revision===undefined||body.revision===config.revision)&&(header===null||header===config.revision);
 }))return results;
 const objective= parseObjectivePlanInput({mode:'objectives',version:1,goal:'List the first three visible results.',
  snapshot:{surface:'public',capabilities:['list_items'],selectors:[]}});
 const validEnvelope=(body:unknown):body is {decision:unknown;correlationId:string}=>record(body)&&
  Object.keys(body).length===2&&Object.hasOwn(body,'decision')&&typeof body.correlationId==='string'&&correlationPattern.test(body.correlationId);
 if(!await probe('objectives_v1','/planner/next','POST',body=>{
  if(!validEnvelope(body))return false;
  const graph=parseObjectivePlanReply({decision:body.decision},objective);
  const step=graph.objectives[0];
  return graph.objectives.length===1&&step.capability==='list_items'&&step.args.count===3;
 },objective))return results;
 const taskState:AgentTaskState={objective:'draft',phase:'navigated',readiness:'ready',availableActions:['draft','ask','finish']};
 const snapshot={observation:{id:randomUUID(),canSend:false,elements:[{id:'e1',kind:'editable',purpose:'composer'}]},
  candidates:[],draftPending:false};
 await probe('next_action_v1','/planner/next','POST',body=>{
  if(!validEnvelope(body))return false;
  const decision=parseDynamicAgentDecision({decision:body.decision},taskState,{cloud:true,siteResolution:true,snapshot});
  return decision.kind==='draft'&&decision.element==='e1'&&decision.text==='Smoke test draft.';
 },{mode:'agent',siteResolution:1,diagnostics:1,goal:'Draft exactly this text: Smoke test draft.',taskState,...snapshot,history:[]});
 return results;
}

function cliConfig(argv:string[]):SmokeConfig{
 if(argv.length!==5||argv[0]!=='--staging-url'||argv[2]!=='--revision'||argv[4]!=='--approved-staging')
  throw new Error('SMOKE_CONFIGURATION_REQUIRED');
 return {baseUrl:argv[1],revision:argv[3],approved:true,token:process.env.BROWSER_ASSISTANT_SMOKE_TOKEN};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 void (async()=>{
  try{
   const results=await runProviderSmoke(cliConfig(process.argv.slice(2)));
   for(const result of results)console.log(JSON.stringify(result));
   if(results.length!==3||results.some(result=>!result.ok))process.exitCode=1;
  }catch(error){
   const known=['SMOKE_CONFIGURATION_REQUIRED','SMOKE_INVALID_ORIGIN','SMOKE_INVALID_TOKEN'];
   const code=error instanceof Error&&known.includes(error.message)?error.message:'SMOKE_FAILED';
   console.log(JSON.stringify({ok:false,code}));
   process.exitCode=1;
  }
 })();
}
