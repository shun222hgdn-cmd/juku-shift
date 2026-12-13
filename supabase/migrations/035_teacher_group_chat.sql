-- 035: 講師だけのグループチャット。読み書きは講師のパスワードでもらう token からだけ（運営の画面・権限では読めない）
--   送信から1か月で消える（purge_old）。送信取り消しは本人だけ
create table if not exists public.group_messages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  unsent boolean not null default false
);
create index if not exists group_messages_created_idx on public.group_messages (created_at);
revoke all on public.group_messages from anon, authenticated;
alter table public.group_messages enable row level security;

-- 講師ごとに、どこまで読んだか
create table if not exists private.group_reads (
  teacher_id uuid primary key references public.teachers(id) on delete cascade,
  read_at timestamptz not null default now()
);
alter table private.group_reads enable row level security;

create or replace function public.group_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, teacher_id uuid, sender text, body text, created_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if p_mark_read then
    insert into private.group_reads (teacher_id, read_at) values (v, now())
    on conflict (teacher_id) do update set read_at = excluded.read_at;
  end if;
  return query
    select m.id, m.teacher_id, t.name, m.body, m.created_at, m.unsent
    from public.group_messages m join public.teachers t on t.id = m.teacher_id
    where m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;

create or replace function public.group_unread(p_token text) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.group_messages m
  where public.chat_teacher_of(p_token) is not null
    and m.teacher_id <> public.chat_teacher_of(p_token)
    and not m.unsent
    and m.created_at >= now() - interval '1 month'
    and m.created_at > coalesce((select r.read_at from private.group_reads r where r.teacher_id = public.chat_teacher_of(p_token)), '-infinity'::timestamptz)
$$;

create or replace function public.group_send(p_token text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then
    raise exception 'メッセージは1〜1000文字で入力してください' using errcode = '22023';
  end if;
  insert into public.group_messages (teacher_id, body) values (v, btrim(p_body));
  insert into private.group_reads (teacher_id, read_at) values (v, now())
  on conflict (teacher_id) do update set read_at = excluded.read_at;
end;
$$;

create or replace function public.group_unsend(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  update public.group_messages m set unsent = true, body = '' where m.id = p_id and m.teacher_id = v;
end;
$$;

create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.group_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
  delete from public.makeups where done and done_at < now() - interval '7 days';
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;
