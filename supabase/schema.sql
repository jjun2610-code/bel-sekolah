-- =====================================================================
--  Bel Sekolah Otomatis - skema Supabase
--  Jalankan seluruh file ini di Supabase -> SQL Editor -> New query.
--  Aman dijalankan ulang (idempotent).
--
--  Semua tabel memakai RLS TANPA policy: tidak ada akses langsung dari
--  browser/anon key. Hanya API Vercel (service role) yang bisa membaca
--  dan menulis. Itu disengaja.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Konfigurasi global (1 baris). `version` naik otomatis setiap ada
--    perubahan yang harus diketahui perangkat (jadwal, audio, profil).
-- ---------------------------------------------------------------------
create table if not exists public.bell_config (
  id            int primary key default 1 check (id = 1),
  version       bigint      not null default 1,
  -- hari (0=Minggu ... 6=Sabtu) -> profil
  profile_map   jsonb       not null default '{"0":"libur","1":"reguler","2":"reguler","3":"reguler","4":"reguler","5":"jumat","6":"reguler"}',
  -- tanggal WIB "YYYY-MM-DD" -> profil (menimpa profile_map pada tanggal itu)
  overrides     jsonb       not null default '{}',
  settings      jsonb       not null default '{"volume":80}',
  admin_seen_at timestamptz,
  updated_at    timestamptz not null default now()
);
insert into public.bell_config (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Pustaka audio (metadata; file ada di Storage bucket "audio")
-- ---------------------------------------------------------------------
create table if not exists public.audio_library (
  id           uuid primary key default gen_random_uuid(),
  track_no     int unique check (track_no between 1 and 99),   -- null selama belum siap
  name         text        not null check (char_length(name) between 1 and 60),
  file_name    text        not null,
  ext          text        not null check (ext in ('mp3', 'wav')),
  storage_path text        not null,
  size_bytes   bigint      not null check (size_bytes > 0),
  sha256       text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  duration_sec numeric(8,2),
  ready        boolean     not null default false,              -- true setelah upload dikonfirmasi
  replaces     uuid,                                            -- diisi saat "ganti file"
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. Jadwal bel per profil
-- ---------------------------------------------------------------------
create table if not exists public.bell_schedule (
  id           uuid primary key default gen_random_uuid(),
  profile      text     not null check (profile in ('reguler', 'jumat', 'ujian', 'libur')),
  label        text     not null default '' check (char_length(label) <= 40),
  time_hhmm    text     not null check (time_hhmm ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  days         smallint[] not null default '{1,2,3,4,5,6}'
                 check (cardinality(days) > 0 and days <@ array[0,1,2,3,4,5,6]::smallint[]),
  enabled      boolean  not null default true,
  audio_id     uuid references public.audio_library (id) on delete set null,  -- null = nada bawaan
  duration_sec int      not null default 10 check (duration_sec between 0 and 600), -- 0 = putar 1x sampai selesai
  created_at   timestamptz not null default now()
);
create index if not exists bell_schedule_profile_time_idx on public.bell_schedule (profile, time_hhmm);

-- ---------------------------------------------------------------------
-- 4. Perintah manual (command_id unik -> tidak dieksekusi dua kali)
-- ---------------------------------------------------------------------
create table if not exists public.manual_command (
  command_id   uuid primary key default gen_random_uuid(),
  device_id    text        not null default 'bel-utama',
  type         text        not null check (type in ('ring', 'stop')),
  audio_id     uuid references public.audio_library (id) on delete set null,
  duration_sec int         not null default 10 check (duration_sec between 0 and 600),
  status       text        not null default 'pending'
                 check (status in ('pending', 'received', 'done', 'failed', 'expired', 'ignored')),
  message      text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default (now() + interval '60 seconds'),
  acked_at     timestamptz
);
create index if not exists manual_command_pending_idx on public.manual_command (device_id, status, created_at);

-- ---------------------------------------------------------------------
-- 5. Status sinkronisasi audio per perangkat
-- ---------------------------------------------------------------------
create table if not exists public.device_audio (
  device_id  text not null,
  audio_id   uuid not null references public.audio_library (id) on delete cascade,
  status     text not null check (status in ('pending', 'downloading', 'stored', 'failed')),
  progress   int  not null default 0 check (progress between 0 and 100),
  error      text,
  updated_at timestamptz not null default now(),
  primary key (device_id, audio_id)
);

-- ---------------------------------------------------------------------
-- 6. Status perangkat (heartbeat)
-- ---------------------------------------------------------------------
create table if not exists public.device_status (
  device_id       text primary key,
  last_seen       timestamptz,
  ip              text,
  ssid            text,
  rssi            int,
  fw              text,
  uptime_s        bigint,
  device_epoch    bigint,
  time_synced     boolean not null default false,
  time_source     text,
  storage_kind    text,          -- 'sd' | 'littlefs'
  storage_total   bigint,
  storage_used    bigint,
  playing         boolean not null default false,
  playing_label   text,
  config_version  bigint not null default 0,
  last_config_at  timestamptz,
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 7. Riwayat bel
-- ---------------------------------------------------------------------
create table if not exists public.bell_log (
  id        bigint generated always as identity primary key,
  ts        timestamptz not null default now(),
  device_id text,
  source    text not null default 'system' check (source in ('schedule', 'manual', 'system', 'audio')),
  event     text not null,
  message   text,
  ref       text
);
create index if not exists bell_log_ts_idx on public.bell_log (ts desc);

-- ---------------------------------------------------------------------
-- 8. Pembatas percobaan login (anti tebak PIN)
-- ---------------------------------------------------------------------
create table if not exists public.login_attempts (
  ip           text primary key,
  fails        int         not null default 0,
  first_at     timestamptz not null default now(),
  locked_until timestamptz
);

-- ---------------------------------------------------------------------
-- 9. Versi konfigurasi otomatis
-- ---------------------------------------------------------------------
create or replace function public.bump_config_version()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.bell_config set version = version + 1, updated_at = now() where id = 1;
  return null;
end $$;

create or replace function public.bell_config_before_update()
returns trigger language plpgsql as $$
begin
  -- hanya perubahan jadwal/profil/pengaturan yang menaikkan versi
  -- (admin_seen_at dan bump manual tidak)
  if new.version = old.version
     and (new.profile_map, new.overrides, new.settings)
         is distinct from (old.profile_map, old.overrides, old.settings) then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists trg_config_before_update on public.bell_config;
create trigger trg_config_before_update before update on public.bell_config
  for each row execute function public.bell_config_before_update();

drop trigger if exists trg_schedule_bump on public.bell_schedule;
create trigger trg_schedule_bump after insert or update or delete on public.bell_schedule
  for each statement execute function public.bump_config_version();

-- audio: hanya baris yang "ready" yang terlihat oleh perangkat
drop trigger if exists trg_audio_bump_ins on public.audio_library;
create trigger trg_audio_bump_ins after insert on public.audio_library
  for each row when (new.ready) execute function public.bump_config_version();

drop trigger if exists trg_audio_bump_upd on public.audio_library;
create trigger trg_audio_bump_upd after update on public.audio_library
  for each row when (old.* is distinct from new.* and (old.ready or new.ready))
  execute function public.bump_config_version();

drop trigger if exists trg_audio_bump_del on public.audio_library;
create trigger trg_audio_bump_del after delete on public.audio_library
  for each row when (old.ready) execute function public.bump_config_version();

-- ---------------------------------------------------------------------
-- 10. RLS: aktif, tanpa policy => hanya service role (API Vercel)
-- ---------------------------------------------------------------------
alter table public.bell_config    enable row level security;
alter table public.audio_library  enable row level security;
alter table public.bell_schedule  enable row level security;
alter table public.manual_command enable row level security;
alter table public.device_audio   enable row level security;
alter table public.device_status  enable row level security;
alter table public.bell_log       enable row level security;
alter table public.login_attempts enable row level security;

-- ---------------------------------------------------------------------
-- 11. Storage bucket privat untuk file audio (maks 15 MB per file)
--     Browser mengunggah lewat signed upload URL; ESP32 mengunduh lewat
--     signed download URL yang dibuat API.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('audio', 'audio', false, 15728640)
on conflict (id) do update set public = false, file_size_limit = 15728640;
