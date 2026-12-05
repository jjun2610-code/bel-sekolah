-- OPSIONAL: contoh jadwal awal (tanpa audio -> perangkat memakai nada bawaan).
-- Jalankan setelah schema.sql. Ubah jam sesuai sekolah Anda lewat aplikasi.

insert into public.bell_schedule (profile, label, time_hhmm, days, duration_sec) values
  ('reguler', 'Bel masuk',       '07:00', '{1,2,3,4,5,6}', 8),
  ('reguler', 'Istirahat 1',     '09:30', '{1,2,3,4,5,6}', 8),
  ('reguler', 'Masuk kembali',   '09:45', '{1,2,3,4,5,6}', 8),
  ('reguler', 'Istirahat 2',     '12:00', '{1,2,3,4,5,6}', 8),
  ('reguler', 'Masuk kembali',   '12:30', '{1,2,3,4,5,6}', 8),
  ('reguler', 'Bel pulang',      '14:30', '{1,2,3,4,5,6}', 12),
  ('jumat',   'Bel masuk',       '07:00', '{5}',           8),
  ('jumat',   'Istirahat',       '09:30', '{5}',           8),
  ('jumat',   'Bel pulang',      '11:00', '{5}',           12);
