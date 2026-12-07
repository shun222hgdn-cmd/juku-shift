-- 025: 今日の授業に今日「急募」が出たら、運営のLINEにすぐ知らせる
--   運営が「急募」画面で6桁の番号を出す → 公式アカウントに送る → 運営として通知を受け取る（何人でも）
--   急募が入ると、トリガーが送る文面をためて Edge Function(line) を呼ぶ → すぐ送る

create table if not exists public.line_admin_links (
  line_user_id text primary key,
  name text not null default '',
  linked_at timestamptz not null default now()
);
create table if not exists public.line_admin_codes (
  code text primary key,
  expires_at timestamptz not null
);
-- 送る前の文面（Edge Function が取り出して送る）
create table if not exists public.line_outbox (
  id bigint generated always as identity primary key,
  to_user text not null,
  msg text not null,
  created_at timestamptz not null default now()
);
revoke all on public.line_admin_links, public.line_admin_codes, public.line_outbox from anon, authenticated;
alter table public.line_admin_links enable row level security;
alter table public.line_admin_codes enable row level security;
alter table public.line_outbox enable row level security;

-- ---------- 運営 ----------
create or replace function public.line_admin_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_codes where expires_at < now();
  return jsonb_build_object(
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', line_user_id, 'name', name, 'linked_at', linked_at) order by linked_at)
                        from public.line_admin_links), '[]'::jsonb),
    'code', (select code from public.line_admin_codes order by expires_at desc limit 1)
  );
end;
$$;

-- 6桁の番号を出す（30分有効。出し直すと前の番号は使えない）
create or replace function public.line_admin_code() returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_codes;
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c);
  end loop;
  insert into public.line_admin_codes (code, expires_at) values (c, now() + interval '30 minutes');
  return c;
end;
$$;

create or replace function public.line_admin_unlink(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  delete from public.line_admin_links where line_user_id = p_id;
end;
$$;

-- 講師の番号も、運営の番号と重ならないようにする
create or replace function public.line_code(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  c text;
begin
  delete from public.line_link_codes where expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.line_link_codes where code = c)
          and not exists (select 1 from public.line_admin_codes where code = c);
  end loop;
  insert into public.line_link_codes (code, teacher_id, expires_at) values (c, v, now() + interval '30 minutes')
  on conflict (teacher_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return c;
end;
$$;

-- ---------- Edge Function(line) 用 ----------
-- 番号でつなぐ。講師なら名前、運営なら '#admin' を返す（番号違い・期限切れは null）
drop function if exists public.line_link_by_code(text, text);
create or replace function public.line_link_by_code(p_code text, p_user text, p_name text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.line_admin_codes where code = btrim(p_code) and expires_at > now();
  if found then
    insert into public.line_admin_links (line_user_id, name) values (p_user, left(coalesce(p_name, ''), 60))
    on conflict (line_user_id) do update set name = excluded.name, linked_at = now();
    return '#admin';
  end if;
  delete from public.line_link_codes where code = btrim(p_code) and expires_at > now() returning teacher_id into v;
  if v is null then return null; end if;
  delete from public.line_links where line_user_id = p_user or teacher_id = v;
  insert into public.line_links (teacher_id, line_user_id) values (v, p_user);
  return (select name from public.teachers where id = v);
end;
$$;

-- ブロックされたら外す（講師・運営とも）
create or replace function public.line_forget(p_user text) returns void
language sql security definer set search_path = '' as $$
  delete from public.line_links where line_user_id = p_user;
  delete from public.line_admin_links where line_user_id = p_user;
$$;

-- たまっている文面を取り出す（取り出したものは消す）
create or replace function public.line_outbox_take(p_secret text) returns table (to_user text, msg text)
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or p_secret <> (select value from public.line_config where key = 'cron_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query delete from public.line_outbox o returning o.to_user, o.msg;
end;
$$;

-- ---------- 急募が出たとき ----------
create or replace function private.line_urgent_recruit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_times text[] := array['9:30〜10:55','11:00〜12:25','12:30〜13:55','14:00〜15:30','15:30〜16:55','17:00〜18:25','18:30〜19:55','20:00〜21:25'];
  v_msg text;
begin
  if new.slot_date <> v_today or new.status <> 'open' then return new; end if;
  if not exists (select 1 from public.line_admin_links) then return new; end if;
  v_msg := '【緊急】今日の急募が出ました' || chr(10)
    || extract(month from new.slot_date)::int || '/' || extract(day from new.slot_date)::int
    || '(' || (array['月','火','水','木','金','土','日'])[extract(isodow from new.slot_date)::int] || ') '
    || new.period || '限 ' || v_times[new.period] || chr(10)
    || '出した人：' || coalesce((select name from public.teachers where id = new.requested_by), '運営') || chr(10)
    || '生徒：' || case when new.students = '' then 'なし' else new.students end
    || case when new.note <> '' then chr(10) || '理由：' || new.note else '' end || chr(10) || chr(10)
    || '代わりに入れる講師を探してください。' || chr(10)
    || 'https://shun222hgdn-cmd.github.io/juku-shift/';
  insert into public.line_outbox (to_user, msg) select line_user_id, v_msg from public.line_admin_links;
  perform net.http_post(
    url := 'https://qldfuwijzkuuxrrokzay.supabase.co/functions/v1/line',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select value from public.line_config where key = 'cron_secret')),
    body := '{"kind":"outbox"}'::jsonb
  );
  return new;
end;
$$;
revoke execute on function private.line_urgent_recruit() from public, anon, authenticated;

drop trigger if exists recruits_line_urgent on public.recruits;
create trigger recruits_line_urgent after insert on public.recruits
  for each row execute function private.line_urgent_recruit();

revoke execute on function
  public.line_admin_status(), public.line_admin_code(), public.line_admin_unlink(text),
  public.line_link_by_code(text, text, text), public.line_forget(text), public.line_outbox_take(text)
  from public, anon, authenticated;
grant execute on function public.line_admin_status(), public.line_admin_code(), public.line_admin_unlink(text) to authenticated;
grant execute on function public.line_link_by_code(text, text, text), public.line_forget(text), public.line_outbox_take(text) to service_role;
