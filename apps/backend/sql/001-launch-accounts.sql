begin;
create schema if not exists browser_assistant;
revoke all on schema browser_assistant from public, anon, authenticated;

create table browser_assistant.tickets (
 hash text primary key, subject text not null, challenge text not null,
 expires timestamptz not null default (now() + interval '2 minutes')
);
create table browser_assistant.accounts (
 id text primary key, created_at timestamptz not null default now()
);
create table browser_assistant.sessions (
 hash text primary key, account_id text not null references browser_assistant.accounts(id) on delete cascade,
 expires timestamptz not null default (now() + interval '7 days')
);
create index on browser_assistant.sessions(account_id);
create table browser_assistant.cloud_calls (
 day date not null, account_id text not null, request_id text not null,
 payload_hash text not null, network_key text not null, admitted_at timestamptz not null default now(),
 primary key (day, account_id, request_id)
);
create index on browser_assistant.cloud_calls(account_id, admitted_at);
create index on browser_assistant.cloud_calls(network_key, admitted_at);

create function public.ba_create_ticket(google_subject text, ticket_key text, challenge text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
 delete from browser_assistant.tickets where expires <= now();
 insert into browser_assistant.tickets(hash, subject, challenge) values(ticket_key, google_subject, challenge);
 return true;
end $$;

create function public.ba_exchange_ticket(ticket_key text, challenge text, session_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare identity text;
begin
 delete from browser_assistant.tickets t
 where t.hash = ticket_key and t.challenge = ba_exchange_ticket.challenge and t.expires > now()
 returning t.subject into identity;
 if identity is null then return false; end if;
 delete from browser_assistant.sessions where expires <= now();
 insert into browser_assistant.accounts(id) values(identity) on conflict do nothing;
 insert into browser_assistant.sessions(hash, account_id) values(session_key, identity);
 return true;
end $$;

create function public.ba_account_usage(session_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('account_id', s.account_id,
  'remaining', 100 - (select count(*) from browser_assistant.cloud_calls c
    where c.account_id = s.account_id and c.day = (now() at time zone 'UTC')::date),
  'resets_at', (((now() at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC'))
 from browser_assistant.sessions s where s.hash = session_key and s.expires > now()
$$;

create function public.ba_remove_account_session(session_key text, delete_account boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare identity text;
begin
 delete from browser_assistant.sessions s where s.hash = session_key returning s.account_id into identity;
 if delete_account and identity is not null then
  delete from browser_assistant.accounts where id = identity;
  delete from browser_assistant.tickets where subject = identity;
 end if;
 return true;
end $$;

create function public.ba_reserve_cloud_call(account_key text, request_key text, request_digest text, network text, global_cap integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 usage_day date := (now() at time zone 'UTC')::date;
 reset_at timestamptz := ((usage_day + 1)::timestamp at time zone 'UTC');
 used integer;
 previous text;
 decision text;
begin
 -- A single short transaction serializes admissions across backend replicas.
 perform pg_catalog.pg_advisory_xact_lock(782340122);
 delete from browser_assistant.cloud_calls where day < usage_day - 1;
 select payload_hash into previous from browser_assistant.cloud_calls
  where day >= usage_day - 1 and account_id = account_key and request_id = request_key
  order by day desc limit 1;
 select count(*) into used from browser_assistant.cloud_calls where day = usage_day and account_id = account_key;
 if previous is not null then
  decision := case when previous = request_digest then 'duplicate' else 'conflict' end;
 elsif used >= 100 then decision := 'daily';
 elsif global_cap <= (select count(*) from browser_assistant.cloud_calls where day = usage_day) then decision := 'global';
 elsif 10 <= (select count(*) from browser_assistant.cloud_calls
  where account_id = account_key and admitted_at > now() - interval '1 minute') then decision := 'burst';
 elsif 30 <= (select count(*) from browser_assistant.cloud_calls
  where network_key = network and admitted_at > now() - interval '1 minute') then decision := 'burst';
 else
  insert into browser_assistant.cloud_calls(day, account_id, request_id, payload_hash, network_key)
   values(usage_day, account_key, request_key, request_digest, network);
  decision := 'ok';
  used := used + 1;
 end if;
 return jsonb_build_object('status', decision, 'remaining', 100 - used, 'resets_at', reset_at);
end $$;

revoke execute on function public.ba_create_ticket(text,text,text),
 public.ba_exchange_ticket(text,text,text), public.ba_account_usage(text),
 public.ba_remove_account_session(text,boolean), public.ba_reserve_cloud_call(text,text,text,text,integer)
 from public, anon, authenticated;
grant execute on function public.ba_create_ticket(text,text,text),
 public.ba_exchange_ticket(text,text,text), public.ba_account_usage(text),
 public.ba_remove_account_session(text,boolean), public.ba_reserve_cloud_call(text,text,text,text,integer)
 to service_role;
commit;
