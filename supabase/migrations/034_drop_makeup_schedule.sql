-- 034: 032 で足した振替の日時（to_date / to_period）は画面から使わなくなったので削除する
do $$
begin
  if exists (select 1 from public.makeups where to_date is not null or to_period is not null) then
    raise exception '振替の日時が入っている行があるため削除を中止しました';
  end if;
end $$;
alter table public.makeups drop column if exists to_date;
alter table public.makeups drop column if exists to_period;
