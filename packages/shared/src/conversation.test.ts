import {describe,it,expect} from 'vitest';
import {clientEvent,conversationTools,serverEvent} from './conversation';
describe('conversation protocol',()=>{
 it('rejects arbitrary tool properties, malformed refs and unsupported keys',()=>{
  expect(conversationTools.click.safeParse({ref:'e1',snapshot:'s1',script:'alert(1)'}).success).toBe(false);
  expect(conversationTools.press.safeParse({key:'Control+L'}).success).toBe(false);
  expect(conversationTools.capture.safeParse({region:{x:-1,y:0,width:12,height:12}}).success).toBe(false);
 });
 it('requires a UUID turn and valid image type',()=>{
  expect(clientEvent.safeParse({type:'turn',id:'bad',text:'Hi'}).success).toBe(false);
  expect(clientEvent.safeParse({type:'turn',id:crypto.randomUUID(),text:'Hi',context:{text:'page',image:'data:text/html;base64,abc'}}).success).toBe(false);
  expect(serverEvent.safeParse({type:'delta',id:crypto.randomUUID(),text:'Hello'}).success).toBe(true);
 });
});
