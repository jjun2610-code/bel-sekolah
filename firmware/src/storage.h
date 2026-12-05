// Penyimpanan lokal: LittleFS selalu dipakai untuk konfigurasi cadangan;
// audio disimpan di kartu microSD bila ada, jika tidak di LittleFS.
#pragma once
#include <Arduino.h>
#include <FS.h>
#include <mutex>
#include <vector>
#include "shared.h"

// Semua akses berkas (unduh, putar, hapus) memakai kunci ini karena dipakai dua task.
extern std::recursive_mutex gFsLock;

class Storage {
 public:
  bool begin();
  fs::FS& audioFs() { return *_audio; }
  const char* kind() const { return _sd ? "sd" : "littlefs"; }
  uint64_t total();
  uint64_t used();
  uint64_t freeBytes();

  // Nama berkas memakai 8 karakter pertama id (format 8.3) agar aman di kartu SD FAT tanpa nama panjang.
  static String stem(const String& id) { return id.substring(0, 8); }
  String audioPath(const String& id, const String& ext) const { return "/audio/" + stem(id) + "." + ext; }
  String tmpPath(const String& id) const { return "/audio/" + stem(id) + ".tmp"; }
  String markerPath(const String& id) const { return "/audio/" + stem(id) + ".ok"; }

  bool hasFile(const AudioItem& it);   // ada & ukurannya cocok (cepat, dipakai pemutar)
  bool isVerified(const AudioItem& it);  // + penanda checksum cocok (dipakai pengunduh)
  void writeMarker(const AudioItem& it);
  void removeAudio(const String& id);
  void prune(const std::vector<AudioItem>& keep);  // hapus berkas yatim

  bool saveConfig(const String& json);
  bool loadConfig(String& json);

 private:
  fs::FS* _audio = nullptr;
  bool _sd = false;
};

// SHA-256 bertahap (mbedtls)
struct Sha256 {
  Sha256();
  ~Sha256();
  void reset();
  void update(const uint8_t* d, size_t n);
  String hex();  // menyelesaikan hash
 private:
  void* _ctx;
};
