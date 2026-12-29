-- 044: 運営の勤怠表で使う時給（1コマあたり）
--   ・運営だけが見る・変える。講師の画面からは読めない（講師が自分の端末に入れるコマ給とも無関係）
--   ・入れた月から先に使う。前の月の計算は変わらない（month 以前で一番新しいものが、その月の時給）
--   ・yen が null の行は「この月から未設定」

create table if not exists private.pay_rates (
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  yen integer check (yen between 0 and 100000),
  updated_at timestamptz not null default now(),
  primary key (teacher_id, month)
);
revoke all on private.pay_rates from public, anon, authenticated;

create or replace function public.admin_pay_rates(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(r.teacher_id, r.yen) from (
    select distinct on (teacher_id) teacher_id, yen from private.pay_rates
    where month <= p_month order by teacher_id, month desc) r where r.yen is not null), '{}'::jsonb);
end;
$$;
revoke execute on function public.admin_pay_rates(date) from public, anon;
grant execute on function public.admin_pay_rates(date) to authenticated;

create or replace function public.admin_set_pay_rate(p_teacher uuid, p_month date, p_yen integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception '権限がありません' using errcode = '42501'; end if;
  if p_yen not between 0 and 100000 then raise exception '時給は0〜100000円で入れてください' using errcode = '22023'; end if;
  insert into private.pay_rates (teacher_id, month, yen) values (p_teacher, date_trunc('month', p_month)::date, p_yen)
  on conflict (teacher_id, month) do update set yen = excluded.yen, updated_at = now();
end;
$$;
revoke execute on function public.admin_set_pay_rate(uuid, date, integer) from public, anon;
grant execute on function public.admin_set_pay_rate(uuid, date, integer) to authenticated;
