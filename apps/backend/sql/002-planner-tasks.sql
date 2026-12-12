begin;
alter table browser_assistant.cloud_calls add column task_hash text;
create index cloud_calls_task on browser_assistant.cloud_calls(account_id,day,task_hash);
drop function public.ba_reserve_cloud_call(text,text,text,text,integer);
create or replace function public.ba_account_usage(session_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('account_id', s.account_id,
  'remaining', 100 - (select count(distinct coalesce(c.task_hash, 'legacy:' || c.request_id)) from browser_assistant.cloud_calls c
    where c.account_id = s.account_id and c.day = (now() at time zone 'UTC')::date),
  'resets_at', (((now() at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC'))
 from browser_assistant.sessions s where s.hash = session_key and s.expires > now()
$$;

create function public.ba_reserve_cloud_call(account_key text, request_key text, request_digest text, network text, global_cap integer, task_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 usage_day date := (now() at time zone 'UTC')::date;
 reset_at timestamptz := ((usage_day + 1)::timestamp at time zone 'UTC');
 used integer;
 steps integer;
 previous text;
 decision text;
begin
 -- A single short transaction serializes admissions across backend replicas.
 perform pg_catalog.pg_advisory_xact_lock(782340122);
 delete from browser_assistant.cloud_calls where day < usage_day - 1;
 select payload_hash into previous from browser_assistant.cloud_calls
  where day >= usage_day - 1 and account_id = account_key and request_id = request_key
  order by day desc limit 1;
 select count(distinct coalesce(task_hash,'legacy:' || request_id)), count(*) filter (where task_hash = task_key) into used,steps from browser_assistant.cloud_calls where day = usage_day and account_id = account_key;
 if previous is not null then
  decision := case when previous = request_digest then 'duplicate' else 'conflict' end;
 elsif steps >= 10 then decision := 'task';
 elsif steps = 0 and used >= 100 then decision := 'daily';
 elsif global_cap <= (select count(*) from browser_assistant.cloud_calls where day = usage_day) then decision := 'global';
 elsif 10 <= (select count(*) from browser_assistant.cloud_calls
  where account_id = account_key and admitted_at > now() - interval '1 minute') then decision := 'burst';
 elsif 30 <= (select count(*) from browser_assistant.cloud_calls
  where network_key = network and admitted_at > now() - interval '1 minute') then decision := 'burst';
 else
  insert into browser_assistant.cloud_calls(day, account_id, request_id, payload_hash, network_key, task_hash)
   values(usage_day, account_key, request_key, request_digest, network, task_key);
  decision := 'ok';
  if steps = 0 then used := used + 1; end if;
 end if;
 return jsonb_build_object('status', decision, 'remaining', 100 - used, 'resets_at', reset_at);
end $$;

revoke execute on function public.ba_reserve_cloud_call(text,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.ba_reserve_cloud_call(text,text,text,text,integer,text) to service_role;
notify pgrst, 'reload schema';
commit;
