-- =====================================================================
-- 007: 運営⇔講師の個別チャット／意見箱の自動削除／入力できる期間を固定
--   ・chat_messages … 運営と講師1人ずつのやりとり。送信から1か月で消える。既読・送信取り消しあり
--   ・講師は「専用リンク」(#k=…) を開いた端末でだけ自分のチャットを読める
--     （講師はログインしないので、名前を選ぶだけでは他人のチャットが読めてしまうため）
--   ・feedback … 「対応済み」にしてから2週間で消える
--   ・app_settings.max_days_ahead は 50 日に固定（画面からは変えない）
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

-- ---------- 入力できる期間：50日に固定 ----------
alter table public.app_settings alter column max_days_ahead set default 50;
update public.app_settings set max_days_ahead = 50 where id = 1;

-- ---------- 意見箱：対応済みにした日時 ----------
alter table public.feedback add column if not exists done_at timestamptz;
update public.feedback set done_at = now() where status = 'done' and done_at is null;

create or replace function public.feedback_set_done_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'done' then
    if tg_op = 'INSERT' or old.status is distinct from 'done' then
      new.done_at := now();
    else
      new.done_at := old.done_at;
    end if;
  else
    new.done_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists feedback_done_at on public.feedback;
create trigger feedback_done_at before insert or update on public.feedback
  for each row execute function public.feedback_set_done_at();

-- 消える前でも、2週間を過ぎたものは見せない
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to anon, authenticated using (
  (public.is_admin() or (public.is_staff() and is_public))
  and not (status = 'done' and done_at < now() - interval '14 days')
);

-- ---------- チャット ----------
create table if not exists private.chat_keys (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table private.chat_keys enable row level security;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  from_admin boolean not null,
  body text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unsent boolean not null default false
);
create index if not exists chat_messages_teacher_idx on public.chat_messages (teacher_id, created_at);

-- テーブルは直接さわらせない（下の関数だけを通す）
revoke all on public.chat_messages from anon, authenticated;
alter table public.chat_messages enable row level security;

-- 古いものを消す（チャット：送信から1か月、意見箱：対応済みから2週間）
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

-- 専用リンクの token → 講師（在籍中のみ）
create or replace function public.chat_teacher_of(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select k.teacher_id
  from private.chat_keys k join public.teachers t on t.id = k.teacher_id
  where k.token = p_token and t.active and char_length(coalesce(p_token, '')) >= 32
$$;
revoke execute on function public.chat_teacher_of(text) from public, anon, authenticated;

create or replace function public.chat_require(p_token text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then
    raise exception 'このリンクは使えません。運営から新しいリンクをもらってください' using errcode = '28000';
  end if;
  return v;
end;
$$;
revoke execute on function public.chat_require(text) from public, anon, authenticated;

-- ----- 講師用（専用リンクの token で本人を確かめる） -----
create or replace function public.chat_me(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select public.chat_teacher_of(p_token)
$$;

create or replace function public.chat_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, from_admin boolean, body text, created_at timestamptz, read_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  perform public.purge_old();
  if p_mark_read then
    update public.chat_messages m set read_at = now()
    where m.teacher_id = v and m.from_admin and m.read_at is null and not m.unsent;
  end if;
  return query
    select m.id, m.from_admin, m.body, m.created_at, m.read_at, m.unsent
    from public.chat_messages m
    where m.teacher_id = v and m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.chat_unread(p_token text) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.chat_messages m
  where m.teacher_id = public.chat_teacher_of(p_token)
    and m.from_admin and m.read_at is null and not m.unsent
    and m.created_at >= now() - interval '1 month'
$$;

create or replace function public.chat_send(p_token text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (v, false, btrim(p_body));
end;
$$;

create or replace function public.chat_unsend(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  update public.chat_messages m set unsent = true, body = ''
  where m.id = p_id and m.teacher_id = v and not m.from_admin;
end;
$$;

-- ----- 運営用 -----
create or replace function public.chat_admin_threads()
returns table (teacher_id uuid, last_body text, last_at timestamptz, last_from_admin boolean, last_unsent boolean, unread int)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  perform public.purge_old();
  return query
    select t.id, l.body, l.created_at, l.from_admin, l.unsent,
      (select count(*)::int from public.chat_messages u
        where u.teacher_id = t.id and not u.from_admin and u.read_at is null and not u.unsent)
    from public.teachers t
    left join lateral (
      select m.body, m.created_at, m.from_admin, m.unsent from public.chat_messages m
      where m.teacher_id = t.id order by m.created_at desc limit 1
    ) l on true
    where t.active;
end;
$$;

create or replace function public.chat_admin_list(p_teacher uuid, p_mark_read boolean default false)
returns table (id uuid, from_admin boolean, body text, created_at timestamptz, read_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  perform public.purge_old();
  if p_mark_read then
    update public.chat_messages m set read_at = now()
    where m.teacher_id = p_teacher and not m.from_admin and m.read_at is null and not m.unsent;
  end if;
  return query
    select m.id, m.from_admin, m.body, m.created_at, m.read_at, m.unsent
    from public.chat_messages m
    where m.teacher_id = p_teacher and m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.chat_admin_send(p_teacher uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.chat_messages (teacher_id, from_admin, body) values (p_teacher, true, btrim(p_body));
end;
$$;

create or replace function public.chat_admin_unsend(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.chat_messages m set unsent = true, body = '' where m.id = p_id and m.from_admin;
end;
$$;

-- 講師の専用リンク用 token（無ければ作る。p_reset=true で作り直し＝古いリンクは使えなくなる）
create or replace function public.chat_admin_key(p_teacher uuid, p_reset boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if p_reset then
    delete from private.chat_keys where teacher_id = p_teacher;
  end if;
  select token into v from private.chat_keys where teacher_id = p_teacher;
  if v is null then
    v := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into private.chat_keys (teacher_id, token) values (p_teacher, v);
  end if;
  return v;
end;
$$;

revoke execute on function
  public.chat_me(text), public.chat_list(text, boolean), public.chat_unread(text),
  public.chat_send(text, text), public.chat_unsend(text, uuid),
  public.chat_admin_threads(), public.chat_admin_list(uuid, boolean), public.chat_admin_send(uuid, text),
  public.chat_admin_unsend(uuid), public.chat_admin_key(uuid, boolean)
  from public;
grant execute on function
  public.chat_me(text), public.chat_list(text, boolean), public.chat_unread(text),
  public.chat_send(text, text), public.chat_unsend(text, uuid)
  to anon, authenticated;
grant execute on function
  public.chat_admin_threads(), public.chat_admin_list(uuid, boolean), public.chat_admin_send(uuid, text),
  public.chat_admin_unsend(uuid), public.chat_admin_key(uuid, boolean)
  to authenticated;

-- ---------- 毎日1回の自動削除（pg_cron が使えれば） ----------
-- 使えなくても、チャットや意見箱を開いたときに消える／見えなくなるので問題はない
do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron を有効にできませんでした: %', sqlerrm;
end $$;
do $$
begin
  perform cron.schedule('juku-shift-purge', '0 18 * * *', 'select public.purge_old()');  -- 毎日 3:00 JST
exception when others then
  raise notice '自動削除の予約をできませんでした: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
