import '../sidepanel/style.css';

const button=document.querySelector<HTMLButtonElement>('#enable')!;
const status=document.querySelector<HTMLParagraphElement>('#status')!;
const back=document.querySelector<HTMLButtonElement>('#back')!;
async function requestMicrophone(){
 if(button.disabled)return;
 button.disabled=true;
 status.textContent='Look beside the Chrome address bar for the microphone permission prompt and choose Allow.';
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
  for(const track of stream.getTracks())track.stop();
  status.textContent='Microphone access is ready. Return to the side panel and click Dictate.';
 }catch(error){
  button.disabled=false;
  button.textContent='Try again';
  const name=error instanceof DOMException?error.name:'';
  status.textContent=name==='NotAllowedError'
   ?'Chrome blocked microphone access. Open the site controls beside the address bar, set Microphone to Allow, then click Try again. If the setting is unavailable, check Chrome and system microphone settings.'
   :name==='NotFoundError'?'Chrome couldn’t find a microphone. Check your input device and try again.'
   :'Chrome couldn’t open the microphone. Check your system microphone permissions and input device.';
 }
}
button.addEventListener('click',()=>void requestMicrophone());
void requestMicrophone();
back.addEventListener('click',async()=>{
 const tab=await browser.tabs.getCurrent();
 if(tab?.id!==undefined)await browser.tabs.remove(tab.id);
});
