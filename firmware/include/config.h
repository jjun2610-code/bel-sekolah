#pragma once
#include <Arduino.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Salin include/secrets.example.h menjadi include/secrets.h lalu isi Wi-Fi, API_BASE, dan DEVICE_KEY."
#endif

#ifndef FW_VERSION
#define FW_VERSION "1.0.0"
#endif

// ---------------------------------------------------------------- pin (ESP32 DevKit)
// I2S -> MAX98357A
#define PIN_I2S_BCLK   26   // BCLK
#define PIN_I2S_LRC    25   // LRC / WS
#define PIN_I2S_DOUT   22   // DIN
// Kartu microSD (SPI bawaan VSPI). Bila tidak terpasang, audio disimpan di LittleFS.
#define PIN_SD_CS      5
#define PIN_SD_SCK     18
#define PIN_SD_MISO    19
#define PIN_SD_MOSI    23
// Relay ke amplifier / sound system sekolah
#define PIN_RELAY      27
#define RELAY_ACTIVE_HIGH 1      // 0 bila modul relay aktif-LOW
#define RELAY_LEAD_MS  400       // relay menyala sebelum suara (hindari bunyi "tok" dan suara terpotong)
#define RELAY_TAIL_MS  600       // relay tetap menyala sesudah suara selesai
// LED status bawaan
#define PIN_LED        2

// RTC DS3231 opsional (I2C: SDA=21, SCL=22 bentrok dengan DOUT; di sini SDA=21, SCL=17).
// Berguna agar jadwal tetap akurat bila listrik padam saat internet juga mati.
#define USE_DS3231     0
#define PIN_RTC_SDA    21
#define PIN_RTC_SCL    17

// ---------------------------------------------------------------- perilaku
#define TZ_WIB         "WIB-7"   // POSIX TZ: UTC+7 tanpa DST
#define NTP_1          "pool.ntp.org"
#define NTP_2          "time.google.com"
#define NTP_3          "id.pool.ntp.org"
#define DL_SEGMENT     (1024UL * 1024UL)   // unduh per 1 MB (HTTP Range) agar progres bisa dilaporkan
#define DL_MIN_FREE    (32UL * 1024UL)     // sisakan ruang kosong di memori
#define DL_RETRY_MS    (5UL * 60UL * 1000UL)
#define BEEP_DEFAULT_SEC 5                 // lama nada bawaan bila durasi = 0

// TLS: 1 = tidak memeriksa sertifikat server (mudah, tapi kunci perangkat bisa disadap oleh
// penyerang di jaringan yang sama). Isi 0 dan sematkan CA root bila sekolah butuh keamanan penuh.
// Integritas file audio tetap dijaga lewat checksum SHA-256.
#define TLS_INSECURE   1

#define LOGF(fmt, ...) Serial.printf("[%lu] " fmt "\n", (unsigned long)millis(), ##__VA_ARGS__)
