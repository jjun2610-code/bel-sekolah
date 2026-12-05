# Arsitektur Bel Sekolah Otomatis

## 1. Gambaran umum

```
 HP admin (PWA)                Vercel (gratis)                 Supabase (gratis)
┌──────────────┐  HTTPS   ┌──────────────────────┐  service  ┌─────────────────────┐
│ public/      │────────▶│ api/*.js (stateless) │──────────▶│ Postgres (8 tabel)  │
│ index.html   │ Bearer   │ cek PIN/token, validasi│  role    │ Storage bucket      │
│ app.js       │ token    │ tanpa menyimpan state │          │ "audio" (privat)    │
└──────┬───────┘          └──────────▲───────────┘          └──────────┬──────────┘
       │ PUT file (signed upload URL)│ x-device-key                    │ signed download URL
       └─────────────────────────────┼─────────────────────────────────┘ (Range, HTTPS)
                                     │ polling 2,5–10 dtk                │
                              ┌──────┴────────────────────────────────────┴──┐
                              │ ESP32: Wi-Fi + NTP(WIB) → LittleFS / microSD │
                              │ jadwal lokal → I2S MAX98357A + relay → sound │
                              └───────────────────────────────────────────────┘
```

**Prinsip utama**

1. **ESP32 selalu yang memulai koneksi** (polling HTTPS ke Vercel). Tidak perlu port-forward, IP publik, atau MQTT broker, dan tetap jalan di balik Wi-Fi sekolah. Biayanya: perintah manual tertunda hingga satu interval polling.
2. **Jadwal dieksekusi di ESP32, bukan di cloud.** Cloud hanya menyimpan dan menyalinkan konfigurasi. Bila internet putus, bel tetap berbunyi dari jadwal yang tersimpan di flash.
3. **Browser tidak pernah memegang kunci database.** Semua tabel memakai RLS tanpa policy; hanya API Vercel (service role) yang bisa membaca/menulis. Audio dikirim browser langsung ke Storage lewat *signed upload URL* sehingga tidak terkena batas ukuran body fungsi Vercel.
4. **Perintah manual bersifat sekali-pakai dan kedaluwarsa dalam 60 detik.** ESP32 yang offline lalu tersambung kembali tidak akan membunyikan bel terlambat.

## 2. Alur data

### 2.1 Unggah audio
1. Browser menghitung SHA-256 + durasi file → `POST /api/audio {op:"init"}`. Server memeriksa ukuran (≤ 12 MB), format, jumlah track, dan sisa memori ESP32 (dari laporan terakhir), lalu membuat baris `audio_library (ready=false)` dan *signed upload URL*.
2. Browser `PUT` file langsung ke Supabase Storage (ada progres).
3. `POST /api/audio {op:"confirm"}`: server memastikan objek ada dan ukurannya cocok, memberi **nomor track terkecil yang kosong**, `ready=true`. Trigger database menaikkan `bell_config.version`.
4. ESP32 melihat `config_version` berubah pada sinkronisasi berikutnya → `GET /api/device/config` (berisi URL unduhan bertanda tangan) → mengunduh bersegmen 1 MB (HTTP Range) → memverifikasi SHA-256 → menyimpan → melapor `stored`.
5. Aplikasi menampilkan: *Menunggu ESP32* → *Mengunduh NN%* → *Tersimpan di ESP32* (atau *Gagal: alasan*).

**Ganti file** memakai alur yang sama dengan `replace_id`: nomor track dipertahankan dan semua jadwal yang memakai nada lama dipindahkan ke file baru secara otomatis.

### 2.2 Bel manual
`POST /api/command` → baris `manual_command (pending, expires_at = +60 dtk)` → ESP32 mengambilnya di `POST /api/device/sync` → memeriksa `command_id` terhadap daftar yang sudah ditangani (disimpan di NVS, bertahan saat reboot) → ack `received` → memutar → ack `done` saat selesai. Status naik satu arah (`pending → received → done/failed`) dan tidak pernah mundur.

Latensi: ≈ 2,5 dtk saat aplikasi sedang dibuka (server menandai "admin aktif" dan menyuruh ESP32 polling cepat), hingga 10 dtk bila aplikasi baru dibuka saat ESP32 sedang di interval lambat.

### 2.3 Jadwal otomatis
ESP32 memeriksa jam WIB tiap 300 ms. Profil hari = `overrides[tanggal]` bila ada, jika tidak `profile_map[hari]`. Satu bel per menit (penanda `YYYYMMDDHHMM` terakhir disimpan di NVS, jadi reboot di menit yang sama tidak membunyikan ulang). Bila loop sempat tertahan, bel menit sebelumnya masih dibunyikan selama 30 detik pertama menit berikutnya.

### 2.4 Waktu & mode offline
| Kondisi | Perilaku |
|---|---|
| NTP tersedia | Jam WIB dari `pool.ntp.org` / `time.google.com` / `id.pool.ntp.org`, sinkron ulang berkala oleh SNTP |
| NTP diblokir (UDP 123) tetapi API terjangkau | Jam diambil dari `server_epoch` balasan sync (akurasi ± beberapa detik) |
| Internet putus setelah boot | Jam internal ESP32 jalan terus; jadwal dari flash tetap berbunyi |
| Listrik padam lalu internet mati saat boot | Tanpa RTC, jadwal **tidak** berbunyi sampai jam valid (sengaja: lebih aman daripada membunyikan bel di jam salah). Pasang modul **DS3231** (`USE_DS3231 1`) untuk kasus ini |

## 3. Skema data

Tabel dan trigger lengkap ada di `supabase/schema.sql`. Ringkasan:

| Tabel | Fungsi |
|---|---|
| `bell_config` | 1 baris: `version`, `profile_map`, `overrides`, `settings` |
| `bell_schedule` | jadwal per profil |
| `audio_library` | metadata audio; file di bucket `audio` |
| `manual_command` | perintah manual (`command_id` unik) |
| `device_audio` | status sinkronisasi audio per perangkat |
| `device_status` | heartbeat, Wi-Fi, memori |
| `bell_log` | riwayat (dibersihkan > 60 hari) |
| `login_attempts` | pembatas tebak PIN (5 salah → kunci 5 menit per IP) |

`bell_config.version` naik otomatis (trigger) setiap jadwal, profil, tanggal khusus, volume, atau audio *ready* berubah. ESP32 cukup membandingkan satu angka.

### 3.1 `bell_schedule` (bagian dari `GET /api/device/config`)
```json
{
  "config_version": 14,
  "settings": { "volume": 80 },
  "bell_schedule": {
    "profile_map": { "0": "libur", "1": "reguler", "2": "reguler", "3": "reguler", "4": "reguler", "5": "jumat", "6": "reguler" },
    "overrides": { "2026-12-25": "libur", "2026-12-07": "ujian" },
    "entries": [
      {
        "id": "7c1f2a3e-5b7d-4c10-9a55-0d4b1e0e2a11",
        "profile": "reguler",
        "label": "Bel masuk",
        "time": "07:00",
        "days": [1, 2, 3, 4, 5, 6],
        "enabled": true,
        "audio_id": "e3b0c442-98fc-4c14-9afb-f4c8996fb924",
        "track_no": 1,
        "duration_sec": 8
      }
    ]
  }
}
```
`days`: 0 = Minggu … 6 = Sabtu. `time` selalu WIB 24 jam. `duration_sec: 0` = putar sekali sampai selesai; `audio_id: null` = nada bawaan.

### 3.2 `manual_command`
Dibuat aplikasi (`POST /api/command`):
```json
{ "type": "ring", "audio_id": "e3b0c442-98fc-4c14-9afb-f4c8996fb924", "duration_sec": 12 }
```
```json
{ "type": "stop" }
```
Disimpan dan dikirim ke perangkat (dalam `commands[]` balasan sync):
```json
{
  "command_id": "5a0e6c6e-1c1a-4f5e-b0a2-3f7f0c1d9e77",
  "type": "ring",
  "audio_id": "e3b0c442-98fc-4c14-9afb-f4c8996fb924",
  "duration_sec": 12,
  "created_at": "2026-11-20T01:37:02.114Z",
  "expires_at": "2026-11-20T01:38:02.114Z"
}
```
Ack dari perangkat (dalam body sync): `{ "command_id": "...", "status": "received|done|failed|ignored", "message": "..." }`.

### 3.3 `audio_library`
```json
{
  "id": "e3b0c442-98fc-4c14-9afb-f4c8996fb924",
  "track_no": 1,
  "name": "Bel masuk",
  "ext": "mp3",
  "size_bytes": 412345,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "download_url": "https://xxxx.supabase.co/storage/v1/object/sign/audio/e3b0c442.mp3?token=...",
  "url_expires_in": 7200
}
```
`download_url` dibuat ulang tiap `GET /api/device/config` (berlaku 2 jam). Bila unduhan gagal 400/401/403/404 karena URL kedaluwarsa, ESP32 otomatis meminta konfigurasi baru.

### 3.4 `device_status` (body `POST /api/device/sync`)
```json
{
  "fw": "1.0.0", "ip": "192.168.1.50", "ssid": "Sekolah", "rssi": -58, "uptime_s": 86400,
  "config_version": 14, "config_applied": true,
  "time": { "epoch": 1763605022, "synced": true, "source": "ntp" },
  "storage": { "kind": "sd", "total": 7948206080, "used": 4120576 },
  "player": { "playing": false, "label": "" },
  "acks": [ { "command_id": "5a0e6c6e-...", "status": "done", "message": "selesai" } ],
  "audio_status": [ { "audio_id": "e3b0c442-...", "status": "stored", "progress": 100, "error": "" } ],
  "events": [ { "ts": 1763605022, "source": "schedule", "event": "ring_start", "message": "Bel masuk 07:00", "ref": "" } ]
}
```
Balasan:
```json
{ "ok": true, "server_epoch": 1763605023, "config_version": 14, "next_poll_ms": 2500, "commands": [] }
```
Perangkat dianggap **online** bila `last_seen` < 60 detik.

## 4. Endpoint API

| Endpoint | Auth | Fungsi |
|---|---|---|
| `POST /api/login` · `GET /api/login` | – / Bearer | masuk dengan PIN → token 7 hari / cek token |
| `GET /api/state` | Bearer | semua data untuk aplikasi (jadwal, audio, perangkat, log) |
| `POST /api/schedule` | Bearer | `upsert`, `delete`, `copy_profile`, `set_profile_map`, `set_override`, `set_settings` |
| `POST /api/command` | Bearer | bel manual / STOP |
| `POST /api/audio` | Bearer | `init`, `confirm`, `rename`, `delete`, `preview` |
| `POST /api/device/sync` | `x-device-key` | heartbeat + ack + laporan; menerima perintah |
| `GET /api/device/config` | `x-device-key` | jadwal + pustaka audio + URL unduhan |

Token sesi = HMAC-SHA256 yang ditandatangani `SESSION_SECRET` dan terikat pada PIN: mengganti PIN atau secret langsung mengeluarkan semua sesi.

## 5. Keterbatasan yang perlu diketahui
- **TLS di ESP32** memakai `setInsecure()` secara bawaan (`TLS_INSECURE 1`): sertifikat server tidak diperiksa. Kunci perangkat teoritis dapat disadap penyerang di jaringan Wi-Fi yang sama. Integritas audio tetap dijaga SHA-256. Untuk keamanan penuh, sematkan sertifikat CA root.
- **Satu perangkat per sekolah** (`bel-utama`). Skema sudah memuat `device_id`, tetapi aplikasi menampilkan perangkat terakhir yang terlihat.
- **Unduhan ditunda saat bel berbunyi** agar suara tidak putus, sehingga perintah baru selama unduhan besar baru terambil di antara segmen 1 MB.
- WAV harus PCM 16-bit; MP3 bebas bitrate. Maksimal 12 MB per file dan 99 track.
- Batas layanan gratis (Vercel Hobby, Supabase Free) bisa berubah dan punya syarat penggunaan sendiri. Periksa halaman harga/limit terbaru sebelum dipakai operasional.
