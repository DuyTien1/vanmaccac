-- Vân Mặc Các — Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Chạy toàn bộ file này trong Supabase Dashboard -> SQL Editor -> New Query
-- Hỗ trợ đồng bộ không cần đăng nhập Supabase Auth (Workspace UUID mặc định: 00000000-0000-0000-0000-000000000000)
-- Nếu bạn muốn khóa hoàn toàn quyền ghi anon từ trình duyệt, hãy cấu hình DATABASE_URL (Connection String) hoặc SUPABASE_SERVICE_ROLE_KEY trên server.

-- 1. Bảng Truyện (Novels)
create table if not exists public.novels (
  id text not null,
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
  title text not null,
  chinese_title text not null default '',
  author text not null default '',
  realm_tag text not null default 'Tiên Hiệp',
  synopsis text not null default '',
  cover_image text,
  cover_width integer,
  cover_height integer,
  novel_slug text,
  source_url text,
  source_table text not null default 'manual',
  is_published boolean not null default true,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, id)
);

alter table public.novels drop constraint if exists novels_user_id_fkey;
alter table public.novels alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;
alter table public.novels add column if not exists cover_width integer;
alter table public.novels add column if not exists cover_height integer;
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
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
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

alter table public.chapters drop constraint if exists chapters_user_id_fkey;
alter table public.chapters alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;
alter table public.chapters add column if not exists novel_slug text;
alter table public.chapters add column if not exists chapter_index integer;
alter table public.chapters add column if not exists raw_chapter_id bigint;
alter table public.chapters add column if not exists source_url text;

create index if not exists idx_chapters_novel_order
  on public.chapters (user_id, novel_id, number);

create index if not exists idx_chapters_raw_link
  on public.chapters (raw_chapter_id)
  where raw_chapter_id is not null;

-- 3. Bảng Thư Viện Ảnh Truyện (Novel Media Gallery)
create table if not exists public.novel_media (
  id text not null,
  novel_id text not null,
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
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

alter table public.novel_media drop constraint if exists novel_media_user_id_fkey;
alter table public.novel_media alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;

-- 4. Bảng Từ Điển Thuật Ngữ (Dùng chung & Riêng theo truyện)
create table if not exists public.glossary_entries (
  id text not null,
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
  novel_id text,
  hanzi text not null,
  vietnamese text not null,
  category text not null default 'Khác',
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, id)
);

alter table public.glossary_entries drop constraint if exists glossary_entries_user_id_fkey;
alter table public.glossary_entries alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;

create unique index if not exists idx_glossary_unique_scope
  on public.glossary_entries (user_id, coalesce(novel_id, ''), hanzi);

-- 5. Bảng Cấu Hình Văn Phong Từng Truyện (Novel Translation Profiles)
create table if not exists public.novel_profiles (
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
  novel_id text not null,
  profile jsonb not null default '{}'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id),
  constraint fk_profiles_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

alter table public.novel_profiles drop constraint if exists novel_profiles_user_id_fkey;
alter table public.novel_profiles alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;

-- 6. Bảng Tiến Độ Đọc & Đánh Dấu Chương (Reading Progress & Bookmarks)
create table if not exists public.reading_progress (
  user_id uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
  novel_id text not null,
  progress jsonb not null default '{}'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  primary key (user_id, novel_id),
  constraint fk_progress_novel
    foreign key (user_id, novel_id)
    references public.novels(user_id, id)
    on delete cascade
);

alter table public.reading_progress drop constraint if exists reading_progress_user_id_fkey;
alter table public.reading_progress alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;

-- 7. Bảng Tùy Chọn Giao Diện & Checkpoint Dịch Hàng Loạt
create table if not exists public.user_preferences (
  user_id uuid primary key default '00000000-0000-0000-0000-000000000000'::uuid,
  reader_settings jsonb,
  batch_checkpoint jsonb,
  is_dark boolean not null default false,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

alter table public.user_preferences drop constraint if exists user_preferences_user_id_fkey;
alter table public.user_preferences alter column user_id set default '00000000-0000-0000-0000-000000000000'::uuid;

-- 8. Kho API Key Mã Hóa (Chỉ Server với Service Role Key mới được phép đọc/ghi)
create table if not exists public.ai_provider_keys (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('gemini', 'xingchi')),
  label text not null default '',
  masked text not null,
  encrypted_key text not null,
  key_fingerprint text not null,
  status text not null default 'ready' check (status in ('active', 'ready', 'quota_exhausted', 'invalid')),
  usage_count integer not null default 0,
  last_error text,
  last_used_at bigint,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create unique index if not exists idx_ai_provider_keys_fingerprint
  on public.ai_provider_keys (provider, key_fingerprint);

create index if not exists idx_ai_provider_keys_provider_status
  on public.ai_provider_keys (provider, status, created_at);

-- 9. Cấu Hình Model & Provider Toàn Website (Không chứa Secret Key)
create table if not exists public.ai_settings (
  id text primary key default 'default',
  active_provider text not null default 'gemini' check (active_provider in ('gemini', 'xingchi')),
  auto_fallback boolean not null default true,
  primary_slot jsonb not null default '{"provider":"gemini","model":"gemini-4-hydrogen"}'::jsonb,
  secondary_slot jsonb default '{"provider":"gemini","model":"gemini-3.5-flash-lite"}'::jsonb,
  gemini_model text not null default 'gemini-4-hydrogen',
  xingchi_config jsonb not null default '{}'::jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- ============================================================
-- Bật Row Level Security (RLS) cho tất cả bảng
-- ============================================================
alter table public.novels enable row level security;
alter table public.chapters enable row level security;
alter table public.novel_media enable row level security;
alter table public.glossary_entries enable row level security;
alter table public.novel_profiles enable row level security;
alter table public.reading_progress enable row level security;
alter table public.user_preferences enable row level security;
-- Lưu ý bảo mật: Hai bảng dưới bật RLS và KHÔNG tạo policy public/anon/authenticated
-- để khóa hoàn toàn mọi truy vấn trực tiếp từ trình duyệt.
alter table public.ai_provider_keys enable row level security;
alter table public.ai_settings enable row level security;

-- Workspace dùng chung (00000000-0000-0000-0000-000000000000) cho phép đồng bộ không cần đăng nhập Supabase Auth
drop policy if exists "novels_owner_all" on public.novels;
create policy "novels_owner_all"
  on public.novels for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

drop policy if exists "novels_public_read" on public.novels;
create policy "novels_public_read"
  on public.novels for select
  using (is_published = true);

drop policy if exists "chapters_owner_all" on public.chapters;
create policy "chapters_owner_all"
  on public.chapters for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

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

drop policy if exists "novel_media_owner_all" on public.novel_media;
create policy "novel_media_owner_all"
  on public.novel_media for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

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

drop policy if exists "glossary_owner_all" on public.glossary_entries;
create policy "glossary_owner_all"
  on public.glossary_entries for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

drop policy if exists "profiles_owner_all" on public.novel_profiles;
create policy "profiles_owner_all"
  on public.novel_profiles for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

drop policy if exists "progress_owner_all" on public.reading_progress;
create policy "progress_owner_all"
  on public.reading_progress for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

drop policy if exists "preferences_owner_all" on public.user_preferences;
create policy "preferences_owner_all"
  on public.user_preferences for all
  using (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid)
  with check (auth.uid() = user_id or user_id = '00000000-0000-0000-0000-000000000000'::uuid);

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
    and (
      auth.uid()::text = (storage.foldername(name))[1]
      or (storage.foldername(name))[1] = '00000000-0000-0000-0000-000000000000'
    )
  );

drop policy if exists "covers_owner_update" on storage.objects;
create policy "covers_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'novel-covers'
    and (
      auth.uid()::text = (storage.foldername(name))[1]
      or (storage.foldername(name))[1] = '00000000-0000-0000-0000-000000000000'
    )
  );

drop policy if exists "covers_owner_delete" on storage.objects;
create policy "covers_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'novel-covers'
    and (
      auth.uid()::text = (storage.foldername(name))[1]
      or (storage.foldername(name))[1] = '00000000-0000-0000-0000-000000000000'
    )
  );

-- ============================================================
-- Cấp quyền PostgREST & khóa cứng 2 bảng API Key
-- ============================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete
  on public.novels,
     public.novel_media,
     public.chapters,
     public.glossary_entries,
     public.novel_profiles,
     public.reading_progress,
     public.user_preferences
  to anon, authenticated;

revoke all on public.ai_provider_keys, public.ai_settings from anon, authenticated;

grant usage on schema public to service_role;
grant select, insert, update, delete
  on public.novels,
     public.novel_media,
     public.chapters,
     public.glossary_entries,
     public.novel_profiles,
     public.reading_progress,
     public.user_preferences,
     public.ai_provider_keys,
     public.ai_settings
  to service_role;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';

