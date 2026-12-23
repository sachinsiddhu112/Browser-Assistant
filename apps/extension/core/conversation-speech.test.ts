import {describe,it,expect,vi} from 'vitest';
import {createConversationSpeech} from './conversation-speech';
import {createResultSpeech} from './result-speech';
describe('conversation speech',()=>{
 it('buffers deltas, serializes natural sentences and flushes final text',()=>{
  const speak=vi.fn<ReturnType<typeof createResultSpeech>['speak']>(()=>'queued');
  const queue=createConversationSpeech({speak,cancel:vi.fn(),hasLocalVoice:()=>true},vi.fn());
  queue.start('auto');queue.append('First sentence');expect(speak).not.toHaveBeenCalled();
  queue.append('. Second sentence. Tail');expect(speak).toHaveBeenCalledTimes(1);
  expect(speak.mock.calls[0][0]).toBe('First sentence.');
  speak.mock.calls[0][1]?.onEnd?.();
  expect(speak.mock.calls[1][0]).toBe('Second sentence.');
  queue.append('',true);speak.mock.calls[1][1]?.onEnd?.();
  expect(speak.mock.calls[2][0]).toBe('Tail');
 });
 it('cancels buffered speech and ignores the completion of a prior utterance',()=>{
  const speak=vi.fn<ReturnType<typeof createResultSpeech>['speak']>(()=>'queued');
  const cancel=vi.fn();const queue=createConversationSpeech({speak,cancel,hasLocalVoice:()=>true},vi.fn());
  queue.append('First. Second.');const old=speak.mock.calls[0][1]?.onEnd;queue.cancel();old?.();expect(speak).toHaveBeenCalledTimes(1);expect(cancel).toHaveBeenCalled();
 });
});
