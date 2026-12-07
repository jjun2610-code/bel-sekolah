-- Suara contoh (milik platform, disimpan SEKALI, dipakai semua sekolah) + kuota penyimpanan per sekolah
create table if not exists public.shared_audio (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 60),
  file_name    text not null,
  ext          text not null check (ext in ('mp3', 'wav')),
  storage_path text not null,
  size_bytes   bigint not null check (size_bytes > 0),
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  duration_sec numeric(8,2),
  ready        boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Baris pustaka sekolah yang berasal dari suara contoh menunjuk file yang sama (tanpa menyalin file).
alter table public.audio_library add column if not exists shared_id uuid references public.shared_audio(id) on delete cascade;
create unique index if not exists audio_library_school_shared_uq on public.audio_library (school_id, shared_id) where shared_id is not null;

alter table public.schools add column if not exists audio_quota_mb int not null default 50 check (audio_quota_mb between 1 and 2000);

alter table public.shared_audio enable row level security;
alter table public.shared_audio force row level security;
drop policy if exists shared_audio_read on public.shared_audio;
create policy shared_audio_read on public.shared_audio for select to authenticated using (ready);  -- contoh memang boleh dilihat semua sekolah
revoke all on public.shared_audio from anon, authenticated;
grant select (id, name, ext, size_bytes, duration_sec, ready) on public.shared_audio to authenticated;
grant select (audio_quota_mb) on public.schools to authenticated;
