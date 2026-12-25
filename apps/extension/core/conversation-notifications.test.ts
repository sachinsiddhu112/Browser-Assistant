import {describe,it,expect} from 'vitest';
import {notificationReadRequest,formatNotifications} from './conversation-notifications';
describe('private notification reads',()=>{
 it('scopes read-only requests to a bounded count',()=>{
  expect(notificationReadRequest('Can u read top 5 notifications and tell me what are they about?')).toEqual({count:5,unread:false});
  expect(notificationReadRequest('Tell me which notifications are unread')).toEqual({count:5,unread:true});
  expect(notificationReadRequest('Open notifications')).toBeUndefined();
  expect(notificationReadRequest('Read notifications and mark them as read')).toBeUndefined();
 });
 it('does not invent unread status or include unknown rows in an unread-only answer',()=>{
  const answer=formatNotifications([{text:'A liked your post',unread:'unread'},{text:'B followed you',unread:'unknown'}],{count:5,unread:true});
  expect(answer).toContain('A liked your post');expect(answer).not.toContain('B followed you');expect(answer).toContain('could not be established');
 });
});
