import {createResultSpeech,MAX_SPOKEN_RESULT_LENGTH} from './result-speech';

// Token boundaries are not speech boundaries. Buffer short phrases, keep one
// utterance playing, and stop the entire queue on interruption.
export function createConversationSpeech(speaker:ReturnType<typeof createResultSpeech>,error:()=>void){
 let remaining='',queue:string[]=[],playing=false,generation=0,accepted=0;
 let voice='auto';
 function pump(){
  if(playing||!queue.length)return;
  const text=queue.shift()!,current=generation;
  playing=true;
  const finish=()=>{if(current===generation){playing=false;pump()}};
  const status=speaker.speak(text,{voicePreference:voice,onEnd:finish,onError:()=>{if(current===generation){error();cancel()}}});
  if(status!=='queued'){playing=false;error();cancel()}
 }
 function append(delta:string,final=false){
  if(accepted>=MAX_SPOKEN_RESULT_LENGTH&&!final)return;
  delta=delta.slice(0,MAX_SPOKEN_RESULT_LENGTH-accepted);accepted+=delta.length;
  remaining+=delta;
  while(remaining){
   const match=/[.!?](?=\s|$)|\n/.exec(remaining);
   const space=remaining.lastIndexOf(' ',240);
   const cut=match?match.index+1:remaining.length>=240?(space>0?space:240):final||accepted>=MAX_SPOKEN_RESULT_LENGTH?remaining.length:0;
   if(!cut)break;
   const text=remaining.slice(0,cut).trim();remaining=remaining.slice(cut).trimStart();
   if(text){queue.push(text)}
  }
  pump();
 }
 function cancel(){generation++;queue=[];remaining='';playing=false;accepted=0;speaker.cancel()}
 function start(preference:string){cancel();voice=preference}
 return {append,cancel,start};
}
