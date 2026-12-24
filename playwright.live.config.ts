import {defineConfig} from '@playwright/test';
// Never include network/model tests in the deterministic regression run.
export default defineConfig({testDir:'./tests/e2e',testMatch:'**/live-benchmark.spec.ts',
 workers:1,timeout:350000,retries:0,reporter:[['line']],
 use:{trace:'off',screenshot:'off',video:'off'}});
