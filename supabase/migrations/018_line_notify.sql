-- 018: LINE公式アカウントで、勤務の前日に講師へシフトを知らせる
--   講師がアプリで6桁の番号を出す → 公式アカウントに送る → Edge Function(line) が講師とLINEをつなぐ
--   毎日18:00(JST)に pg_cron が Edge Function を呼び、翌日に授業がある講師へ送る

create extension if not exists pg_net;

create table if not exists public.line_links (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  line_user_id text not null unique,
  linked_at timestamptz not null default now()
);
create table if not exists public.line_link_codes (
  code text primary key,
  teacher_id uuid not null unique references public.teachers (id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists public.line_sent (
  sent_for date not null,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (sent_for, teacher_id)
);
-- cron から Edge Function を呼ぶときの合言葉（人が触らない）
create table if not exists public.line_config (
  key text primary key,
  value text not null
);
revoke all on public.line_links, public.line_link_codes, public.line_sent, public.line_config from anon, authenticated;
alter table public.line_links enable row level security;
alter table public.line_link_codes enable row level security;
alter table public.line_sent enable row level security;
alter table public.line_config enable row level security;
insert into public.line_config (key, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- ---------- 講師用 ----------
create or replace function public.line_status(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return jsonb_build_object(
    'linked', exists (select 1 from public.line_links where teacher_id = v),
    'code', (select code from public.line_link_codes where teacher_id = v and expires_at > now())
  );
end;
$$;

-- 6桁の番号を出す（30分有効、出し直すと前の番号は使えない）
create or replace function public.line_code(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  c text;
begin
  delete from public.line_link_codes where expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c);
  end loop;
  insert into public.line_link_codes (code, teacher_id, expires_at) values (c, v, now() + interval '30 minutes')
  on conflict (teacher_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return c;
end;
$$;

create or replace function public.line_unlink(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  delete from public.line_links where teacher_id = v;
end;
$$;

-- 運営：だれがLINE通知を受け取っているか
create or replace function public.line_linked_admin() returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return query select teacher_id from public.line_links;
end;
$$;

-- ---------- Edge Function(line) 用（service_role だけ） ----------
-- 番号でつなぐ。つないだ講師の名前を返す（番号違い・期限切れは null）
create or replace function public.line_link_by_code(p_code text, p_user text) returns text
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.line_link_codes where code = btrim(p_code) and expires_at > now() returning teacher_id into v;
  if v is null then return null; end if;
  delete from public.line_links where line_user_id = p_user or teacher_id = v;
  insert into public.line_links (teacher_id, line_user_id) values (v, p_user);
  return (select name from public.teachers where id = v);
end;
$$;

-- ブロックされたら外す
create or replace function public.line_forget(p_user text) returns void
language sql security definer set search_path = '' as $$
  delete from public.line_links where line_user_id = p_user
$$;

-- 明日の授業がある講師への文面（送ったことにして返す。1人1日1通）
create or replace function public.line_tomorrow(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
declare
  v_d date := (now() at time zone 'Asia/Tokyo')::date + 1;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = v_d - (extract(isodow from v_d)::int - 1)) then
    return;
  end if;
  return query
  with lessons as (
    select a.teacher_id, a.period,
           coalesce(cardinality(a.student_ids), 0) + coalesce(jsonb_array_length(a.guests), 0) as n
    from public.assignments a
    where a.slot_date = v_d and a.teacher_id is not null
  ), msgs as (
    select l.teacher_id, k.line_user_id,
      '【明日のシフト】' || extract(month from v_d)::int || '/' || extract(day from v_d)::int
        || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from v_d)::int] || ')' || chr(10)
        || string_agg(l.period || '限 ' || v_times[l.period] || '　'
             || case when l.n = 0 then '生徒は調整中' else '生徒' || l.n || '人' end, chr(10) order by l.period)
        || chr(10) || 'https://shun222hgdn-cmd.github.io/juku-shift/' as body
    from lessons l
    join public.line_links k on k.teacher_id = l.teacher_id
    where not exists (select 1 from public.line_sent s where s.sent_for = v_d and s.teacher_id = l.teacher_id)
    group by l.teacher_id, k.line_user_id
  ), mark as (
    insert into public.line_sent (sent_for, teacher_id) select v_d, teacher_id from msgs
    on conflict do nothing returning teacher_id
  )
  select m.line_user_id, m.body from msgs m join mark using (teacher_id);
  delete from public.line_sent where sent_for < v_d - 30;
end;
$$;

revoke execute on function
  public.line_status(text), public.line_code(text), public.line_unlink(text), public.line_linked_admin(),
  public.line_link_by_code(text, text), public.line_forget(text), public.line_tomorrow(text)
  from public, anon, authenticated;
grant execute on function public.line_status(text), public.line_code(text), public.line_unlink(text) to anon, authenticated;
grant execute on function public.line_linked_admin() to authenticated;
grant execute on function public.line_link_by_code(text, text), public.line_forget(text), public.line_tomorrow(text) to service_role;

-- 毎日 18:00 JST に Edge Function を呼ぶ
do $$
begin
  perform cron.unschedule('juku-shift-line');
exception when others then null;
end;
$$;
select cron.schedule('juku-shift-line', '0 9 * * *', $cron$
  select net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{}'::jsonb
  )
$cron$);
