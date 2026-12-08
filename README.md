# Bel Sekolah Otomatis

Bel sekolah berbasis ESP32 yang dikendalikan dari HP lewat internet. Aplikasi admin berupa PWA yang di-hosting gratis di **Vercel**, data dan file audio di **Supabase**, kodenya di **GitHub**.

- Bel manual (pilih suara, atur durasi, tombol STOP)
- Jadwal otomatis per profil (Reguler, Jumat, Ujian, Libur) + tanggal khusus
- Unggah `.mp3` / `.wav` dari HP → otomatis diunduh dan disimpan di memori ESP32
- Jadwal tetap berbunyi walau internet putus (jadwal tersimpan di flash ESP32)
- Status ESP32 (online, sinyal Wi-Fi, memori, sinkronisasi) dan riwayat bel

Penjelasan arsitektur, alur data, dan contoh JSON: [`docs/ARSITEKTUR.md`](docs/ARSITEKTUR.md).

## Struktur proyek

```
bel-sekolah/
├── public/                  # PWA (statis, tanpa build)
│   ├── index.html  app.js  app.css  sw.js  manifest.webmanifest
│   └── icons/
├── api/                     # Vercel Functions (Node.js, stateless)
│   ├── login.js  state.js  schedule.js  command.js  audio.js
│   └── device/  sync.js  config.js        # dipanggil ESP32
├── lib/                     # auth, validasi, waktu WIB, akses Supabase
├── supabase/
│   ├── schema.sql           # tabel, trigger, RLS, bucket audio  ← jalankan dulu
│   └── seed.sql             # contoh jadwal (opsional)
├── firmware/                # PlatformIO (ESP32)
│   ├── platformio.ini
│   ├── include/  config.h  secrets.example.h
│   ├── src/      main.cpp cloud.cpp player.cpp storage.cpp shared.cpp scheduler.h config_parse.h
│   └── test/     test_scheduler.cpp
├── tests/                   # uji backend (node --test)
├── vercel.json  package.json  .env.example
└── docs/ARSITEKTUR.md
```

## Langkah pemasangan

### 1. Supabase (database + penyimpanan audio)
1. Buat akun dan proyek baru di <https://supabase.com> (paket Free).
2. **SQL Editor → New query**: tempel seluruh isi `supabase/schema.sql` → **Run**. (Opsional lalu jalankan `supabase/seed.sql` untuk contoh jadwal.)
3. Catat dari **Project Settings → API**: *Project URL* dan *service role key* (atau *secret key*). Kunci ini **rahasia**, hanya untuk Vercel.

### 2. GitHub
```bash
cd bel-sekolah
git init && git add . && git commit -m "Bel Sekolah Otomatis"
git branch -M main
git remote add origin https://github.com/USERNAME/bel-sekolah.git
git push -u origin main
```
Repositori boleh *private*. `.gitignore` sudah mengecualikan `.env` dan `firmware/include/secrets.h`.

### 3. Vercel
1. <https://vercel.com> → **Add New → Project** → impor repositori GitHub tadi. *Framework Preset*: **Other** (tanpa build command). Output directory dibiarkan kosong; Vercel otomatis menyajikan `public/` dan `api/`.
2. **Settings → Environment Variables** (lihat `.env.example`):

| Nama | Isi |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | service role / secret key |
| `ADMIN_PIN` | PIN admin, minimal 6 karakter |
| `SESSION_SECRET` | string acak ≥ 32 karakter (`openssl rand -hex 32`) |
| `DEVICE_KEY` | kunci rahasia ESP32 (`openssl rand -hex 24`) |

3. **Deploy**. Setelah mengubah variabel, lakukan *Redeploy*.
4. Buka alamat `https://nama-proyek.vercel.app` di HP → masukkan PIN. Untuk memasangnya seperti aplikasi: menu browser → **Tambahkan ke layar utama**.

### 4. Firmware ESP32
1. Pasang PlatformIO (VS Code + ekstensi PlatformIO).
2. Salin `firmware/include/secrets.example.h` → `firmware/include/secrets.h`, isi Wi-Fi, `API_BASE` (alamat Vercel), dan `DEVICE_KEY` (**harus sama** dengan di Vercel).
3. Hubungkan ESP32, lalu `pio run -t upload` dan `pio device monitor` di folder `firmware/`.
4. Di aplikasi, indikator pojok kanan atas berubah menjadi **ESP32 online** dalam beberapa detik.

#### Pengkabelan (ESP32 DevKit, bisa diubah di `include/config.h`)
| Komponen | Pin modul | Pin ESP32 |
|---|---|---|
| MAX98357A | BCLK / LRC / DIN | GPIO 26 / 25 / 22 |
| | VIN / GND | 5 V / GND |
| | SD (opsional) | dibiarkan (mono-mix) |
| microSD (SPI) | CS / SCK / MISO / MOSI | GPIO 5 / 18 / 19 / 23 |
| Modul relay | IN | GPIO 27 (ubah `RELAY_ACTIVE_HIGH` bila aktif-LOW) |
| DS3231 (opsional) | SDA / SCL | GPIO 21 / 17, lalu set `USE_DS3231 1` |

MAX98357A menggerakkan speaker kecil langsung. Untuk **sound system sekolah**, ambil output audio dari modul DAC/line-out dan gunakan relay untuk menyalakan amplifier (relay menyala 0,4 dtk sebelum suara dan 0,6 dtk sesudahnya). Kabel mains/amplifier berdaya besar harus dikerjakan teknisi listrik.

Tanpa kartu microSD, audio disimpan di LittleFS (~2 MB, cukup untuk beberapa nada singkat). Untuk lagu panjang, pasang microSD.

## Uji coba

**Backend (otomatis, tanpa akun cloud):**
```bash
npm install
npm test            # 15 uji: login, token, validasi, jadwal, audio, perintah, sinkronisasi
```
**Logika jadwal firmware (di komputer, tanpa ESP32):**
```bash
cd firmware && g++ -std=c++17 -Wall -Wextra -I src test/test_scheduler.cpp -o /tmp/t && /tmp/t
```
**Uji menyeluruh setelah dipasang:**
1. Login dengan PIN salah 5× → harus terkunci 5 menit.
2. Tab **Suara** → unggah mp3 kecil → status berubah *Menunggu → Mengunduh → Tersimpan di ESP32*.
3. Tab **Bel** → pilih suara, tekan **Bunyikan sekarang**, lalu **STOP**.
4. Tab **Jadwal** → tambah jadwal 2 menit dari sekarang → bel harus berbunyi tepat sekali.
5. Cabut internet ESP32 → jadwal berikutnya tetap berbunyi; aplikasi menampilkan *ESP32 offline*.

## Catatan penting
- **Firmware belum pernah dikompilasi atau dijalankan di perangkat keras** oleh pembuatnya (lingkungan pembuatan tidak punya PlatformIO/ESP32). Logika jadwal diuji di komputer dan kode ditinjau terhadap API library, tetapi harapkan perbaikan kecil saat kompilasi pertama. Versi platform dikunci ke `espressif32@6.5.0` karena `ESP8266Audio` belum cocok dengan Arduino-ESP32 core 3.x.
- Alur unggah audio ke Supabase Storage (`createSignedUploadUrl` + `PUT` multipart) dan kode backend diuji dengan Supabase tiruan, bukan layanan sungguhan. Coba unggahan nyata dulu setelah deploy.
- Keamanan: lihat bagian *Keterbatasan* di `docs/ARSITEKTUR.md` (terutama `TLS_INSECURE`).
- Layanan gratis punya batas dan syarat penggunaan sendiri (mis. paket Hobby Vercel ditujukan untuk penggunaan non-komersial); periksa sebelum dipakai operasional.

## Multi-sekolah (v2)

- Masuk dengan **kode sekolah + PIN**. Sekolah lama otomatis menjadi `sekolah-utama` (PIN awal = `ADMIN_PIN` di Vercel, sebaiknya segera diganti di Setelan → Ganti PIN).
- Kode **`admin`** (PIN = `PLATFORM_PIN`, atau `ADMIN_PIN` bila tidak diisi) membuka panel **Sekolah** untuk menambah, mereset PIN, menonaktifkan, dan menghapus sekolah.
- Isolasi data: semua tabel punya `school_id`; relasi komposit mencegah jadwal menunjuk nada sekolah lain; RLS aktif dengan policy per `school_id`. API memakai service role tetapi hanya lewat lapisan `scopedDb` yang memaksa `school_id`.
- Tiap sekolah punya `DEVICE_KEY` sendiri (Setelan → Kunci perangkat ESP32). Kunci lama dari Vercel tetap berlaku untuk sekolah utama sampai kunci baru dibuat.
- Migrasi database: `supabase/migrations/002_multi_sekolah.sql` (sudah diterapkan di proyek ini).

## Aplikasi Android (APK) dan pembaruan

- Unduh: tombol **Aplikasi HP** (rilis `apk-latest` di GitHub). Package `id.belsekolah.app` tidak pernah berubah.
- Kunci tanda tangan dibuat sekali oleh build pertama dan disimpan di tabel `app_secrets` Supabase (bukan di repo). Build GitHub Actions mengambilnya lewat OIDC (`/api/ci/keystore`), hanya dari repo ini, cabang `main`.
- Rilis baru: naikkan `VERSION_CODE`/`VERSION_NAME` di `android/version.properties` **dan** `public/app-version.json`, push, deploy. Aplikasi yang terpasang menampilkan **Update Sekarang**; data dan login tetap.

## Satu akun, satu perangkat

Setiap akun sekolah hanya bisa masuk di **satu perangkat** (HP atau browser) pada satu waktu. Login dari perangkat lain ditolak (409) sampai perangkat pertama keluar. Perangkat yang sama boleh masuk berulang (aplikasi dan tampilannya berbagi id perangkat).
Sesi dilepas oleh: tombol Keluar, admin platform ("Lepas sesi" di panel sekolah), reset PIN, atau otomatis bila perangkat tidak aktif lebih dari 12 jam. Migrasi: `supabase/migrations/004_satu_sesi_login.sql`.

## Suara disimpan di HP (v2.2)

File suara yang diunggah sekolah **tidak disimpan di server**. Aplikasi HP menyimpannya di penyimpanan privat aplikasi dan menjalankan server file kecil (port 8765–8785). Server Bel Sekolah hanya mencatat nama, ukuran, dan checksum (`storage_path = phone:<id>`). HP mendaftarkan alamat Wi-Fi-nya (`/api/audio` op `phone_register`), lalu ESP32 mengunduh file dari alamat itu memakai kode unduhan yang sama seperti sebelumnya (Range + SHA-256), jadi firmware tidak berubah.
Syarat: HP dan ESP32 di Wi-Fi yang sama (tanpa AP isolation) dan aplikasi terbuka sampai status nada menjadi "tersimpan". Setelah tersimpan, ESP32 tidak membutuhkan HP lagi.
Suara contoh dari admin tetap di server (satu salinan untuk semua sekolah); HP mengunduhnya ke pustaka lokal untuk bel di HP.
Unggahan lewat browser (Chrome/laptop) dinonaktifkan: browser tidak bisa menyimpan ke HP atau mengirim ke ESP32.
