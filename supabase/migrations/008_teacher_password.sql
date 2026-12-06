-- =====================================================================
-- 008: 講師ごとの軽いパスワード（ID なし：名前を選んでパスワードだけ）
--   ・初めての人は自分でパスワードを決める（4文字以上）。忘れたら運営がリセット → 次に開いたときに決め直す
--   ・正しく入れると「この端末用の合言葉（token）」を返す。端末に覚えるので毎回は聞かない
--   ・提出とチャットは token が必要（なりすまし防止）。運営は不要
--   ・10回続けて間違えると15分ロック
--   ・007 の「チャット専用リンク」はこれに置き換えて廃止
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists private.teacher_secrets (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  pass_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  set_at timestamptz not null default now()
);
alter table private.teacher_secrets enable row level security;

create table if not exists private.teacher_sessions (
  token text primary key,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used timestamptz not null default now()
);
create index if not exists teacher_sessions_teacher_idx on private.teacher_sessions (teacher_id);
alter table private.teacher_sessions enable row level security;

-- 専用リンクは廃止
drop function if exists public.chat_me(text);
drop function if exists public.chat_admin_key(uuid, boolean);
drop table if exists private.chat_keys;

-- token → 講師（在籍中のみ）。使われたら last_used を更新（1日1回まで）
create or replace function public.chat_teacher_of(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if char_length(coalesce(p_token, '')) < 32 then
    return null;
  end if;
  update private.teacher_sessions s set last_used = now()
  where s.token = p_token and s.last_used < now() - interval '1 day';
  select s.teacher_id into v
  from private.teacher_sessions s join public.teachers t on t.id = s.teacher_id
  where s.token = p_token and t.active;
  return v;
end;
$$;
revoke execute on function public.chat_teacher_of(text) from public, anon, authenticated;

create or replace function public.chat_require(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  return v;
end;
$$;
revoke execute on function public.chat_require(text) from public, anon, authenticated;

-- chat_unread は stable だと中で update できないので作り直す
create or replace function public.chat_unread(p_token text) returns int
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  return (select count(*)::int from public.chat_messages m
    where m.teacher_id = v and m.from_admin and m.read_at is null and not m.unsent
      and m.created_at >= now() - interval '1 month');
end;
$$;

-- ---------- パスワード ----------
create or replace function public.teacher_new_session(p_teacher uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into private.teacher_sessions (token, teacher_id) values (v, p_teacher);
  return v;
end;
$$;
revoke execute on function public.teacher_new_session(uuid) from public, anon, authenticated;

-- パスワードが決まっているか（名前を選んだあと、どちらの画面を出すかに使う）
create or replace function public.teacher_has_password(p_teacher uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.teacher_secrets where teacher_id = p_teacher)
$$;

-- 初めてのパスワードを決める（まだ決まっていないときだけ）。token を返す
create or replace function public.teacher_set_password(p_teacher uuid, p_password text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if char_length(coalesce(p_password, '')) not between 4 and 32 then
    raise exception 'パスワードは4〜32文字にしてください' using errcode = '22023';
  end if;
  insert into private.teacher_secrets (teacher_id, pass_hash)
  values (p_teacher, extensions.crypt(p_password, extensions.gen_salt('bf', 8)))
  on conflict (teacher_id) do nothing;
  if not found then
    raise exception 'パスワードはもう決まっています。忘れた場合は運営にリセットを頼んでください' using errcode = 'P0001';
  end if;
  return public.teacher_new_session(p_teacher);
end;
$$;

-- パスワードを確かめる。{ token } か { error } を返す（失敗回数を残すため例外にしない）
create or replace function public.teacher_login(p_teacher uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s private.teacher_secrets;
begin
  select * into s from private.teacher_secrets where teacher_id = p_teacher for update;
  if not found then
    return jsonb_build_object('error', 'まだパスワードが決まっていません');
  end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('error', '何度も間違えたため、15分ほど入れません。急ぐときは運営にリセットを頼んでください');
  end if;
  if s.pass_hash = extensions.crypt(coalesce(p_password, ''), s.pass_hash) then
    update private.teacher_secrets set failed = 0, locked_until = null where teacher_id = p_teacher;
    return jsonb_build_object('token', public.teacher_new_session(p_teacher));
  end if;
  if s.failed + 1 >= 10 then
    update private.teacher_secrets set failed = 0, locked_until = now() + interval '15 minutes' where teacher_id = p_teacher;
  else
    update private.teacher_secrets set failed = s.failed + 1 where teacher_id = p_teacher;
  end if;
  return jsonb_build_object('error', 'パスワードが違います');
end;
$$;

-- この端末の token がまだ使えるか（使えれば講師の id）
create or replace function public.teacher_check(p_token text) returns uuid
language sql security definer set search_path = '' as $$
  select public.chat_teacher_of(p_token)
$$;

-- この端末からログアウト
create or replace function public.teacher_logout(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from private.teacher_sessions where token = p_token
$$;

-- 運営：パスワードをリセット（その講師の全端末がログアウトされる）
create or replace function public.admin_reset_teacher_password(p_teacher uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  delete from private.teacher_secrets where teacher_id = p_teacher;
  delete from private.teacher_sessions where teacher_id = p_teacher;
end;
$$;

-- 運営：パスワードを決めている講師の一覧
create or replace function public.admin_teachers_with_password() returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return query select teacher_id from private.teacher_secrets;
end;
$$;

-- ---------- 提出：講師は token が必要 ----------
drop function if exists public.submit_availability(uuid, date, jsonb, text);
create or replace function public.submit_availability(
  p_token text,
  p_teacher_id uuid,
  p_week_start date,
  p_slots jsonb,
  p_note text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := public.is_admin();
  v_slot jsonb;
  v_date date;
  v_period int;
begin
  if not v_admin and public.chat_teacher_of(p_token) is distinct from p_teacher_id then
    raise exception 'もう一度パスワードを入れてください' using errcode = '28000';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception '週の指定が不正です' using errcode = '22023';
  end if;
  if not v_admin and not coalesce(public.week_is_open(p_week_start), false) then
    if p_week_start > public.jst_now()::date + (select max_days_ahead from public.app_settings where id = 1) then
      raise exception 'この週はまだ入力できません。' using errcode = 'P0001';
    end if;
    raise exception 'この週は締切を過ぎているため変更できません。チャットで運営に連絡してください。' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.teachers where id = p_teacher_id and active) then
    raise exception '講師が見つかりません' using errcode = '22023';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) > 48 then
    raise exception 'データが不正です' using errcode = '22023';
  end if;

  delete from public.availability
   where teacher_id = p_teacher_id and slot_date between p_week_start and p_week_start + 5;

  for v_slot in select * from jsonb_array_elements(p_slots) loop
    v_date := (v_slot ->> 'date')::date;
    v_period := (v_slot ->> 'period')::int;
    if v_date is null or v_date not between p_week_start and p_week_start + 5 or v_period not between 1 and 8 then
      raise exception 'データが不正です' using errcode = '22023';
    end if;
    insert into public.availability (teacher_id, slot_date, period)
    values (p_teacher_id, v_date, v_period)
    on conflict do nothing;
  end loop;

  insert into public.submissions (teacher_id, week_start, note, submitted_at)
  values (p_teacher_id, p_week_start, left(coalesce(btrim(p_note), ''), 500), now())
  on conflict (teacher_id, week_start) do update set note = excluded.note, submitted_at = now();
end;
$$;

-- 古い端末の token は半年使われなければ消す
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

revoke execute on function
  public.teacher_has_password(uuid), public.teacher_set_password(uuid, text), public.teacher_login(uuid, text),
  public.teacher_check(text), public.teacher_logout(text), public.chat_unread(text),
  public.submit_availability(text, uuid, date, jsonb, text),
  public.admin_reset_teacher_password(uuid), public.admin_teachers_with_password()
  from public;
grant execute on function
  public.teacher_has_password(uuid), public.teacher_set_password(uuid, text), public.teacher_login(uuid, text),
  public.teacher_check(text), public.teacher_logout(text), public.chat_unread(text),
  public.submit_availability(text, uuid, date, jsonb, text)
  to anon, authenticated;
grant execute on function public.admin_reset_teacher_password(uuid), public.admin_teachers_with_password() to authenticated;

notify pgrst, 'reload schema';
