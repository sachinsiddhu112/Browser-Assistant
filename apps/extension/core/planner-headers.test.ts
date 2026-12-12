import {it,vi,expect,afterEach} from 'vitest';
import {plannerHeaders} from './cloud-account';
afterEach(()=>vi.unstubAllGlobals());
it('reserves each model request separately under a per-command identity',async()=>{
 vi.stubGlobal('browser',{storage:{session:{get:async()=>({'assistant.account.session':'a'.repeat(43)})}}});
 const task=new AbortController().signal;
 const first=await plannerHeaders(task),next=await plannerHeaders(task),other=await plannerHeaders(new AbortController().signal);
 expect(first['X-Planner-Task-Id']).toBeTruthy();
 expect(first['X-Planner-Task-Id']).toBe(next['X-Planner-Task-Id']);
 expect(first['X-Planner-Request-Id']).not.toBe(next['X-Planner-Request-Id']);
 expect(other['X-Planner-Task-Id']).not.toBe(first['X-Planner-Task-Id']);
});
