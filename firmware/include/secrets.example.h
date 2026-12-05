// Salin file ini menjadi  secrets.h  lalu isi. secrets.h sudah di-.gitignore (jangan di-commit).
#pragma once

#define WIFI_SSID   "NamaWiFiSekolah"
#define WIFI_PASS   "PasswordWiFi"

// Alamat aplikasi di Vercel, TANPA garis miring di akhir.
#define API_BASE    "https://nama-proyek-anda.vercel.app"

// Harus sama persis dengan DEVICE_KEY di Environment Variables Vercel.
#define DEVICE_KEY  "ganti-dengan-kunci-rahasia-panjang"

// Nama perangkat (huruf, angka, - dan _). Satu sekolah = satu perangkat "bel-utama".
#define DEVICE_ID   "bel-utama"
