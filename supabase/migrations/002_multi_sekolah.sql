-- =====================================================================
--  Bel Sekolah - Multi-sekolah (tenant) + RLS
--  Jalankan SETELAH schema.sql. Aman diulang (idempotent).
--  Data lama otomatis menjadi milik sekolah "sekolah-utama".
-- =====================================================================
create extension if not exists pgcrypto;

-- 1. Sekolah ------------------------------------------------------------
create table if not exists public.schools (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name            text not null check (char_length(name) between 2 and 80),
  city            text not null default '' check (char_length(city) <= 60),
  pin_hash        text,                      -- null = pakai ADMIN_PIN (hanya sekolah utama)
  device_key_hash text unique,               -- sha256 kunci perangkat ESP32 sekolah ini
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

insert into public.schools (id, slug, name)
values ('00000000-0000-0000-0000-000000000001', 'sekolah-utama', 'Sekolah Saya')
on conflict (id) do nothing;

-- Rahasia platform (mis. kunci tanda tangan APK). Tanpa policy = hanya service role.
create table if not exists public.app_secrets (
  name       text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Kolom school_id di semua tabel data --------------------------------
do $$
declare t text;
begin
  foreach t in array array['bell_config','audio_library','bell_schedule','manual_command','device_audio','device_status','bell_log']
  loop
    execute format('alter table public.%I add column if not exists school_id uuid references public.schools(id) on delete cascade', t);
    execute format('update public.%I set school_id = %L where school_id is null', t, '00000000-0000-0000-0000-000000000001');
    execute format('alter table public.%I alter column school_id set not null', t);
  end loop;
end $$;

-- 3. Kunci & relasi per sekolah -----------------------------------------
-- bell_config: 1 baris per sekolah
alter table public.bell_config drop constraint if exists bell_config_id_check;
alter table public.bell_config drop constraint if exists bell_config_pkey;
alter table public.bell_config drop column if exists id;
alter table public.bell_config add primary key (school_id);

-- audio_library
alter table public.audio_library drop constraint if exists audio_library_track_no_key;
create unique index if not exists audio_library_school_track_uq on public.audio_library (school_id, track_no);
create unique index if not exists audio_library_school_id_uq on public.audio_library (school_id, id);

-- Relasi komposit: jadwal/perintah/status audio tidak mungkin menunjuk audio sekolah lain
alter table public.bell_schedule drop constraint if exists bell_schedule_audio_id_fkey;
alter table public.bell_schedule drop constraint if exists bell_schedule_audio_fk;
alter table public.bell_schedule add constraint bell_schedule_audio_fk
  foreign key (school_id, audio_id) references public.audio_library (school_id, id) on delete set null (audio_id);

alter table public.manual_command drop constraint if exists manual_command_audio_id_fkey;
alter table public.manual_command drop constraint if exists manual_command_audio_fk;
alter table public.manual_command add constraint manual_command_audio_fk
  foreign key (school_id, audio_id) references public.audio_library (school_id, id) on delete set null (audio_id);

alter table public.device_audio drop constraint if exists device_audio_audio_id_fkey;
alter table public.device_audio drop constraint if exists device_audio_audio_fk;
alter table public.device_audio drop constraint if exists device_audio_pkey;
alter table public.device_audio add primary key (school_id, device_id, audio_id);
alter table public.device_audio add constraint device_audio_audio_fk
  foreign key (school_id, audio_id) references public.audio_library (school_id, id) on delete cascade;

alter table public.device_status drop constraint if exists device_status_pkey;
alter table public.device_status add primary key (school_id, device_id);

drop index if exists public.manual_command_pending_idx;
create index if not exists manual_command_pending_idx on public.manual_command (school_id, device_id, status, created_at);
create index if not exists bell_schedule_school_idx on public.bell_schedule (school_id, profile, time_hhmm);
drop index if exists public.bell_log_ts_idx;
create index if not exists bell_log_school_ts_idx on public.bell_log (school_id, ts desc);

-- 4. Versi konfigurasi per sekolah --------------------------------------
create or replace function public.bump_config_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if tg_op = 'DELETE' then sid := old.school_id; else sid := new.school_id; end if;
  update public.bell_config set version = version + 1, updated_at = now() where school_id = sid;
  return null;
end $$;

drop trigger if exists trg_schedule_bump on public.bell_schedule;
create trigger trg_schedule_bump after insert or update or delete on public.bell_schedule
  for each row execute function public.bump_config_version();

-- (trigger audio_library memakai fungsi yang sama dan tidak perlu diubah)

-- Sekolah baru otomatis punya baris konfigurasi
create or replace function public.schools_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.bell_config (school_id) values (new.id) on conflict (school_id) do nothing;
  return null;
end $$;
drop trigger if exists trg_school_config on public.schools;
create trigger trg_school_config after insert on public.schools
  for each row execute function public.schools_after_insert();

insert into public.bell_config (school_id)
select id from public.schools on conflict (school_id) do nothing;

-- 5. RLS: isolasi per sekolah -------------------------------------------
-- Klaim JWT: app_metadata.school_id. API Vercel memakai service role (melewati RLS) tetapi
-- SELALU menyaring school_id lewat lapisan db terisolasi. Policy di bawah menjaga akses
-- langsung memakai JWT pengguna / anon key.
create or replace function public.jwt_school_id()
returns uuid language sql stable as $$
  select nullif(auth.jwt() -> 'app_metadata' ->> 'school_id', '')::uuid
$$;

do $$
declare t text;
begin
  foreach t in array array['bell_config','audio_library','bell_schedule','manual_command','device_audio','device_status','bell_log']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format('create policy tenant_isolation on public.%I for all to authenticated using (school_id = public.jwt_school_id()) with check (school_id = public.jwt_school_id())', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

alter table public.schools enable row level security;
alter table public.schools force row level security;
drop policy if exists school_self_read on public.schools;
create policy school_self_read on public.schools for select to authenticated using (id = public.jwt_school_id());
revoke all on public.schools from anon, authenticated;
grant select (id, slug, name, city, active, created_at) on public.schools to authenticated;

alter table public.login_attempts enable row level security;
alter table public.app_secrets enable row level security;
revoke all on public.login_attempts from anon, authenticated;
revoke all on public.app_secrets from anon, authenticated;
