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
 :host{color-scheme:dark;font:14px system-ui;color:#f1f0ff}
 button{font:inherit;cursor:pointer;color:inherit;background:#252540;border:1px solid #55547b;border-radius:12px;padding:9px 12px}
 button:hover{background:#393961}button:focus-visible{outline:2px solid #c2b6ff;outline-offset:3px}
 [hidden]{display:none!important}
 .dock{position:absolute;right:16px;bottom:16px;display:grid;justify-items:end;gap:8px;pointer-events:none}
 .dock>*{pointer-events:auto}
 .launcher{width:48px;height:48px;border-radius:18px;background:#373075;box-shadow:0 8px 24px #0b09265e;font-weight:700}
 .menu,.companion{background:#19182d;border:1px solid #45446b;box-shadow:0 12px 28px #100b3a69;border-radius:18px;padding:10px}
 .menu{display:grid;gap:6px}.menu button{text-align:left}
 .companion{position:absolute;left:0;top:0;display:grid;gap:8px;justify-items:center;max-width:min(208px,calc(100% - 24px));pointer-events:auto}
 .toolbar{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}.toolbar button{padding:5px 8px}
 .avatar{position:relative;width:90px;height:74px;background:transparent;border:0;touch-action:none}
 .head{position:absolute;display:grid;place-content:center;inset:8px 15px 13px;border-radius:21px;background:#a499ff;color:#201849;font-size:20px}
 .hand{position:absolute;top:40px;width:13px;height:20px;border-radius:10px;background:#d4cbff;transform-origin:50% 85%}
 .left{left:4px;rotate:22deg}.right{right:4px;rotate:-22deg}
 .move .avatar{cursor:move}.status{margin:0;text-align:center;min-height:20px}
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
 const launcher=button('BA',()=>toggleMenu(menu.hidden));launcher.className='launcher';
 launcher.setAttribute('aria-label','Browser Assistant options');
 launcher.setAttribute('aria-controls',menu.id);
 launcher.setAttribute('aria-expanded','false');
 const companion=document.createElement('section');companion.className='companion';companion.hidden=true;
 companion.setAttribute('aria-label','Browser Assistant character');
 const status=document.createElement('p');status.className='status';status.setAttribute('role','status');status.textContent=states.idle;
 const toolbar=document.createElement('div');toolbar.className='toolbar';
 let x=16,y=16,moving=false,origin={x,y};
 let drag:{id:number;dx:number;dy:number}|undefined;
 let removed=false;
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
 const open=button('Open side panel',openPanel);
 const hide=button('Hide',()=>{
  finishMove(false);companion.hidden=true;launcher.focus();void send('hide').catch(()=>{});
 });
 toolbar.append(move,hide,open);
 companion.append(avatar,status,toolbar);
 function show(left?:number,top?:number){
  companion.hidden=false;
  position(left??innerWidth-companion.offsetWidth-16,top??innerHeight-companion.offsetHeight-80);
 }
 const showCharacter=button('Show character',()=>{
  if(companion.hidden)show();
  toggleMenu(false);avatar.focus();void send('show',{x,y}).catch(()=>{});
 });
 menu.append(showCharacter,button('Open side panel',()=>{toggleMenu(false);launcher.focus();openPanel()}));
 dock.append(notice,menu,launcher);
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
  if(msg.type==='PAGE_COMPANION_REMOVE'){
   removed=true;
   browser.runtime.onMessage.removeListener(listener);window.removeEventListener('resize',resize);host.remove();
  }
  if(msg.type!=='STATE'||!msg.phase||!Object.hasOwn(states,msg.phase))return;
  companion.dataset.phase=msg.phase;status.textContent=states[msg.phase as keyof typeof states];
 };
 browser.runtime.onMessage.addListener(listener);
 void send('get').then((value:unknown)=>{
  if(removed||!value||typeof value!=='object')return;
  const prefs=value as {visible?:boolean;x?:number;y?:number};
  if(prefs.visible&&companion.hidden)show(prefs.x,prefs.y);
 }).catch(()=>{});
});
