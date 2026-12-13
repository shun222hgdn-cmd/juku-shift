-- 030: 運営が「固定で入れる曜日・時限」に講師を追加できるようにする
alter table public.teacher_fixed add column if not exists by_admin boolean not null default false;

-- 運営が講師を追加（そのまま採用済み）。すぐ先の週に入れる
create or replace function public.teacher_fixed_add(p_teacher uuid, p_dow int, p_period int) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  if not exists (select 1 from public.teachers where id = p_teacher and active) then
    raise exception 'この講師は在籍していません' using errcode = '22023';
  end if;
  insert into public.teacher_fixed (teacher_id, dow, period, adopted, by_admin)
  values (p_teacher, p_dow, p_period, true, true)
  on conflict (teacher_id, dow, period) do update set adopted = true;
  return private.apply_teacher_fixed(p_teacher);
end;
$$;

-- 採用する／やめる。運営が追加した枠は、やめたら枠ごと消す
create or replace function public.teacher_fixed_adopt(p_teacher uuid, p_dow int, p_period int, p_adopt boolean) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  update public.teacher_fixed set adopted = p_adopt where teacher_id = p_teacher and dow = p_dow and period = p_period;
  if not found then raise exception 'この枠はもう講師が外しています' using errcode = '22023'; end if;
  if p_adopt then
    return private.apply_teacher_fixed(p_teacher);
  end if;
  perform private.drop_fixed_lessons(p_teacher, p_dow, p_period);
  delete from public.teacher_fixed where teacher_id = p_teacher and dow = p_dow and period = p_period and by_admin;
  return 0;
end;
$$;

create or replace function public.teacher_fixed_all() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('teacher_id', teacher_id, 'dow', dow, 'period', period, 'adopted', adopted, 'by_admin', by_admin) order by dow, period)
    from public.teacher_fixed), '[]'::jsonb);
end;
$$;

revoke execute on function public.teacher_fixed_add(uuid, int, int) from public;
grant execute on function public.teacher_fixed_add(uuid, int, int) to authenticated;
