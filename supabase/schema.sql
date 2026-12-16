-- Vân Mặc Các — Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Chạy toàn bộ file này trong Supabase Dashboard -> SQL Editor -> New Query

-- 1. Bảng Truyện (Novels)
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

alter table public.novels add column if not exists novel_slug text;
alter table public.novels add column if not exists source_url text;
alter table public.novels add column if not exists source_table text not null default 'manual';
alter table public.novels add column if not exists is_published boolean not null default true;

create index if not exists idx_novels_slug
  on public.novels (novel_slug)
  where novel_slug is not null;

-- 2. Bảng Chương Truyện (Chapters)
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

-- 3. Bảng Từ Điển Thuật Ngữ (Dùng chung & Riêng theo truyện)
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

-- 4. Bảng Cấu Hình Văn Phong Từng Truyện (Novel Translation Profiles)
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

-- 5. Bảng Tiến Độ Đọc & Đánh Dấu Chương (Reading Progress & Bookmarks)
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

-- 6. Bảng Tùy Chọn Giao Diện & Checkpoint Dịch Hàng Loạt
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reader_settings jsonb,
  batch_checkpoint jsonb,
  is_dark boolean not null default false,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- ============================================================
-- Bật Row Level Security (RLS) cho tất cả bảng
-- ============================================================
alter table public.novels enable row level security;
alter table public.chapters enable row level security;
alter table public.glossary_entries enable row level security;
alter table public.novel_profiles enable row level security;
alter table public.reading_progress enable row level security;
alter table public.user_preferences enable row level security;

drop policy if exists "novels_owner_all" on public.novels;
create policy "novels_owner_all"
  on public.novels for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "novels_public_read" on public.novels;
create policy "novels_public_read"
  on public.novels for select
  using (is_published = true);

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

-- ============================================================
-- (Tùy chọn) Bucket lưu ảnh bìa truyện trên Supabase Storage
-- ============================================================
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
