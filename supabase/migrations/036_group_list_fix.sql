-- 036: group_list の「teacher_id があいまい」を直す（戻り値の列名と group_reads の列名がぶつかっていた）
create or replace function public.group_list(p_token text, p_mark_read boolean default false)
returns table (id uuid, teacher_id uuid, sender text, body text, created_at timestamptz, unsent boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v uuid := public.chat_require(p_token);
begin
  if p_mark_read then
    insert into private.group_reads as r (teacher_id, read_at) values (v, now())
    on conflict on constraint group_reads_pkey do update set read_at = excluded.read_at;
  end if;
  return query
    select m.id, m.teacher_id, t.name, m.body, m.created_at, m.unsent
    from public.group_messages m join public.teachers t on t.id = m.teacher_id
    where m.created_at >= now() - interval '1 month'
    order by m.created_at;
end;
$$;
