-- 037: group_unread が「読み取り専用」で token の最終利用日時を更新できず失敗していたのを直す（chat_unread と同じ書き方にする）
create or replace function public.group_unread(p_token text) returns int
language plpgsql security definer set search_path = '' as $$
declare v uuid := public.chat_teacher_of(p_token);
begin
  if v is null then return 0; end if;
  return (select count(*)::int from public.group_messages m
    where m.teacher_id <> v and not m.unsent
      and m.created_at >= now() - interval '1 month'
      and m.created_at > coalesce((select r.read_at from private.group_reads r where r.teacher_id = v), '-infinity'::timestamptz));
end;
$$;
