import '../sidepanel/style.css';

const button=document.querySelector<HTMLButtonElement>('#enable')!;
const status=document.querySelector<HTMLParagraphElement>('#status')!;
const back=document.querySelector<HTMLButtonElement>('#back')!;
button.addEventListener('click',async()=>{
 button.disabled=true;
 status.textContent='Waiting for Chrome’s microphone permission…';
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
  for(const track of stream.getTracks())track.stop();
  status.textContent='Microphone access is ready. Return to the side panel and click Dictate.';
 }catch(error){
  button.disabled=false;
  const name=error instanceof DOMException?error.name:'';
  status.textContent=name==='NotAllowedError'
   ?'Chrome did not grant access. Check the microphone permission for this tab, then try again.'
   :name==='NotFoundError'?'Chrome couldn’t find a microphone. Check your input device and try again.'
   :'Chrome couldn’t open the microphone. Check your system microphone permissions and input device.';
 }
});
back.addEventListener('click',async()=>{
 const tab=await browser.tabs.getCurrent();
 if(tab?.id!==undefined)await browser.tabs.remove(tab.id);
});
