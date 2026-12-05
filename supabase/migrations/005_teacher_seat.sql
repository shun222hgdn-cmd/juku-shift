-- 005: 講師ごとの座番（座席表PDFに載せる。空欄可）
alter table public.teachers add column if not exists seat text not null default '';
alter table public.teachers drop constraint if exists teachers_seat_check;
alter table public.teachers add constraint teachers_seat_check check (char_length(seat) <= 6);
