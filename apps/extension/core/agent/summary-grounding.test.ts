import {describe,expect,it} from 'vitest';
import {bindCountedSummaryEvidence,countedSummaryGrounded} from './summary-grounding';

const evidence=['Start by opening a connection.','End by closing the connection.',
 'React runs setup after a commit.','The queue supports 10 concurrent jobs.'];

describe('counted summary grounding',()=>{
 it('allows bounded local paraphrases with evidence on every point',()=>{
  expect(countedSummaryGrounded(['Open a connection','Close the connection','Setup runs after a commit'],evidence)).toBe(true);
  expect(countedSummaryGrounded(['The queue has 10 jobs'],evidence)).toBe(true);
  expect(countedSummaryGrounded(['配置连接池。'],['先配置连接池，再启动应用。'])).toBe(true);
 });
 it('rejects same-count output whose point is unrelated, empty, or copied only from the heading',()=>{
  expect(countedSummaryGrounded(['Open a connection','Mercury supports international shipping'],evidence)).toBe(false);
  expect(countedSummaryGrounded(['React holiday shopping offers several discounted memberships.'],evidence)).toBe(false);
  expect(countedSummaryGrounded(['This is it.'],evidence)).toBe(false);
 });
 it('rejects unsupported numeric claims and independently ungrounded sentence tails',()=>{
  expect(countedSummaryGrounded(['The queue supports 100 jobs.'],evidence)).toBe(false);
  expect(countedSummaryGrounded(['Queue supports 10 jobs. The tariff expires tomorrow.'],evidence)).toBe(false);
  expect(countedSummaryGrounded(['Connection costs 10 credits.'],evidence)).toBe(false);
 });
});


it('preserves signed values instead of treating a negative source as positive evidence',()=>{
 const source=['The minimum temperature is −10 degrees.','The maximum temperature is +20 degrees.'];
 expect(countedSummaryGrounded(['Minimum temperature is -10 degrees.'],source)).toBe(true);
 expect(countedSummaryGrounded(['Minimum temperature is 10 degrees.'],source)).toBe(false);
 expect(countedSummaryGrounded(['Maximum temperature is 20 degrees.'],source)).toBe(true);
 expect(countedSummaryGrounded(['Maximum temperature is -20 degrees.'],source)).toBe(false);
});


it('binds point support to source indices and rejects reversed polarity',()=>{
 const excerpts=['The server rejects unsigned requests.','Clients must not reuse expired tokens.'];
 expect(bindCountedSummaryEvidence(['The server rejects unsigned requests.','Clients must not reuse expired tokens.'],excerpts)).toEqual([[0],[1]]);
 expect(countedSummaryGrounded(['Clients must reuse expired tokens.'],excerpts)).toBe(false);
});
