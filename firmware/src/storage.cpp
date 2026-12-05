#include "storage.h"
#include <LittleFS.h>
#include <SD.h>
#include <SPI.h>
#include "config.h"
#include "mbedtls/sha256.h"

std::recursive_mutex gFsLock;

/* ---------------------------------------------------------------- SHA-256 */
Sha256::Sha256() {
  _ctx = new mbedtls_sha256_context;
  mbedtls_sha256_init((mbedtls_sha256_context*)_ctx);
  reset();
}
Sha256::~Sha256() {
  mbedtls_sha256_free((mbedtls_sha256_context*)_ctx);
  delete (mbedtls_sha256_context*)_ctx;
}
void Sha256::reset() { mbedtls_sha256_starts_ret((mbedtls_sha256_context*)_ctx, 0); }
void Sha256::update(const uint8_t* d, size_t n) { mbedtls_sha256_update_ret((mbedtls_sha256_context*)_ctx, d, n); }
String Sha256::hex() {
  uint8_t out[32];
  mbedtls_sha256_finish_ret((mbedtls_sha256_context*)_ctx, out);
  String s;
  s.reserve(64);
  char b[3];
  for (int i = 0; i < 32; i++) { snprintf(b, sizeof b, "%02x", out[i]); s += b; }
  return s;
}

/* ---------------------------------------------------------------- Storage */
bool Storage::begin() {
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  if (!LittleFS.begin(true)) {  // true = format otomatis bila belum pernah dipakai
    LOGF("LittleFS gagal dimount");
    return false;
  }
  SPI.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
  if (SD.begin(PIN_SD_CS, SPI, 20000000) && SD.cardType() != CARD_NONE) {
    _sd = true;
    _audio = &SD;
    LOGF("Kartu SD terdeteksi: %llu MB", SD.totalBytes() / 1048576ULL);
  } else {
    _audio = &LittleFS;
    LOGF("Tanpa kartu SD, audio disimpan di LittleFS (%u KB)", (unsigned)(LittleFS.totalBytes() / 1024));
  }
  if (!_audio->exists("/audio")) _audio->mkdir("/audio");
  return true;
}

uint64_t Storage::total() { std::lock_guard<std::recursive_mutex> lk(gFsLock); return _sd ? SD.totalBytes() : LittleFS.totalBytes(); }
uint64_t Storage::used() { std::lock_guard<std::recursive_mutex> lk(gFsLock); return _sd ? SD.usedBytes() : LittleFS.usedBytes(); }
uint64_t Storage::freeBytes() { uint64_t t = total(), u = used(); return t > u ? t - u : 0; }

bool Storage::hasFile(const AudioItem& it) {
  if (!_audio) return false;
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  File f = _audio->open(audioPath(it.id, it.ext), FILE_READ);
  if (!f) return false;
  bool ok = (uint32_t)f.size() == it.size;
  f.close();
  return ok;
}

bool Storage::isVerified(const AudioItem& it) {
  if (!hasFile(it)) return false;
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  File m = _audio->open(markerPath(it.id), FILE_READ);
  if (!m) return false;
  String s = m.readString();
  m.close();
  s.trim();
  return s.equalsIgnoreCase(it.sha256);
}

void Storage::writeMarker(const AudioItem& it) {
  if (!_audio) return;
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  File m = _audio->open(markerPath(it.id), FILE_WRITE);
  if (m) { m.print(it.sha256); m.close(); }
}

void Storage::removeAudio(const String& id) {
  if (!_audio) return;
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  for (const char* ext : {"mp3", "wav"}) _audio->remove(audioPath(id, ext));
  _audio->remove(tmpPath(id));
  _audio->remove(markerPath(id));
}

void Storage::prune(const std::vector<AudioItem>& keep) {
  if (!_audio) return;
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  std::vector<String> doomed;
  File dir = _audio->open("/audio");
  if (!dir || !dir.isDirectory()) return;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    String name = f.name();
    int slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    int dot = name.indexOf('.');
    String id = dot > 0 ? name.substring(0, dot) : name;
    bool wanted = false;
    for (const auto& a : keep) if (stem(a.id) == id) { wanted = true; break; }
    if (!wanted) doomed.push_back(name);
  }
  dir.close();
  for (const auto& n : doomed) { LOGF("hapus berkas yatim %s", n.c_str()); _audio->remove("/audio/" + n); }
}

bool Storage::saveConfig(const String& json) {
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  File f = LittleFS.open("/config.tmp", FILE_WRITE);
  if (!f) return false;
  size_t w = f.print(json);
  f.close();
  if (w != json.length()) { LittleFS.remove("/config.tmp"); return false; }
  LittleFS.remove("/config.json");
  return LittleFS.rename("/config.tmp", "/config.json");
}

bool Storage::loadConfig(String& json) {
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  File f = LittleFS.open("/config.json", FILE_READ);
  if (!f) return false;
  json = f.readString();
  f.close();
  return json.length() > 2;
}
