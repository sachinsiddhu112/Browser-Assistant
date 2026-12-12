import {Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpException, Post, Query, Redirect} from '@nestjs/common';
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

const opaque = /^[A-Za-z0-9_-]{43}$/;
const mint = () => randomBytes(32).toString('base64url');
const digest = (value:string) => createHash('sha256').update(value).digest('base64url');
const unauthorized = () => new HttpException('Sign in to use cloud planning.',401);
const unavailable = () => new HttpException('Account service unavailable.',503);

function settings(){
 const {ACCOUNT_PUBLIC_ORIGIN:origin,PLANNER_EXTENSION_ORIGIN:extension,GOOGLE_CLIENT_ID:clientId,
  GOOGLE_CLIENT_SECRET:clientSecret,ACCOUNT_STATE_SECRET:stateSecret}=process.env;
 if(!origin||!/^https:\/\/[a-z0-9.-]+$/i.test(origin)||!extension||!/^chrome-extension:\/\/[a-p]{32}$/.test(extension)||
    !clientId||!clientSecret||!stateSecret||stateSecret.length<32)throw unavailable();
 return {clientId,clientSecret,stateSecret,callback:origin+'/accounts/google/callback',
  extensionCallback:'https://'+extension.slice('chrome-extension://'.length)+'.chromiumapp.org/account'};
}

export function accountsEnabled(){return process.env.PLANNER_ACCOUNT_MODE==='true'}

async function rpc<T>(operation:string,body:object):Promise<T>{
 const {SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:key}=process.env;
 if(!url||!/^https:\/\/[a-z0-9.-]+$/i.test(url)||!key)throw unavailable();
 try{
  const result=await fetch(url+'/rest/v1/rpc/'+operation,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
   headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(result.ok)return await result.json() as T;
 }catch{/* Never expose infrastructure details to the caller. */}
 throw unavailable();
}

function stateMac(data:string,secret:string){
 return createHmac('sha256',secret).update('browser-assistant-state:'+data).digest('base64url');
}
function parseState(state:unknown,secret:string){
 if(typeof state!=='string'||state.length>220)throw unauthorized();
 const [body,signature,extra]=state.split('.');
 if(!body||!signature||extra!==undefined||!opaque.test(signature)||
  !timingSafeEqual(Buffer.from(signature),Buffer.from(stateMac(body,secret))))throw unauthorized();
 const [challenge,nonce,expires]=Buffer.from(body,'base64url').toString().split(':');
 const expiry=Number(expires);
 if(!opaque.test(challenge??'')||!opaque.test(nonce??'')||!Number.isSafeInteger(expiry)||expiry<Date.now())throw unauthorized();
 return {challenge,nonce};
}
const googleVerifier=(nonce:string,secret:string)=>createHmac('sha256',secret).update('browser-assistant-google:'+nonce).digest('base64url');

function sessionHash(header:unknown){
 if(typeof header!=='string'||!header.startsWith('Bearer ')||!opaque.test(header.slice(7)))throw unauthorized();
 return digest(header.slice(7));
}
type Account={account_id:string;remaining:number;resets_at:string};
export async function accountUsage(auth:unknown){
 const account=await rpc<Account|null>('ba_account_usage',{session_key:sessionHash(auth)});
 if(!account)throw unauthorized();
 return account;
}
export async function reserveCloudCall(account:string,key:unknown,payload:unknown,ip:string,task?:unknown){
 if(task!==undefined&&(typeof task!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.test(task)))
  throw new HttpException('Invalid planner task ID.',400);
 if(typeof key!=='string'||!/^[-a-zA-Z0-9_]{16,100}$/.test(key))throw new HttpException('Missing or invalid request ID.',400);
 const budget=Number(process.env.PLANNER_DAILY_CALL_CAP);
 if(!Number.isSafeInteger(budget)||budget<=0)throw unavailable();
 return rpc<{status:'ok'|'daily'|'global'|'task'|'burst'|'duplicate'|'conflict';remaining:number;resets_at:string}>('ba_reserve_cloud_call',{
  account_key:account,request_key:key,
  ...(typeof task==='string'?{task_key:digest(JSON.stringify([task.toLowerCase(),(payload as {goal:string}).goal]))}:{}),request_digest:digest(JSON.stringify(payload)),global_cap:budget,
  network:createHmac('sha256',settings().stateSecret).update('network:'+ip).digest('base64url'),
 });
}

@Controller('accounts')
export class AccountsController{
 @Get('google/start')
 @Header('Cache-Control','no-store')
 @Redirect()
 start(@Query('challenge') challenge:unknown){
  if(!accountsEnabled())throw unavailable();
  if(typeof challenge!=='string'||!opaque.test(challenge))throw unauthorized();
  const config=settings(),nonce=mint();
  const data=Buffer.from([challenge,nonce,Date.now()+600_000].join(':')).toString('base64url');
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.callback,response_type:'code',
   scope:'openid email',state:data+'.'+stateMac(data,config.stateSecret),
   code_challenge:digest(googleVerifier(nonce,config.stateSecret)),code_challenge_method:'S256'}).toString();
  return {url:url.href,statusCode:302};
 }

 @Get('google/callback')
 @Header('Cache-Control','no-store')
 @Header('Referrer-Policy','no-referrer')
 @Redirect()
 async callback(@Query('state') state:unknown,@Query('code') code:unknown){
  if(!accountsEnabled())throw unavailable();
  const config=settings(),verified=parseState(state,config.stateSecret);
  if(typeof code!=='string'||!code||code.length>2048)throw unauthorized();
  let subject:string;
  try{
   const exchange=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,redirect_uri:config.callback,
     grant_type:'authorization_code',code,code_verifier:googleVerifier(verified.nonce,config.stateSecret)})});
   if(!exchange.ok)throw unauthorized();
   const token=await exchange.json() as {access_token?:string};
   if(!token.access_token)throw unauthorized();
   const account=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{Authorization:'Bearer '+token.access_token}});
   if(!account.ok)throw unauthorized();
   const user=await account.json() as {sub?:string;email_verified?:boolean};
   if(typeof user.sub!=='string'||!user.sub||user.sub.length>255||user.email_verified!==true)throw unauthorized();
   subject=createHmac('sha256',config.stateSecret).update('google-account:'+user.sub).digest('base64url');
  }catch{throw unauthorized()}
  const ticket=mint();
  await rpc('ba_create_ticket',{google_subject:subject,ticket_key:digest(ticket),challenge:verified.challenge});
  return {url:config.extensionCallback+'#ticket='+ticket,statusCode:302};
 }

 @Post('exchange')
 @Header('Cache-Control','no-store')
 @HttpCode(200)
 async exchange(@Body() body:unknown){
  if(!accountsEnabled())throw unavailable();
  const data=body as {ticket?:unknown;verifier?:unknown}|null;
  if(typeof data?.ticket!=='string'||typeof data.verifier!=='string'||!opaque.test(data.ticket)||!opaque.test(data.verifier))throw unauthorized();
  const token=mint();
  if(!await rpc<boolean>('ba_exchange_ticket',{ticket_key:digest(data.ticket),challenge:digest(data.verifier),session_key:digest(token)}))throw unauthorized();
  return {token};
 }

 @Get('usage')
 @Header('Cache-Control','no-store')
 async usage(@Headers('authorization') authorization:unknown){
  if(!accountsEnabled())throw unavailable();
  const {remaining,resets_at}=await accountUsage(authorization);
  return {remaining,resetsAt:resets_at};
 }

 @Delete('session')
 @Header('Cache-Control','no-store')
 @HttpCode(204)
 async signOut(@Headers('authorization') authorization:unknown){
  if(!accountsEnabled())throw unavailable();
  await rpc('ba_remove_account_session',{session_key:sessionHash(authorization),delete_account:false});
 }

 @Delete('me')
 @Header('Cache-Control','no-store')
 @HttpCode(204)
 async deleteAccount(@Headers('authorization') authorization:unknown){
  if(!accountsEnabled())throw unavailable();
  await rpc('ba_remove_account_session',{session_key:sessionHash(authorization),delete_account:true});
 }
}
