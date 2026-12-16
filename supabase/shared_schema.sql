-- ============================================================================
-- Vân Mặc Các × Shared Database Schema (PostgreSQL / Supabase)
-- Tương thích 100% với 11 bảng hiện có của Website nguồn (`app_*` & `chapter_raw`)
-- KHÔNG xóa, sửa đổi hay làm gián đoạn bất kỳ bảng `app_*` hoặc `chapter_raw` nào.
-- Chạy toàn bộ file này trong Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

-- 1. Tối ưu chỉ mục tra cứu trên bảng nguồn `chapter_raw` (an toàn, chỉ thêm index nếu chưa có)
create index if not exists idx_chapter_raw_slug_index
  on public.chapter_raw (novel_slug, chapter_index);

-- 2. View tổng hợp đầu truyện từ `chapter_raw` (đọc nhanh danh sách truyện mà không tải nặng content_zh)
create or replace view public.chapter_raw_novels
  with (security_invoker = true) as
select
  cr.novel_slug,
  count(*)::integer as chapter_count,
  min(cr.chapter_index)::integer as min_chapter_index,
  max(cr.chapter_index)::integer as max_chapter_index,
  coalesce(sum(coalesce(cr.word_count, char_length(cr.content_zh))), 0)::bigint as total_words,
  (array_agg(cr.title_zh order by cr.chapter_index asc) filter (where coalesce(cr.title_zh, '') <> ''))[1] as first_title_zh,
  (array_agg(cr.source_url order by cr.chapter_index asc) filter (where coalesce(cr.source_url, '') <> ''))[1] as sample_source_url,
  max(coalesce(cr.updated_at, cr.created_at)) as last_updated_at
from public.chapter_raw cr
where coalesce(cr.novel_slug, '') <> ''
group by cr.novel_slug;

grant select on public.chapter_raw_novels to anon, authenticated;

-- 3. Bảng Truyện đã biên tập / dịch (Vân Mặc Các)
create table if not exists public.novels (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  chinese_title text not null default '',
  author text not null default '',
  realm_tag text not null default 'Tiên Hiệp',
  synopsis text not null default '',
  cover_image text,
  novel_slug text,
  source_url text,
  source_table text not null default 'manual',
  is_published boolean not null default true,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, id)
);

-- Nâng cấp cột cầu nối nếu bảng `novels` đã tồn tại từ bản schema cũ
alter table public.novels add column if not exists novel_slug text;
alter table public.novels add column if not exists source_url text;
alter table public.novels add column if not exists source_table text not null default 'manual';
alter table public.novels add column if not exists is_published boolean not null default true;
alter table public.novels add column if not exists cover_width integer;
alter table public.novels add column if not exists cover_height integer;

create index if not exists idx_novels_slug
  on public.novels (novel_slug)
  where novel_slug is not null;

create index if not exists idx_novels_published
  on public.novels (is_published, updated_at desc);

-- 3b. Bảng Thư Viện Ảnh Truyện (hỗ trợ nhiều ảnh ngang/dọc & album minh họa cho mỗi truyện)
create table if not exists public.novel_media (
  id text not null,
  novel_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  image_url text not null,
  width integer,
  height integer,
  caption text not null default '',
  is_cover boolean not null default false,
  sort_order integer not null default 0,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id, id),
  constraint fk_novel_media_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

create index if not exists idx_novel_media_order
  on public.novel_media (user_id, novel_id, sort_order);

-- 4. Bảng Chương Truyện & Bản Dịch (liên kết trực tiếp tới `chapter_raw` qua `raw_chapter_id` hoặc `(novel_slug, chapter_index)`)
create table if not exists public.chapters (
  id text not null,
  novel_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  number integer not null default 1,
  title text not null,
  raw_text text not null default '',
  translated_text text not null default '',
  novel_slug text,
  chapter_index integer,
  raw_chapter_id bigint,
  source_url text,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id, id),
  constraint fk_chapters_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

alter table public.chapters add column if not exists novel_slug text;
alter table public.chapters add column if not exists chapter_index integer;
alter table public.chapters add column if not exists raw_chapter_id bigint;
alter table public.chapters add column if not exists source_url text;

create index if not exists idx_chapters_novel_order
  on public.chapters (user_id, novel_id, number);

create index if not exists idx_chapters_raw_link
  on public.chapters (raw_chapter_id)
  where raw_chapter_id is not null;

create index if not exists idx_chapters_slug_index
  on public.chapters (novel_slug, chapter_index)
  where novel_slug is not null;

-- 5. Bảng Từ Điển Thuật Ngữ (Dùng chung & Riêng theo truyện)
create table if not exists public.glossary_entries (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  novel_id text,
  hanzi text not null,
  vietnamese text not null,
  category text not null default 'Khác',
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, id)
);

create unique index if not exists idx_glossary_unique_scope
  on public.glossary_entries (user_id, coalesce(novel_id, ''), hanzi);

-- 6. Bảng Cấu Hình Văn Phong Từng Truyện (Novel Translation Profiles)
create table if not exists public.novel_profiles (
  user_id uuid not null references auth.users(id) on delete cascade,
  novel_id text not null,
  profile jsonb not null default '{}'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id),
  constraint fk_profiles_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

-- 7. Bảng Tiến Độ Đọc & Đánh Dấu Chương (Reading Progress & Bookmarks)
create table if not exists public.reading_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  novel_id text not null,
  progress jsonb not null default '{}'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id),
  constraint fk_progress_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

-- 8. Bảng Tùy Chọn Giao Diện & Checkpoint Dịch Hàng Loạt
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reader_settings jsonb,
  batch_checkpoint jsonb,
  is_dark boolean not null default false,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- ============================================================================
-- 9. View Hợp Nhất Song Ngữ Cho Cả 2 Website (`public.shared_novel_chapters`)
-- Website nguồn (`chapter_raw`) có thể đọc trực tiếp bản dịch tiếng Việt đã công bố từ Vân Mặc Các.
-- ============================================================================
create or replace view public.shared_novel_chapters
  with (security_invoker = true) as
select distinct on (cr.id)
  cr.id as raw_id,
  cr.novel_slug,
  cr.chapter_index,
  cr.title_zh,
  cr.content_zh,
  cr.source_url,
  cr.word_count,
  n.id as novel_id,
  n.title as novel_title_vi,
  n.author,
  n.realm_tag,
  c.id as chapter_id,
  c.title as chapter_title_vi,
  c.translated_text,
  coalesce(length(trim(c.translated_text)) > 0, false) as is_translated,
  c.updated_at as translation_updated_at
from public.chapter_raw cr
left join public.chapters c
  on (
    c.raw_chapter_id = cr.id
    or (
      c.novel_slug = cr.novel_slug
      and coalesce(c.chapter_index, c.number) = cr.chapter_index
    )
  )
left join public.novels n
  on n.user_id = c.user_id
  and n.id = c.novel_id
  and n.is_published = true
order by cr.id, (n.id is not null) desc, c.updated_at desc nulls last;

grant select on public.shared_novel_chapters to anon, authenticated;

-- ============================================================================
-- 10. Row Level Security (RLS) cho các bảng của Vân Mặc Các
-- (Giữ nguyên toàn bộ chính sách của các bảng `app_*` và `chapter_raw` hiện có)
-- ============================================================================
alter table public.novels enable row level security;
alter table public.chapters enable row level security;
alter table public.glossary_entries enable row level security;
alter table public.novel_profiles enable row level security;
alter table public.reading_progress enable row level security;
alter table public.user_preferences enable row level security;
alter table public.novel_media enable row level security;

-- Chủ sở hữu toàn quyền đọc/ghi dữ liệu của mình
drop policy if exists "novels_owner_all" on public.novels;
create policy "novels_owner_all"
  on public.novels for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Khách đọc & Website #1 có thể đọc truyện đã công bố (is_published = true)
drop policy if exists "novels_public_read" on public.novels;
create policy "novels_public_read"
  on public.novels for select
  using (is_published = true);

drop policy if exists "novel_media_owner_all" on public.novel_media;
create policy "novel_media_owner_all"
  on public.novel_media for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "novel_media_public_read" on public.novel_media;
create policy "novel_media_public_read"
  on public.novel_media for select
  using (
    exists (
      select 1
      from public.novels n
      where n.user_id = novel_media.user_id
        and n.id = novel_media.novel_id
        and n.is_published = true
    )
  );

drop policy if exists "chapters_owner_all" on public.chapters;
create policy "chapters_owner_all"
  on public.chapters for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "chapters_public_read" on public.chapters;
create policy "chapters_public_read"
  on public.chapters for select
  using (
    exists (
      select 1
      from public.novels n
      where n.user_id = chapters.user_id
        and n.id = chapters.novel_id
        and n.is_published = true
    )
  );

drop policy if exists "glossary_owner_all" on public.glossary_entries;
create policy "glossary_owner_all"
  on public.glossary_entries for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "profiles_owner_all" on public.novel_profiles;
create policy "profiles_owner_all"
  on public.novel_profiles for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "progress_owner_all" on public.reading_progress;
create policy "progress_owner_all"
  on public.reading_progress for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "preferences_owner_all" on public.user_preferences;
create policy "preferences_owner_all"
  on public.user_preferences for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- 11. Bucket lưu ảnh bìa truyện trên Supabase Storage
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('novel-covers', 'novel-covers', true)
on conflict (id) do nothing;

drop policy if exists "covers_public_read" on storage.objects;
create policy "covers_public_read"
  on storage.objects for select
  using (bucket_id = 'novel-covers');

drop policy if exists "covers_owner_write" on storage.objects;
create policy "covers_owner_write"
  on storage.objects for insert
  with check (
    bucket_id = 'novel-covers'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "covers_owner_update" on storage.objects;
create policy "covers_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'novel-covers'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "covers_owner_delete" on storage.objects;
create policy "covers_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'novel-covers'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- ============================================================================
-- 12. Cấp quyền đọc/ghi qua PostgREST (bảo vệ bởi các RLS policies ở mục 10)
-- ============================================================================
grant usage on schema public to anon, authenticated;
grant select on public.novels, public.novel_media, public.chapters to anon;
grant select, insert, update, delete
  on public.novels,
     public.novel_media,
     public.chapters,
     public.glossary_entries,
     public.novel_profiles,
     public.reading_progress,
     public.user_preferences
  to authenticated;

notify pgrst, 'reload schema';
