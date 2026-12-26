import {resolve} from 'node:path';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash,createPublicKey} from 'node:crypto';
import {createServer} from 'node:https';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {TEST_VIDEO} from './benchmark-video';
const hosts=['example.com','example.org','www.google.com','www.youtube.com','github.com','mail.google.com','chatgpt.com','react.dev','x.com'];
export const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const mailRow=(id:string,subject:string,date:string)=>'<tr class="zA" data-thread-id="'+id+'"><td><span class="bog">'+subject+'</span><span class="xW"><time datetime="'+date+'">Date</time></span></td></tr>';
const repoCard=(name:string,stars:number,description:string)=>'<div class="Result__fixture"><div><div><h3><a href="/'+name+'">'+name+'</a></h3><div class="Content__fixture"><span class="search-match">'+description+'</span></div><ul><li><a href="/'+name+'/stargazers" aria-label="'+stars+' stars">'+(stars>1000?(stars/1000).toFixed(1)+'k':stars)+'</a></li></ul></div></div></div>';
export const reactPoints=['Synchronize with external systems.','Declare dependencies.','Return optional cleanup.','Effects run after commit.','Avoid unnecessary effects.'];
export const prompt='Write a morning post for X under 280 characters';
export const mediaId='abcdefghijk';
export async function startBenchmarkSites(){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ba-tls-'));
 const key=resolve(dir,'key.pem'),cert=resolve(dir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=example.com','-addext','subjectAltName='+hosts.map(h=>'DNS:'+h).join(','),'-days','1','-keyout',key,'-out',cert],{stdio:'ignore'});
 const certificate=await readFile(cert),pin=createHash('sha256').update(createPublicKey(certificate).export({type:'spki',format:'der'})).digest('base64');
 const server=createServer({key:await readFile(key),cert:certificate},(req,res)=>{
  const host=(req.headers.host??'').split(':')[0],u=new URL(req.url??'/','https://'+host);
  const page=(body:string)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end('<!doctype html><title>BA fixture</title>'+body)};
  if(host==='www.youtube.com'&&u.pathname==='/fixture.webm'){const bytes=Buffer.from(TEST_VIDEO,'base64');res.writeHead(200,{'Content-Type':'video/webm','Content-Length':bytes.length});res.end(bytes);return}
  if(host==='x.com'){
   if(u.pathname==='/'){res.writeHead(302,{Location:'/home'});res.end();return}
   return page('<nav><a href="/home">Home</a> <a href="/notifications">Notifications</a> <a href="/messages">Chat</a></nav><main style="min-height:300px"><h1>'+u.pathname+'</h1><p>PRIVATE FIXTURE BODY</p>'+(u.pathname==='/messages'?'<a href="/messages/boardy">Boardy</a>':u.pathname==='/messages/boardy'?'<article>Fixture Boardy message</article>':u.pathname==='/notifications'?'<article data-testid="notification" data-unread="true">Fixture Alex liked your post</article><article data-testid="notification" data-unread="false">Fixture Rahul followed you</article><article data-testid="notification">Fixture Sam mentioned you</article>':'')+'</main>');
  }
  if(host==='www.youtube.com'&&u.pathname==='/@upgrad/videos')return page('<main><h1>upGrad</h1><button aria-pressed="true">Latest</button><ytd-rich-grid-renderer><ytd-rich-item-renderer><a id="video-title-link" href="/watch?v='+mediaId+'">Latest upGrad upload</a></ytd-rich-item-renderer><ytd-rich-item-renderer><a id="video-title-link" href="/watch?v=lmnopqrstuv">Older upload</a></ytd-rich-item-renderer></ytd-rich-grid-renderer></main>');
  if(host==='www.youtube.com'&&u.pathname==='/results')return page('<main><ytd-video-renderer><a id="video-title" href="/watch?v='+mediaId+'">Event loop video</a></ytd-video-renderer><ytd-video-renderer><a id="video-title" href="/watch?v=lmnopqrstuv">Other video</a></ytd-video-renderer></main>');
  if(host==='www.youtube.com'&&u.pathname==='/watch')return page('<main><div id="movie_player"><video autoplay muted loop playsinline src="/fixture.webm"></video></div><ytd-video-owner-renderer><div id="channel-name"><a href="/@upgrad">upGrad</a></div></ytd-video-owner-renderer></main>');
  if(host==='example.org'&&u.pathname==='/catalog')return page('<main><h1>Catalog</h1>'+Array.from({length:6},(_,i)=>'<a href="/catalog/item-'+(i+1)+'">Agent '+(i+1)+'</a>').join(' ')+'</main>');
  if(host==='example.org'&&/^\/catalog\/item-[1-6]$/.test(u.pathname)){const n=Number(u.pathname.at(-1));return page('<main><h1>Agent '+n+'</h1><h2>Plans</h2><p>Monthly price: $'+(n*10)+'</p><h2>Features</h2><p>Feature '+n+'</p><h2>Add-ons</h2><p>Extra '+n+'</p></main>')}
  if(host==='example.org'&&u.pathname==='/visual')return page('<main><h1>Visual control fixture</h1><button aria-label="Open details" onclick="document.querySelector(&quot;h1&quot;).textContent=&quot;Details opened&quot;;window.trusted=event.isTrusted">Open details</button></main>');
  if(host==='example.org'&&u.pathname==='/slow-navigation'){setTimeout(()=>page('<main><h1>Slow verified destination</h1></main>'),5250);return}
  if(host==='www.google.com'&&u.pathname==='/search'){
   const query=u.searchParams.get('q');
   if(query==='React official documentation')return page('<main><a href="https://example.org/react-lookalike"><h3>Unofficial React documentation</h3></a><a href="https://react.dev/reference/react/useEffect"><h3>React official documentation</h3></a></main>');
   return page('<main><a href="https://example.org/first"><h3>First result</h3></a><a href="https://example.org/second"><h3>Second result</h3></a><a href="https://example.org/third"><h3>Third result</h3></a></main>');
  }
  if(host==='react.dev')return page('<main><h1>React documentation</h1><h2>useEffect</h2>'+reactPoints.map(x=>'<p>'+x+'</p>').join('')+'<h2>Other Hook</h2><p>Irrelevant paragraph.</p></main>');
  if(host==='github.com'&&u.pathname==='/search')return page('<main><div data-testid="results-list">'+repoCard('other/third',2300,'Alternative framework.')+repoCard('nestjs/nest',12345,'Server-side framework.')+repoCard('example/router',9600,'Route integration library.')+repoCard('tests/fourth',100,'Fourth item.')+'</div></main>');
  if(host==='chatgpt.com')return page('<main><div id="turns"></div><form onsubmit="event.preventDefault();const e=document.querySelector(\'#prompt-textarea\');const v=e.innerText;window.sends=(window.sends||0)+1;const u=document.createElement(\'div\');u.dataset.messageAuthorRole=\'user\';u.textContent=v;document.querySelector(\'#turns\').append(u);e.innerText=\'\';const a=document.createElement(\'div\');a.dataset.messageAuthorRole=\'assistant\';a.dataset.messageStatus=\'complete\';a.textContent=\'Good morning, X! Have a wonderful day!\';document.querySelector(\'#turns\').append(a)"><div id="prompt-textarea" contenteditable="true" role="textbox" aria-label="Message prompt" style="min-height:36px;border:1px solid black"></div><button type="submit" aria-label="Send">Send</button></form></main>');
  if(host==='mail.google.com')return page('<main><div class="Dj" id="range">1–3 of 5</div><table id="rows">'+mailRow('a001','Application received: Alpha Labs',today())+mailRow('a002','Application received: Alpha Labs',today())+mailRow('a003','Application received: Old Company','2020-01-01')+'</table><button id="older" title="Older" onclick="document.querySelector(\'#range\').textContent=\'4–5 of 5\';document.querySelector(\'#rows\').innerHTML='+JSON.stringify(mailRow('a004','Application received: Beta Corp',today())+mailRow('a005','Interview invitation','2020-01-01')).replace(/"/g,'&quot;')+';this.remove();location.hash=\'inbox/p2\'">Older</button></main>');
  return page('<main><h1>'+host+u.pathname+'</h1><p>Fixture public content.</p></main>');
 });
 await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',()=>ok())});
 const port=(server.address() as AddressInfo).port;
 return {args:['--host-resolver-rules='+hosts.map(h=>'MAP '+h+' 127.0.0.1:'+port).join(', ')+', MAP * ~NOTFOUND','--no-proxy-server','--ignore-certificate-errors-spki-list='+pin],close:async()=>{server.closeAllConnections();await new Promise<void>(ok=>server.close(()=>ok()));await rm(dir,{recursive:true,force:true})}};
}
