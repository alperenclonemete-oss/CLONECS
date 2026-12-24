-- A daily copy of the account tables inside the same Supabase project, kept for 7 days.
-- It undoes a mistake (a wrong delete, a bad release). It does not help if the whole project is lost.
-- Safe to run again. Undo: select cron.unschedule('daily-backup'); drop schema backup cascade;
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

create or replace function backup.snapshot() returns integer
language plpgsql set search_path = '' as $$
declare
  item record;
  copy text;
  copies integer := 0;
begin
  -- The privacy page promises 7 days, so the oldest copies leave first.
  for item in select c.relname from pg_catalog.pg_class c
              where c.relnamespace = 'backup'::regnamespace and c.relkind = 'r' and c.relname ~ '^[0-9]{8}_'
                and pg_catalog.to_date(pg_catalog.left(c.relname::text, 8), 'YYYYMMDD') <= current_date - 7
  loop
    execute pg_catalog.format('drop table backup.%I', item.relname);
  end loop;
  -- Every table of the site, except sign-in secrets that only live for a while and the video files.
  for item in select c.relname, pg_catalog.pg_total_relation_size(c.oid) as size from pg_catalog.pg_class c
              where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                and c.relname not in ('coach_sessions', 'steam_login_states', 'account_links', 'lineup_videos')
  loop
    if item.size > 20 * 1024 * 1024 then
      raise warning 'Not copied, over 20 MB: %', item.relname;
      continue;
    end if;
    copy := pg_catalog.to_char(current_date, 'YYYYMMDD') || '_' || item.relname;
    execute pg_catalog.format('drop table if exists backup.%I', copy);
    execute pg_catalog.format('create table backup.%I as table public.%I', copy, item.relname);
    copies := copies + 1;
  end loop;
  return copies;
end $$;

revoke all on function backup.snapshot() from public, anon, authenticated;
select cron.schedule('daily-backup', '40 3 * * *', 'select backup.snapshot()');
