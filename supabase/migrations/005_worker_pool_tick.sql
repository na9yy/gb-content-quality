-- 005 (NOT APPLIED YET, needs approval): worker pool + every-minute tick via Supabase pg_cron
create table if not exists queue_workers (
  id          uuid primary key default gen_random_uuid(),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  processed   int
);
create index if not exists queue_workers_alive on queue_workers (started_at) where finished_at is null;
create table if not exists queue_settings (key text primary key, value jsonb);
alter table queue_workers enable row level security;
alter table queue_settings enable row level security;
grant all on queue_workers, queue_settings to service_role;
insert into queue_settings (key, value) values ('workers', '4') on conflict do nothing;
-- tick_secret: random string, inserted separately (not committed).

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Every minute: if pages are pending, ping /api/queue/tick so it tops up workers.
select cron.schedule('cq-queue-tick', '* * * * *', $$
  select net.http_get(
    url := 'https://gb-content-quality.vercel.app/api/queue/tick',
    headers := jsonb_build_object('authorization', 'Bearer ' || (select value #>> '{}' from public.queue_settings where key = 'tick_secret')),
    timeout_milliseconds := 20000)
  where exists (select 1 from public.queue where status = 'pending')
    and exists (select 1 from public.queue_settings where key = 'tick_secret');
$$);
-- Keep the worker log small.
select cron.schedule('cq-queue-workers-cleanup', '17 4 * * *', $$ delete from public.queue_workers where started_at < now() - interval '3 days' $$);
