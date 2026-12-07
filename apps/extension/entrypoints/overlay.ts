import {MAX_DICTATION_CHARS,startLocalDictation,type DictationControls} from '../core/on-device';

const iconPaths={
 robot:'M12 3v3m-1-3h2M6 8h12a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3Zm2 5h.01M16 13h.01m-6 3c1 1 3 1 4 0',
 mic:'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V4ZM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6',
 chat:'M5 5h14a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9l-5 3v-3a3 3 0 0 1-2-3V8a3 3 0 0 1 3-3Zm2 7h.01m5 0h.01m5 0h.01',
};
function icon(name:keyof typeof iconPaths){
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','22');svg.setAttribute('height','22');svg.setAttribute('aria-hidden','true');
 const path=document.createElementNS(ns,'path');
 path.setAttribute('d',iconPaths[name]);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
 path.setAttribute('stroke-width','1.8');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
 svg.append(path);
 return svg;
}

const states={
 idle:'Ready',thinking:'Thinking',acting:'Working','waiting-confirmation':'Waiting for approval',
 success:'Done',answered:'Done','needs-input':'Waiting for your reply',error:'Something went wrong',cancelled:'Stopped',
};

export default defineUnlistedScript(()=>{
 if(window!==window.top||document.getElementById('browser-assistant-overlay'))return;
 const host=document.createElement('div');
 host.id='browser-assistant-overlay';
 host.style.cssText='all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
 const root=host.attachShadow({mode:'closed'});
 const style=document.createElement('style');
 style.textContent=`
 :host{color-scheme:light;font:14px system-ui;color:#17243a}
 button{font:inherit;cursor:pointer;color:#2d43ac;background:#f5f7fc;border:1px solid #d9e0ec;border-radius:12px;padding:9px 12px}
 button:hover:enabled{background:#e9edfb}button:disabled{opacity:.55;cursor:not-allowed}button:focus-visible{outline:2px solid #6276df;outline-offset:3px}
 [hidden]{display:none!important}
 .dock{position:absolute;right:16px;bottom:16px;display:grid;justify-items:end;gap:8px;pointer-events:none}
 .dock>*{pointer-events:auto}
 .launcher{display:grid;place-items:center;width:48px;height:48px;border-radius:16px;background:#2d43ac;color:white;box-shadow:0 8px 24px #17243a38}.launcher:hover:enabled,.primary:hover:enabled{background:#243686}
 .menu,.companion{background:#fff;border:1px solid #d9e0ec;box-shadow:0 12px 28px #17243a36;border-radius:18px;padding:10px}
 .menu{display:grid;gap:6px}.menu button{text-align:left}
 .companion{position:absolute;left:0;top:0;display:grid;gap:8px;justify-items:center;width:min(280px,calc(100% - 24px));max-height:calc(100% - 12px);overflow:auto;box-sizing:border-box;pointer-events:auto}
 .toolbar{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}.toolbar button{padding:5px 8px}
 .compose{width:100%;display:grid;gap:6px}.compose textarea{width:100%;box-sizing:border-box;border:1px solid #d9e0ec;border-radius:10px;padding:8px;color:#17243a;background:#fff;font:inherit;resize:vertical;min-height:58px;max-height:140px}.primary{background:#2d43ac;color:#fff;justify-self:end}.toolbar .icon-button{display:grid;place-items:center;width:40px;height:36px}.status{color:#4d5d74}
 .avatar{position:relative;width:90px;height:74px;background:transparent;border:0;touch-action:none}
 .head{position:absolute;display:grid;place-content:center;inset:8px 15px 13px;border-radius:21px;background:#20255e;color:#f2f0ff;border:6px solid #c7bdff;box-shadow:0 3px 0 #a499ff;font-size:20px}
 .hand{position:absolute;top:40px;width:13px;height:20px;border-radius:10px;background:#d4cbff;transform-origin:50% 85%}
 .left{left:4px;rotate:22deg}.right{right:4px;rotate:-22deg}
 .move .avatar{cursor:move}.status{margin:0;text-align:center;min-height:20px}
 .launcher-controls{position:relative}
 .close-control{display:grid;place-items:center;width:28px;height:28px;padding:0;border-radius:50%;font-size:19px;line-height:1}
 .launcher-close{position:absolute;top:-9px;right:-9px;background:#fff}
 .companion-close{position:absolute;top:8px;right:8px;z-index:1}
 @media(prefers-reduced-motion:no-preference){
  .companion[data-phase="thinking"] .right,.companion[data-phase="acting"] .right{animation:gesture .7s ease-in-out 2 alternate}
  .companion[data-phase="success"] .left,.companion[data-phase="answered"] .left{animation:gesture .45s ease-in-out 2 alternate}
 }
 @keyframes gesture{to{transform:rotate(-42deg) translateY(-5px)}}
 `;
 const button=(label:string,action:()=>void)=>{
  const node=document.createElement('button');node.type='button';node.textContent=label;
  node.addEventListener('click',event=>{if(event.isTrusted)action()});return node;
 };
 const dock=document.createElement('div');dock.className='dock';
 const menu=document.createElement('div');menu.className='menu';menu.hidden=true;menu.id='assistant-launcher-options';
 const launcher=button('',()=>toggleMenu(menu.hidden));launcher.className='launcher';launcher.append(icon('robot'));
 launcher.setAttribute('aria-label','Browser Assistant options');
 launcher.setAttribute('aria-controls',menu.id);
 launcher.setAttribute('aria-expanded','false');
 const companion=document.createElement('section');companion.className='companion';companion.hidden=true;
 companion.setAttribute('aria-label','Browser Assistant character');
 const status=document.createElement('p');status.className='status';status.setAttribute('role','status');status.textContent=states.idle;
 const toolbar=document.createElement('div');toolbar.className='toolbar';
 const composer=document.createElement('form');composer.className='compose';composer.hidden=true;
 const input=document.createElement('textarea');input.id='companion-command';input.maxLength=MAX_DICTATION_CHARS;
 input.setAttribute('aria-label','Command');input.placeholder='Type a command';
 const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.textContent='Send';
 submit.disabled=true;submit.title='Send draft to the side panel';
 let speech:DictationControls|undefined,speechAbort:AbortController|undefined,sending=false;

 let x=16,y=16,moving=false,origin={x,y};
 let drag:{id:number;dx:number;dy:number}|undefined;
 let removed=false,launcherChanged=false;
 const notice=document.createElement('p');notice.className='menu status';notice.hidden=true;notice.setAttribute('role','status');
 const send=(action:string,extra:object={})=>browser.runtime.sendMessage({type:'PAGE_COMPANION',action,...extra});
 const openPanel=()=>{
  notice.hidden=true;
  void send('open').then((reply:{opened?:boolean}|undefined)=>{if(!reply?.opened)throw Error()})
   .catch(()=>{notice.textContent='Open the side panel from the toolbar.';notice.hidden=false});
 };
 function toggleMenu(show:boolean){
  menu.hidden=!show;launcher.setAttribute('aria-expanded',String(show));
  if(show)showCharacter.focus();
 }
 function position(left:number,top:number){
  const clamp=(value:number,max:number)=>Math.max(0,Math.min(Math.max(0,max),value));
  x=clamp(left,innerWidth-companion.offsetWidth);
  y=clamp(top,innerHeight-companion.offsetHeight);
  companion.style.transform='translate('+x+'px,'+y+'px)';
 }
 function moveMode(on:boolean){
  if(on)origin={x,y};
  moving=on;companion.classList.toggle('move',on);move.setAttribute('aria-pressed',String(on));
  status.textContent=on?'Drag or use arrow keys. Enter to save.':states.idle;
 }
 function finishMove(save:boolean){
  if(!moving)return;
  if(!save)position(origin.x,origin.y);
  moveMode(false);
  if(save)void send('position',{x,y}).catch(()=>{});
 }
 const avatar=button('',()=>{});avatar.className='avatar';
 avatar.setAttribute('aria-label','Assistant character. Double-click to move.');
 const head=document.createElement('span');head.className='head';head.textContent='• •';
 const left=document.createElement('span');left.className='hand left';
 const right=document.createElement('span');right.className='hand right';
 avatar.append(left,head,right);
 avatar.addEventListener('dblclick',event=>{if(event.isTrusted&&!moving)moveMode(true)});
 avatar.addEventListener('pointerdown',event=>{
  if(!event.isTrusted||!moving||event.button!==0)return;
  drag={id:event.pointerId,dx:event.clientX-x,dy:event.clientY-y};
  avatar.setPointerCapture(event.pointerId);
 });
 avatar.addEventListener('pointermove',event=>{if(event.isTrusted&&drag?.id===event.pointerId)position(event.clientX-drag.dx,event.clientY-drag.dy)});
 avatar.addEventListener('pointerup',event=>{if(drag?.id===event.pointerId){drag=undefined;finishMove(true)}});
 avatar.addEventListener('pointercancel',()=>{drag=undefined;finishMove(false)});
 const move=button('Move',()=>{if(moving)finishMove(true);else{moveMode(true);avatar.focus()}});
 move.setAttribute('aria-pressed','false');
 function openComposer(){
  composer.hidden=false;chat.setAttribute('aria-expanded','true');position(x,y);input.focus();
 }
 function syncComposer(){
  submit.disabled=sending||!!speechAbort||!input.value.trim();
  mic.setAttribute('aria-pressed',String(!!speechAbort));
  mic.setAttribute('aria-label',speechAbort?'Stop dictation':'Dictate');
  input.readOnly=!!speechAbort||sending;
 }
 async function dictate(){
  openComposer();
  if(speechAbort){if(speech)speech.stop();else speechAbort.abort();return}
  const controller=new AbortController();
  speechAbort=controller;syncComposer();status.textContent='Starting the microphone…';
  const finish=(reason?:string)=>{
   if(speechAbort!==controller)return;
   speechAbort=undefined;speech=undefined;syncComposer();status.textContent=reason??states.idle;
  };
  try{
   const controls=await startLocalDictation(text=>{input.value=text},finish,{
    signal:controller.signal,onAudioStart:()=>{status.textContent='Listening…'},
   });
   if(speechAbort===controller)speech=controls;
  }catch(error){
   finish(controller.signal.aborted?undefined:
    (error instanceof Error?error.message+' Open the side panel for microphone setup.':'Could not start dictation.'));
  }
 }
 const mic=button('',()=>void dictate());mic.className='icon-button';mic.append(icon('mic'));
 mic.setAttribute('aria-label','Dictate');mic.setAttribute('aria-pressed','false');mic.title='Dictate';
 const chat=button('',openComposer);chat.className='icon-button';chat.append(icon('chat'));
 chat.setAttribute('aria-label','Open command input');chat.setAttribute('aria-expanded','false');chat.title='Type a command';
 composer.append(input,submit);
 input.addEventListener('input',syncComposer);
 composer.addEventListener('submit',event=>{
  event.preventDefault();
  if(!event.isTrusted||submit.disabled)return;
  const draft=input.value.trim();
  sending=true;syncComposer();
  void send('draft',{draft}).then((result:{accepted?:boolean}|undefined)=>{
   if(!result?.accepted)throw Error();
   input.value='';status.textContent='Draft is ready in the side panel.';
  }).catch(()=>{status.textContent='Could not send the draft. Open the side panel and try again.'})
   .finally(()=>{sending=false;syncComposer()});
 });
 const open=button('Open side panel',openPanel);
 const hide=button('×',()=>{
  speechAbort?.abort();finishMove(false);companion.hidden=true;if(!launcherControls.hidden)launcher.focus();void send('hide').catch(()=>{});
 });
 hide.className='close-control companion-close';
 hide.setAttribute('aria-label','Close character');hide.title='Close character';
 const launcherControls=document.createElement('div');launcherControls.className='launcher-controls';
 const dismissLauncher=button('×',()=>{
  launcherChanged=true;
  toggleMenu(false);notice.hidden=true;launcherControls.hidden=true;
  if(!companion.hidden)avatar.focus();
  void send('dismiss-launcher').catch(()=>{});
 });
 dismissLauncher.className='close-control launcher-close';
 dismissLauncher.setAttribute('aria-label','Close floating launcher');dismissLauncher.title='Close floating launcher';
 launcherControls.append(launcher,dismissLauncher);
 toolbar.append(mic,chat,move,open);
 companion.append(hide,avatar,status,toolbar,composer);
 function show(left?:number,top?:number){
  companion.hidden=false;
  position(left??innerWidth-companion.offsetWidth-16,top??innerHeight-companion.offsetHeight-80);
 }
 const showCharacter=button('Show character',()=>{
  if(companion.hidden)show();
  toggleMenu(false);avatar.focus();void send('show',{x,y}).catch(()=>{});
 });
 menu.append(showCharacter,button('Open side panel',()=>{toggleMenu(false);launcher.focus();openPanel()}));
 dock.append(notice,menu,launcherControls);
 root.append(style,companion,dock);document.documentElement.append(host);
 const resize=()=>{if(!companion.hidden)position(x,y)};
 window.addEventListener('resize',resize);
 root.addEventListener('keydown',event=>{
  if(!(event instanceof KeyboardEvent)||!event.isTrusted)return;
  if(event.key==='Escape'){if(moving)finishMove(false);else if(!menu.hidden){toggleMenu(false);launcher.focus()}return}
  if(!moving)return;
  const delta={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[event.key];
  if(delta){event.preventDefault();position(x+delta[0],y+delta[1])}
  if(event.key==='Enter'&&event.target===avatar){event.preventDefault();finishMove(true)}
 });
 const listener=(raw:unknown,sender:{id?:string;tab?:unknown})=>{
  if(sender.id!==browser.runtime.id||sender.tab||!raw||typeof raw!=='object')return;
  const msg=raw as {type?:string;phase?:string};
  if(msg.type==='PAGE_COMPANION_SHOW_LAUNCHER'){launcherChanged=true;launcherControls.hidden=false;return}
  if(msg.type==='PAGE_COMPANION_REMOVE'){
   removed=true;speechAbort?.abort();
   browser.runtime.onMessage.removeListener(listener);window.removeEventListener('resize',resize);host.remove();
  }
  if(msg.type!=='STATE'||!msg.phase||!Object.hasOwn(states,msg.phase))return;
  companion.dataset.phase=msg.phase;status.textContent=states[msg.phase as keyof typeof states];
 };
 browser.runtime.onMessage.addListener(listener);
 void send('get').then((value:unknown)=>{
  if(removed||!value||typeof value!=='object')return;
  const prefs=value as {visible?:boolean;launcherHidden?:boolean;x?:number;y?:number};
  if(!launcherChanged)launcherControls.hidden=prefs.launcherHidden===true;
  if(prefs.visible&&companion.hidden)show(prefs.x,prefs.y);
 }).catch(()=>{});
});
