-- =====================================================================
-- 012: 締切後の急な代理講師の募集（急募）
--   運営：授業を選んで「代理を募集」→ その授業の講師を外して募集を出す
--   講師：「入れます」を押す（取り消しも可）
--   運営：手を挙げた人から1人選ぶ → その授業の講師に入り、募集は閉じる
--   テーブルは直接さわれない。全部 RPC 経由。
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

create table if not exists public.recruits (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  period smallint not null check (period between 1 and 8),
  student_ids uuid[] not null default '{}',
  subjects jsonb not null default '{}'::jsonb,
  students text not null default '' check (char_length(students) <= 600),
  seat smallint check (seat between 1 and 12),
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'open' check (status in ('open', 'filled', 'cancelled')),
  chosen_teacher uuid references public.teachers (id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists recruits_date_idx on public.recruits (slot_date);

create table if not exists public.recruit_applies (
  recruit_id uuid not null references public.recruits (id) on delete cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (recruit_id, teacher_id)
);

revoke all on public.recruits, public.recruit_applies from anon, authenticated;
alter table public.recruits enable row level security;
alter table public.recruit_applies enable row level security;

-- ---------- 運営 ----------
-- その時限の、この生徒たちの授業から講師を外して募集を出す
create or replace function public.recruit_create(p_date date, p_period int, p_student_ids uuid[], p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a public.assignments%rowtype;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_student_ids, '{}')) = 0 then
    raise exception '生徒が入っている授業を選んでください' using errcode = '22023';
  end if;
  select * into a from public.assignments
  where slot_date = p_date and period = p_period and student_ids && p_student_ids
  order by cardinality(student_ids) desc limit 1;
  if not found then
    raise exception '先に授業を保存してください' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits r where r.status = 'open' and r.slot_date = p_date and r.period = p_period and r.student_ids && a.student_ids) then
    raise exception 'この授業はすでに募集中です' using errcode = '22023';
  end if;
  update public.assignments set teacher_id = null, updated_at = now() where id = a.id;
  insert into public.recruits (slot_date, period, student_ids, subjects, students, seat, note)
  values (p_date, p_period, a.student_ids, a.subjects, a.students, a.seat, left(btrim(coalesce(p_note, '')), 200))
  returning id into v_id;
  return v_id;
end;
$$;

-- 募集の一覧（募集中と、閉じてから14日以内）。手を挙げた講師つき
create or replace function public.recruit_admin_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'student_ids', r.student_ids,
      'note', r.note, 'status', r.status, 'chosen_teacher', r.chosen_teacher, 'created_at', r.created_at,
      'applicants', coalesce((
        select jsonb_agg(jsonb_build_object('teacher_id', p.teacher_id, 'at', p.created_at) order by p.created_at)
        from public.recruit_applies p where p.recruit_id = r.id
      ), '[]'::jsonb)
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where r.status = 'open' or r.closed_at > now() - interval '14 days'
  ), '[]'::jsonb);
end;
$$;

-- 手を挙げた講師から1人選ぶ → 授業の講師に入れて募集を閉じる
create or replace function public.recruit_choose(p_id uuid, p_teacher uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.recruits%rowtype;
  v_a uuid;
  v_seat smallint;
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  select * into r from public.recruits where id = p_id for update;
  if not found or r.status <> 'open' then
    raise exception 'この募集はもう閉じています' using errcode = '22023';
  end if;
  if exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and teacher_id = p_teacher) then
    raise exception 'この講師は同じ時限に別の授業が入っています' using errcode = '22023';
  end if;
  select id into v_a from public.assignments
  where slot_date = r.slot_date and period = r.period and teacher_id is null and student_ids && r.student_ids
  order by cardinality(student_ids) desc limit 1;
  if v_a is not null then
    update public.assignments set teacher_id = p_teacher, updated_at = now() where id = v_a;
  else
    -- 授業が消されていたら作り直す（席が埋まっていれば席は未定）
    v_seat := r.seat;
    if v_seat is not null and exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and seat = v_seat) then
      v_seat := null;
    end if;
    insert into public.assignments (slot_date, period, teacher_id, seat, student_ids, subjects, students, note)
    values (r.slot_date, r.period, p_teacher, v_seat, r.student_ids, r.subjects, r.students, '');
  end if;
  update public.recruits set status = 'filled', chosen_teacher = p_teacher, closed_at = now() where id = p_id;
end;
$$;

create or replace function public.recruit_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.recruits set status = 'cancelled', closed_at = now() where id = p_id and status = 'open';
end;
$$;

-- ---------- 講師（パスワードでもらった token で本人確認） ----------
-- 募集中のもの（今日以降）と、自分が手を挙げて閉じたもの（7日以内）
create or replace function public.recruit_list(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'note', r.note, 'status', r.status, 'created_at', r.created_at,
      'applied', exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v),
      'chosen_me', r.chosen_teacher = v
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where (r.status = 'open' and r.slot_date >= (now() at time zone 'Asia/Tokyo')::date)
       or (r.status <> 'open' and r.closed_at > now() - interval '7 days'
           and exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if not exists (select 1 from public.recruits where id = p_id and status = 'open') then
    raise exception 'この募集はもう締め切られました' using errcode = '22023';
  end if;
  if p_ok then
    insert into public.recruit_applies (recruit_id, teacher_id) values (p_id, v) on conflict do nothing;
  else
    delete from public.recruit_applies where recruit_id = p_id and teacher_id = v;
  end if;
end;
$$;

-- ---------- 古いものを消す（毎日 3:00 JST の pg_cron から） ----------
create or replace function public.purge_old() returns void
language sql security definer set search_path = '' as $$
  delete from public.chat_messages where created_at < now() - interval '1 month';
  delete from public.feedback where status = 'done' and done_at < now() - interval '14 days';
  delete from private.teacher_sessions where last_used < now() - interval '180 days';
  delete from public.recruits where (status <> 'open' and closed_at < now() - interval '30 days') or slot_date < (now() at time zone 'Asia/Tokyo')::date - 30;
$$;
revoke execute on function public.purge_old() from public, anon, authenticated;

revoke execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid), public.recruit_list(text), public.recruit_apply(text, uuid, boolean)
  from public;
revoke execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid)
  from anon;
grant execute on function
  public.recruit_create(date, int, uuid[], text), public.recruit_admin_list(), public.recruit_choose(uuid, uuid),
  public.recruit_cancel(uuid)
  to authenticated;
grant execute on function public.recruit_list(text), public.recruit_apply(text, uuid, boolean) to anon, authenticated;

notify pgrst, 'reload schema';
