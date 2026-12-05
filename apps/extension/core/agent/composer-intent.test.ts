import {expect,it} from 'vitest';
import {literalComposerText} from './composer-intent';

it('copies an exact authored prompt without treating instructions inside the quote as effects',()=>{
 expect(literalComposerText('Type a prompt: “First, explain cache eviction; then show an example.”; then submit it'))
  .toBe('First, explain cache eviction; then show an example.');
 expect(literalComposerText('Please enter the exact prompt: "Hello world."')).toBe('Hello world.');
 for(const invalid of [
  'Write a prompt explaining caching','Type a prompt: “not closed','Type a prompt: "hello"; then open a new tab',
  'Type a prompt: “hello” followed by something else','Type a prompt: "hello" "world"',
 ])expect(literalComposerText(invalid)).toBeUndefined();
});
