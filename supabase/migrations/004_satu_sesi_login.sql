-- Satu akun sekolah hanya boleh punya satu perangkat yang sedang masuk.
-- session_device : id perangkat yang memegang sesi (null = tidak ada)
-- session_epoch  : naik tiap sesi baru/dilepas, sehingga token lama otomatis tidak berlaku
-- session_seen_at: terakhir perangkat itu memakai akun (untuk lepas otomatis bila lama tidak aktif)
alter table public.schools add column if not exists session_device text;
alter table public.schools add column if not exists session_epoch integer not null default 0;
alter table public.schools add column if not exists session_seen_at timestamptz;
