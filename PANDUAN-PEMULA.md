# Panduan Pemula: Memasang Bel Sekolah Otomatis

Panduan ini untuk Anda yang belum pernah memakai GitHub, Vercel, atau ESP32. Ikuti urut dari Bagian 1. Jangan lompat, karena tiap bagian memakai hasil bagian sebelumnya.

> Tampilan situs (GitHub, Vercel, Supabase) bisa berubah. Kalau nama menu sedikit berbeda dari tulisan di sini, cari menu yang artinya sama.

**Perkiraan waktu:** 1–2 jam untuk bagian online (1–4), lalu 1–2 jam untuk perangkat keras (5–6).

---

## Gambaran singkat: ada apa saja?

| Bagian | Fungsi | Analogi |
|---|---|---|
| **HP / Aplikasi web** | Tempat Anda mengatur jadwal, bel manual, dan unggah suara | Remote kontrol |
| **Vercel** | Menjalankan aplikasi web agar bisa dibuka dari mana saja | Gedung kantornya |
| **Supabase** | Menyimpan jadwal dan file suara | Lemari arsipnya |
| **GitHub** | Menyimpan kode program, dan jadi sumber untuk Vercel | Gudang kode |
| **ESP32** | Otak kecil di sekolah yang membunyikan bel | Petugas bel |

Alurnya: Anda tekan tombol di HP → Vercel → Supabase → ESP32 mengambil perintah lewat Wi-Fi sekolah → bel berbunyi. Jadwal harian disimpan di ESP32 sendiri, jadi **bel tetap jalan walau internet putus**.

## Yang perlu disiapkan

**Akun gratis** (daftar dengan email aktif):
- GitHub (<https://github.com>)
- Vercel (<https://vercel.com>), daftar dengan tombol *Continue with GitHub* supaya otomatis terhubung
- Supabase (<https://supabase.com>), boleh daftar dengan GitHub juga

**Komputer** (Windows/Mac/Linux) dengan browser, dan ZIP proyek `bel-sekolah.zip` yang sudah saya kirim.

**Perangkat keras:**

| Barang | Catatan |
|---|---|
| ESP32 DevKit (30 pin, chip ESP32-WROOM) | Pastikan ada kabel USB data (bukan kabel khusus charger) |
| Modul DAC audio I2S | **MAX98357A** kalau memakai speaker kecil langsung; **PCM5102A** kalau disambung ke amplifier/sound system sekolah (lihat Bagian 5) |
| Modul relay 1 channel 5 V | Untuk menyalakan amplifier otomatis |
| Modul microSD (SPI) + kartu microSD 4–32 GB, format FAT32 | **Opsional**, tapi sangat disarankan untuk lagu panjang |
| Adaptor 5 V minimal 2 A + kabel jumper | Jangan memberi daya dari port USB komputer untuk pemakaian tetap |
| Speaker 4 Ω 3 W | Hanya jika memakai MAX98357A langsung |

---

## BAGIAN 1. Siapkan file proyek

1. Salin `bel-sekolah.zip` ke komputer, klik kanan → **Extract / Ekstrak semua**.
2. Hasilnya folder `bel-sekolah` yang berisi `api`, `public`, `firmware`, `lib`, `supabase`, `README.md`, dan lainnya.

> **Windows/Mac menyembunyikan berkas berawalan titik** (`.gitignore`, `.env.example`). Itu normal. Di Windows: tab *View → Show → Hidden items*. Di Mac: tekan `Cmd + Shift + .`. Berkas ini sebaiknya ikut terunggah ke GitHub.

---

## BAGIAN 2. Supabase (database dan penyimpanan suara)

### 2.1 Buat proyek
1. Masuk ke <https://supabase.com/dashboard>.
2. Klik **New project**.
3. Isi:
   - **Name:** `bel-sekolah`
   - **Database password:** buat yang kuat, **simpan di tempat aman** (password manager atau buku catatan). Anda hampir tidak memakainya, tapi jangan sampai hilang.
   - **Region:** pilih yang terdekat, misalnya *Southeast Asia (Singapore)*.
   - Paket: **Free**.
4. Klik **Create new project**, lalu tunggu 1–2 menit sampai selesai.

> Jika Anda sudah punya proyek Supabase untuk aplikasi lain, **buat proyek baru** untuk bel ini supaya data tidak bercampur.

### 2.2 Buat tabel dan tempat penyimpanan suara
1. Di menu kiri klik **SQL Editor** → **New query**.
2. Buka berkas `bel-sekolah/supabase/schema.sql` dengan Notepad/TextEdit/VS Code. Tekan **Ctrl+A** (pilih semua), **Ctrl+C** (salin).
3. Tempel di kotak SQL Editor (**Ctrl+V**), lalu klik **Run**.
4. Harus muncul tulisan *Success. No rows returned*. Kalau ada merah (error), salin pesannya dan kirim ke saya.
5. *(Opsional)* Buat query baru, tempel isi `supabase/seed.sql` lalu **Run** untuk contoh jadwal awal (masuk 07:00, istirahat, pulang). Jam bisa diubah nanti dari aplikasi.
6. Periksa: menu **Table Editor** harus menampilkan tabel seperti `bell_schedule`, `audio_library`. Menu **Storage** harus punya bucket bernama `audio` (privat).

### 2.3 Catat dua data penting
Buka **Project Settings** (ikon roda gigi) → **API** (atau *API Keys*). Catat:

| Yang dicatat | Dipakai untuk |
|---|---|
| **Project URL** (bentuk `https://xxxxx.supabase.co`) | `SUPABASE_URL` |
| **Secret key** (`sb_secret_...`) **atau** **service_role key** (tampilan lama, sering di tab *Legacy*) | `SUPABASE_SERVICE_ROLE_KEY` |

> ⚠️ **Kunci rahasia (secret / service_role) memberi akses penuh ke database.** Jangan kirim ke siapa pun, jangan tempel di chat, jangan masukkan ke GitHub. Hanya tempel di Vercel (Bagian 4). Jangan pakai kunci bertuliskan *anon* atau *publishable*, karena itu bukan yang dibutuhkan.

---

## BAGIAN 3. GitHub (menyimpan kode)

### 3.1 Buat repositori
1. Masuk GitHub → klik **+** di kanan atas → **New repository**.
2. **Repository name:** `bel-sekolah`.
3. Pilih **Private** (hanya Anda yang bisa melihat).
4. **Jangan centang** *Add a README*, *.gitignore*, atau *license* (biarkan kosong).
5. Klik **Create repository**.

### 3.2 Unggah file lewat browser (cara termudah)
1. Di halaman repositori kosong, klik tautan **uploading an existing file**.
2. Buka folder `bel-sekolah` hasil ekstrak. **Pilih semua isinya** (Ctrl+A) lalu seret ke kotak unggah di browser. Folder ikut terbawa lengkap dengan isinya.
3. Tunggu sampai semua terunggah. Proyek ini ±60 berkas; GitHub lewat browser membatasi sekitar 100 berkas per unggahan, jadi cukup.
4. Di bagian bawah, kotak *Commit changes* biarkan apa adanya, klik **Commit changes**.
5. Periksa daftar berkas di halaman repositori: harus ada folder `api`, `public`, `lib`, `supabase`, `firmware`, serta `vercel.json` dan `package.json`.

> ✅ **Cek penting:** pastikan **tidak ada** berkas bernama `secrets.h` atau `.env` di GitHub. Hanya `secrets.example.h` dan `.env.example` yang boleh ada (itu hanya contoh kosong).

*Alternatif:* pemakai yang sudah nyaman dengan **GitHub Desktop** bisa memakainya untuk push folder ini.

---

## BAGIAN 4. Vercel (menjalankan aplikasi web)

### 4.1 Impor proyek
1. Masuk <https://vercel.com> (dengan akun GitHub).
2. Klik **Add New… → Project**.
3. Di daftar *Import Git Repository*, cari `bel-sekolah` → **Import**.
   - Jika tidak muncul: klik **Adjust GitHub App Permissions** lalu beri izin akses ke repositori itu.
4. Di halaman *Configure Project*:
   - **Framework Preset:** pilih **Other**.
   - **Root Directory, Build Command, Output Directory:** biarkan kosong/default.
5. Buka bagian **Environment Variables** dan isi **lima** variabel berikut (satu per satu: tulis *Name*, *Value*, klik **Add**):

| Name | Value | Cara mendapatkan |
|---|---|---|
| `SUPABASE_URL` | Project URL dari Bagian 2.3 | Salin dari Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret / service_role key dari Bagian 2.3 | Salin dari Supabase |
| `ADMIN_PIN` | PIN login aplikasi, **minimal 6 karakter** | Anda tentukan sendiri; catat |
| `SESSION_SECRET` | Teks acak panjang (≥ 32 karakter) | Lihat kotak di bawah |
| `DEVICE_KEY` | Teks acak panjang (≥ 24 karakter) | Lihat kotak di bawah |

**Membuat teks acak (`SESSION_SECRET` dan `DEVICE_KEY`):**
- **Windows (PowerShell):** `-join ((48..57)+(97..122) | Get-Random -Count 40 | % {[char]$_})`
  *(Catatan: perintah ini memberi 40 karakter huruf kecil/angka tanpa pengulangan. Jalankan dua kali untuk dua nilai berbeda.)*
- **Mac/Linux (Terminal):** `openssl rand -hex 32`
- **Tanpa terminal:** pakai pembuat password di password manager browser Anda (panjang 40, huruf dan angka).

> ✍️ **Catat `DEVICE_KEY` di Notepad.** Nilai yang **sama persis** harus dipasang di ESP32 (Bagian 6).

6. Klik **Deploy**. Tunggu ±1 menit sampai muncul layar *Congratulations*.
7. Klik **Continue to Dashboard**. Alamat aplikasi Anda ada di bagian *Domains*, bentuknya `https://bel-sekolah-xxxx.vercel.app`. **Catat alamat ini.**

### 4.2 Uji aplikasi
1. Buka alamat tadi di HP atau komputer.
2. Harus muncul halaman **Bel Sekolah** meminta PIN. Masukkan `ADMIN_PIN` Anda.
3. Berhasil jika masuk ke tampilan dengan 4 menu bawah (Bel, Jadwal, Suara, Status) dan di kanan atas tertulis *Belum terhubung* (wajar, ESP32 belum dipasang).

**Jika gagal masuk dan muncul pesan tentang *belum diatur*:** ada variabel yang salah ketik atau lupa. Buka Vercel → proyek → **Settings → Environment Variables**, perbaiki, lalu **Deployments → ⋯ → Redeploy** (perubahan variabel baru berlaku setelah redeploy).

### 4.3 Pasang di layar utama HP (seperti aplikasi)
- **Android (Chrome):** menu ⋮ → **Instal aplikasi** / **Tambahkan ke layar utama**.
- **iPhone (Safari):** tombol **Bagikan** → **Tambah ke Layar Utama**.

---

## BAGIAN 5. Merakit perangkat keras

> ⚠️ **Keselamatan:** rangkaian ESP32 memakai tegangan rendah (5 V) dan aman disentuh. Tetapi **menyambung relay ke amplifier atau listrik 220 V harus dikerjakan teknisi listrik**. Untuk uji coba awal, cukup pakai speaker kecil tanpa relay.

### 5.1 Pilih jalur audio
- **Jalur A: speaker kecil langsung** → pakai **MAX98357A** + speaker 4 Ω 3 W. Cocok untuk ruang kecil atau uji coba.
- **Jalur B: sound system / amplifier sekolah** → pakai **PCM5102A** (DAC dengan keluaran *line out* 3,5 mm) lalu kabel audio ke input amplifier. Pin sambungannya **sama** dengan MAX98357A (BCLK, LRC, DIN), jadi firmware tidak perlu diubah. MAX98357A **tidak cocok** sebagai sumber sinyal ke amplifier karena keluarannya level speaker, bukan level line.

### 5.2 Tabel sambungan (semua sesuai `firmware/include/config.h`)

**Modul audio (MAX98357A atau PCM5102A):**

| Pin modul | Ke pin ESP32 |
|---|---|
| BCLK | GPIO 26 |
| LRC (atau WS/LRCK) | GPIO 25 |
| DIN | GPIO 22 |
| VIN | 5 V (pin `VIN`) atau 3,3 V sesuai modul |
| GND | GND |

*(Khusus PCM5102A, banyak modul memerlukan pin `SCK` dihubungkan ke GND dan beberapa jumper solder di belakang modul; ikuti petunjuk penjual modul Anda.)*

**Modul microSD (opsional):**

| Pin modul | Ke pin ESP32 |
|---|---|
| CS | GPIO 5 |
| SCK | GPIO 18 |
| MISO | GPIO 19 |
| MOSI | GPIO 23 |
| VCC | 5 V (modul dengan regulator) atau 3,3 V sesuai modul |
| GND | GND |

**Modul relay:**

| Pin modul | Ke pin ESP32 |
|---|---|
| IN | GPIO 27 |
| VCC | 5 V |
| GND | GND |

Kalau relay Anda aktif saat sinyal **LOW** (umum pada modul relay murah), buka `firmware/include/config.h` dan ubah `#define RELAY_ACTIVE_HIGH 1` menjadi `0`.

**Tanpa kartu microSD:** audio disimpan di memori internal ESP32 (±2 MB). Cukup untuk beberapa nada bel pendek. Untuk lagu/musik, pasang microSD.

---

## BAGIAN 6. Memasukkan program ke ESP32

### 6.1 Pasang alat
1. Pasang **Visual Studio Code** (<https://code.visualstudio.com>).
2. Di VS Code: ikon **Extensions** (kotak-kotak di kiri) → cari **PlatformIO IDE** → **Install**. Tunggu sampai selesai (bisa 5–10 menit), lalu **restart** VS Code jika diminta.
3. Jika komputer tidak mengenali ESP32 saat dicolok, pasang driver USB sesuai chip di board: **CP210x** atau **CH340**.

### 6.2 Isi pengaturan Wi-Fi dan kunci
1. Di VS Code: **File → Open Folder** → pilih folder **`bel-sekolah/firmware`** (bukan folder induknya).
2. Di panel kiri buka `include/`. **Salin** berkas `secrets.example.h` lalu beri nama baru **`secrets.h`** (klik kanan → Copy, lalu Paste dan Rename).
3. Buka `secrets.h`, isi:

```c
#define WIFI_SSID   "NamaWiFiSekolah"
#define WIFI_PASS   "PasswordWiFi"
#define API_BASE    "https://bel-sekolah-xxxx.vercel.app"   // alamat Vercel Anda, tanpa garis miring di akhir
#define DEVICE_KEY  "...isi sama persis dengan DEVICE_KEY di Vercel..."
#define DEVICE_ID   "bel-utama"
```

> 📶 **ESP32 hanya bisa memakai Wi-Fi 2,4 GHz**, tidak bisa 5 GHz. Jika router sekolah memisahkan nama 2,4 dan 5 GHz, pilih yang 2,4 GHz. Wi-Fi sekolah yang memakai login portal (halaman masuk di browser) tidak cocok; mintalah SSID biasa dengan password.
>
> 🔒 `DEVICE_KEY` harus **sama persis** (huruf besar-kecil, tanpa spasi tambahan) dengan di Vercel. Berkas `secrets.h` sudah dikecualikan dari GitHub, jadi tidak akan ikut terunggah.

### 6.3 Unggah ke ESP32
1. Colok ESP32 ke komputer dengan kabel USB data.
2. Di bilah biru bawah VS Code: klik ikon **panah →** (**PlatformIO: Upload**). Kompilasi pertama lama (beberapa menit, karena mengunduh library).
3. Jika muncul tulisan *Connecting......* dan macet, **tahan tombol BOOT** di board ESP32 sampai unggahan mulai berjalan.
4. Setelah *SUCCESS*, klik ikon **colokan** (**Serial Monitor**) untuk melihat log. Harus muncul baris seperti *Bel Sekolah fw 1.0.0*, lalu sambungan Wi-Fi dan konfigurasi.

> 🛠️ **Jika muncul error merah saat kompilasi:** firmware ini belum pernah dikompilasi di perangkat nyata oleh pembuatnya. Salin seluruh teks error dari terminal dan kirim ke saya; biasanya perbaikannya kecil.

### 6.4 Cek di aplikasi
Buka aplikasi di HP. Dalam beberapa detik, indikator kanan atas harus berubah menjadi **ESP32 online** (titik hijau). Di tab **Status** akan terlihat kekuatan sinyal Wi-Fi, alamat IP, dan kapasitas memori.

---

## BAGIAN 7. Cara memakai aplikasi

### Bel manual (tab **Bel**)
1. Pilih **Suara** (atau *Nada bawaan* berupa bunyi ding-dong).
2. Atur **Lama berbunyi** (detik). Pilih **Sekali** untuk memutar lagu sampai selesai.
3. Tekan **Bunyikan sekarang**. Tekan **STOP** untuk menghentikan.
4. Perintah bisa terlambat 2–10 detik; ini normal karena ESP32 mengecek perintah secara berkala. Perintah yang tidak diambil dalam 60 detik (misalnya ESP32 mati) **dibatalkan**, supaya bel tidak berbunyi terlambat saat ESP32 menyala lagi.

### Unggah suara (tab **Suara**)
1. Pilih file `.mp3` atau `.wav` (maks. 12 MB), isi **Nama nada**, tekan **Unggah**.
2. Status di daftar akan berubah: *Menunggu ESP32* → *Mengunduh …%* → **Tersimpan di ESP32**. Bila gagal, alasannya tertulis (misalnya memori penuh).
3. Ikon ▶ memutar pratinjau di HP. Ikon pensil mengganti nama, ikon panah ganti mengganti file (nomor track dan jadwal tetap terhubung), tempat sampah menghapus.
4. File WAV harus format **PCM 16-bit**. Jika tidak bisa diputar, ubah dulu ke MP3 biasa.

### Jadwal (tab **Jadwal**)
1. Pilih profil: **Reguler**, **Jumat**, **Ujian**, **Libur**.
2. **Tambah jadwal**: pilih jam (24 jam), keterangan, hari berlaku, suara, dan lama berbunyi. Saklar di kanan baris untuk aktif/nonaktif.
3. Bagian **Profil tiap hari**: tentukan hari mana memakai profil apa (default: Senin–Kamis dan Sabtu = Reguler, Jumat = Jumat, Minggu = Libur).
4. Bagian **Tanggal khusus**: menimpa profil pada satu tanggal, misalnya libur nasional atau hari ujian.
5. Profil **Libur** dibiarkan kosong supaya bel tidak berbunyi.
6. Perubahan jadwal baru dipakai ESP32 setelah sinkron. Cek tab **Status**, baris *Sinkron jadwal terakhir* bertanda **Terbaru**.

---

## BAGIAN 8. Daftar uji sebelum dipakai sungguhan

Lakukan berurutan di hari sebelum dipakai:

- [ ] Login memakai PIN benar berhasil; PIN salah 5 kali mengunci 5 menit.
- [ ] Indikator **ESP32 online** muncul.
- [ ] Unggah 1 file mp3 pendek → status jadi **Tersimpan di ESP32**.
- [ ] Tekan **Bunyikan sekarang** → bel terdengar, **STOP** menghentikannya.
- [ ] Buat jadwal **2 menit dari sekarang** → bel berbunyi tepat **satu kali** pada menit itu.
- [ ] Tab **Status** → *Jam modul* tertulis *Tersinkron (NTP)*. Pastikan jam di Status sama dengan jam asli (WIB).
- [ ] Cabut internet/modem 10 menit saat ada jadwal → bel tetap berbunyi; aplikasi menampilkan *ESP32 offline*.
- [ ] Matikan lalu hidupkan ESP32 → tersambung lagi sendiri dalam < 1 menit.
- [ ] Cek relay menyala sebelum suara dan padam sesudahnya (tanpa beban 220 V dulu).

---

## BAGIAN 9. Jika ada masalah

| Gejala | Kemungkinan penyebab | Solusi |
|---|---|---|
| Aplikasi bilang `ADMIN_PIN belum diatur` | Variabel Vercel kosong/salah nama | Periksa nama persis (huruf besar, garis bawah), lalu **Redeploy** |
| Layar putih / error saat dibuka | Deploy gagal | Vercel → **Deployments** → klik yang gagal → baca *Build Logs*; kirim ke saya |
| Selalu *Belum terhubung* | Wi-Fi/kunci salah, atau ESP32 belum menyala | Buka Serial Monitor; cek SSID/password; pastikan Wi-Fi 2,4 GHz; cek `API_BASE` dan `DEVICE_KEY` |
| Serial Monitor tulis `HTTP 401` | `DEVICE_KEY` beda | Samakan dengan Vercel (tanpa spasi), unggah ulang firmware atau Redeploy |
| `HTTP 500` di aplikasi | Kunci Supabase salah, atau `schema.sql` belum dijalankan | Cek `SUPABASE_URL` dan kunci; jalankan ulang `schema.sql` (aman diulang) |
| Unggah suara gagal | File > 12 MB, bukan mp3/wav, atau memori ESP32 penuh | Perkecil file, hapus nada lama, atau pasang microSD |
| Status *Mengunduh* tak selesai | Wi-Fi lemah, atau bel sedang berbunyi (unduhan ditunda) | Dekatkan ke router; tunggu bel selesai |
| *Gagal: Checksum tidak cocok* | File rusak saat unduh | Otomatis diulang tiap 5 menit; jika terus, unggah ulang file |
| Tidak ada suara | Pengkabelan I2S salah, volume 0, atau relay aktif-LOW | Cek tabel sambungan; atur Volume di tab Status; ubah `RELAY_ACTIVE_HIGH` |
| Bel berbunyi di jam salah | Jam belum sinkron | Cek tab Status → *Jam modul*; pastikan UDP/NTP tidak diblokir (cadangannya jam dari server) |
| Jadwal tidak berbunyi setelah listrik padam dan internet mati | ESP32 tanpa baterai jam | Wajar & disengaja. Solusi: pasang modul **DS3231** (ubah `USE_DS3231` jadi `1` di `config.h`) |
| Ingin mengganti PIN | | Vercel → Settings → Environment Variables → ubah `ADMIN_PIN` → **Redeploy**. Semua sesi lama otomatis keluar |

---

## BAGIAN 10. Keamanan dan perawatan

- Simpan PIN, `DEVICE_KEY`, dan kunci Supabase di tempat aman. **Jangan kirim lewat chat atau media sosial.**
- Ganti PIN secara berkala atau saat ada pergantian petugas.
- Jika kunci Supabase tidak sengaja bocor: Supabase → *API keys* → buat ulang (rotate), lalu perbarui di Vercel dan **Redeploy**.
- Layanan gratis punya batas dan syarat penggunaan. Paket **Hobby Vercel** ditujukan untuk penggunaan non-komersial. Cek halaman harga/ketentuan terbaru sebelum dipakai rutin.
- Firmware memakai sambungan HTTPS **tanpa pemeriksaan sertifikat** (`TLS_INSECURE 1`). Untuk jaringan sekolah yang tidak dipercaya penuh, tanyakan ke saya cara mengaktifkan pemeriksaan sertifikat.
- Cadangkan folder proyek (atau cukup repo GitHub) dan catatan kunci Anda.

---

## Kosakata singkat

- **Repositori (repo):** folder proyek di GitHub.
- **Deploy:** memasang aplikasi agar bisa dibuka lewat alamat web.
- **Environment variable:** pengaturan rahasia yang tidak ditulis di kode.
- **Firmware:** program yang dijalankan di dalam ESP32.
- **PWA:** situs web yang bisa dipasang di layar utama HP seperti aplikasi.
- **NTP:** layanan internet penyedia jam yang tepat.
- **I2S:** jalur data audio digital dari ESP32 ke modul DAC.
