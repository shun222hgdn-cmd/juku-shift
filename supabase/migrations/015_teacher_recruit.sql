-- =====================================================================
-- 015: 講師が自分の授業の急募を出せる
--   講師：公開済みシフトの自分の授業で「代わりを探す」→ 自分を外して募集を出す
--         決まるまでは自分で取り下げられる（授業は自分に戻る）
--   運営：いつもの急募ページで、手を挙げた人から選ぶ
-- 何度実行しても壊れないように書いてある。
-- =====================================================================

alter table public.recruits add column if not exists requested_by uuid references public.teachers (id) on delete set null;

-- 講師：自分の授業の代わりを募集する
create or replace function public.recruit_request(p_token text, p_assignment uuid, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  a public.assignments%rowtype;
  v_id uuid;
begin
  select * into a from public.assignments where id = p_assignment for update;
  if not found or a.teacher_id is distinct from v then
    raise exception 'あなたの授業ではありません' using errcode = '42501';
  end if;
  if a.slot_date < (now() at time zone 'Asia/Tokyo')::date then
    raise exception '終わった授業です' using errcode = '22023';
  end if;
  if not exists (select 1 from public.published_weeks w where w.week_start = a.slot_date - (extract(isodow from a.slot_date)::int - 1)) then
    raise exception 'まだ公開されていない週です' using errcode = '22023';
  end if;
  if cardinality(a.student_ids) = 0 then
    raise exception '生徒が入っていない授業は運営に連絡してください' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits r where r.status = 'open' and r.slot_date = a.slot_date and r.period = a.period and r.student_ids && a.student_ids) then
    raise exception 'この授業はすでに募集中です' using errcode = '22023';
  end if;
  update public.assignments set teacher_id = null, teacher_name = '', updated_at = now() where id = a.id;
  insert into public.recruits (slot_date, period, student_ids, subjects, students, seat, note, requested_by)
  values (a.slot_date, a.period, a.student_ids, a.subjects, a.students, a.seat, left(btrim(coalesce(p_note, '')), 200), v)
  returning id into v_id;
  return v_id;
end;
$$;

-- 講師：自分が出した募集を取り下げる（授業は自分に戻す）
create or replace function public.recruit_withdraw(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := public.chat_require(p_token);
  r public.recruits%rowtype;
  v_a uuid;
begin
  select * into r from public.recruits where id = p_id for update;
  if not found or r.requested_by is distinct from v then
    raise exception 'あなたが出した募集ではありません' using errcode = '42501';
  end if;
  if r.status <> 'open' then
    raise exception 'この募集はもう閉じています' using errcode = '22023';
  end if;
  if not exists (select 1 from public.assignments where slot_date = r.slot_date and period = r.period and teacher_id = v) then
    select id into v_a from public.assignments
    where slot_date = r.slot_date and period = r.period and teacher_id is null and student_ids && r.student_ids
    order by cardinality(student_ids) desc limit 1;
    if v_a is not null then
      update public.assignments set teacher_id = v, teacher_name = '', updated_at = now() where id = v_a;
    end if;
  end if;
  update public.recruits set status = 'cancelled', closed_at = now() where id = p_id;
end;
$$;

-- 講師の一覧：自分が出した募集（mine）も入れる
create or replace function public.recruit_list(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'slot_date', r.slot_date, 'period', r.period, 'students', r.students, 'seat', r.seat,
      'note', r.note, 'status', r.status, 'created_at', r.created_at,
      'applied', exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v),
      'chosen_me', r.chosen_teacher = v,
      'mine', r.requested_by = v
    ) order by (r.status = 'open') desc, r.slot_date, r.period)
    from public.recruits r
    where (r.status = 'open' and r.slot_date >= (now() at time zone 'Asia/Tokyo')::date)
       or (r.status <> 'open' and r.closed_at > now() - interval '7 days'
           and (r.requested_by = v or exists (select 1 from public.recruit_applies p where p.recruit_id = r.id and p.teacher_id = v)))
  ), '[]'::jsonb);
end;
$$;

-- 自分が出した募集には手を挙げられない
create or replace function public.recruit_apply(p_token text, p_id uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_require(p_token);
begin
  if not exists (select 1 from public.recruits where id = p_id and status = 'open') then
    raise exception 'この募集はもう締め切られました' using errcode = '22023';
  end if;
  if exists (select 1 from public.recruits where id = p_id and requested_by = v) then
    raise exception '自分が出した募集です' using errcode = '22023';
  end if;
  if p_ok then
    insert into public.recruit_applies (recruit_id, teacher_id) values (p_id, v) on conflict do nothing;
  else
    delete from public.recruit_applies where recruit_id = p_id and teacher_id = v;
  end if;
end;
$$;

-- 運営の一覧：だれが出した募集か（requested_by）も返す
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
      'requested_by', r.requested_by,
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

revoke execute on function public.recruit_request(text, uuid, text), public.recruit_withdraw(text, uuid) from public;
grant execute on function public.recruit_request(text, uuid, text), public.recruit_withdraw(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
