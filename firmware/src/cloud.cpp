#include "cloud.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <memory>
#include <sys/time.h>
#include "config.h"
#include "config_parse.h"

static Storage* gSt = nullptr;
static Player* gPl = nullptr;
static bool gNeedPrune = false;
static std::map<String, uint32_t> gRetryAt;  // id audio -> waktu (millis) boleh dicoba lagi

/* ---------------------------------------------------------------- HTTP */
static int httpCall(bool post, const String& url, const String& body, String& out) {
  WiFiClientSecure sc;
  WiFiClient pc;
  HTTPClient http;
  http.setTimeout(15000);
  http.setConnectTimeout(10000);
  http.setReuse(false);
  const bool tls = url.startsWith("https");
  if (tls) {
#if TLS_INSECURE
    sc.setInsecure();
#endif
    http.begin(sc, url);
  } else {
    http.begin(pc, url);
  }
  http.addHeader("x-device-key", DEVICE_KEY);
  http.addHeader("x-device-id", DEVICE_ID);
  int code;
  if (post) {
    http.addHeader("Content-Type", "application/json");
    code = http.POST(body);
  } else {
    code = http.GET();
  }
  if (code > 0) out = http.getString();
  http.end();
  return code;
}

/* ---------------------------------------------------------------- konfigurasi */
static bool applyConfig(const JsonDocument& doc, const String& raw, bool persist) {
  bell::Schedule sc;
  std::vector<AudioItem> lib;
  int vol = 80;
  bool autoMode = true, espOutput = true;
  if (!parseConfig(doc, sc, lib, vol, autoMode, espOutput)) { LOGF("konfigurasi tidak valid, diabaikan"); return false; }
  {
    std::lock_guard<std::mutex> lk(G.m);
    G.schedule = std::move(sc);
    G.library = lib;
    G.volume = vol;
    G.autoMode = autoMode;
    G.espOutput = espOutput;
    G.version = doc["config_version"] | 0;
    if (persist) G.configApplied = true;
  }
  if (persist) {
    if (!gSt->saveConfig(raw)) LOGF("gagal menyimpan konfigurasi cadangan");
    gNeedPrune = true;  // berkas yatim dihapus oleh syncAudio() saat pemutar diam
  }
  LOGF("konfigurasi v%d diterapkan: %u jadwal, %u nada, volume %d, mode %s", G.version, (unsigned)G.schedule.entries.size(), (unsigned)lib.size(), vol, autoMode ? "otomatis" : "manual");
  return true;
}

void cloudLoadCached(Storage& st) {
  String raw;
  if (!st.loadConfig(raw)) { LOGF("belum ada konfigurasi cadangan"); return; }
  JsonDocument doc;
  if (deserializeJson(doc, raw)) { LOGF("konfigurasi cadangan rusak"); return; }
  gSt = &st;
  applyConfig(doc, raw, false);
}

static bool fetchConfig() {
  String raw;
  int code = httpCall(false, String(API_BASE) + "/api/device/config", "", raw);
  if (code != 200) { LOGF("GET config gagal: %d", code); return false; }
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, raw);
  if (err || !(doc["ok"] | false)) { LOGF("config bukan JSON valid"); return false; }
  return applyConfig(doc, raw, true);
}

/* ---------------------------------------------------------------- sinkronisasi / heartbeat */
// Mengirim status + laporan, menerima perintah. needConfig = versi di server berbeda.
static bool doSync(bool& needConfig) {
  JsonDocument body;
  size_t nE, nA, nS;
  bool applied;
  {
    std::lock_guard<std::mutex> lk(G.m);
    nE = G.events.size(); nA = G.acks.size(); nS = G.astatus.size();
    applied = G.configApplied;
    body["config_version"] = G.version;
    JsonArray ev = body["events"].to<JsonArray>();
    for (const auto& e : G.events) {
      JsonObject o = ev.add<JsonObject>();
      o["ts"] = e.ts; o["source"] = e.source; o["event"] = e.event; o["message"] = e.message; o["ref"] = e.ref;
    }
    JsonArray ak = body["acks"].to<JsonArray>();
    for (const auto& a : G.acks) {
      JsonObject o = ak.add<JsonObject>();
      o["command_id"] = a.id; o["status"] = a.status; o["message"] = a.message;
    }
    JsonArray as = body["audio_status"].to<JsonArray>();
    for (const auto& s : G.astatus) {
      JsonObject o = as.add<JsonObject>();
      o["audio_id"] = s.id; o["status"] = s.status; o["progress"] = s.progress; o["error"] = s.error;
    }
    JsonObject pl = body["player"].to<JsonObject>();
    pl["playing"] = (bool)G.playing; pl["label"] = G.playingLabel;
  }
  if (applied) body["config_applied"] = true;
  body["fw"] = FW_VERSION;
  body["ip"] = WiFi.localIP().toString();
  body["ssid"] = WiFi.SSID();
  body["rssi"] = WiFi.RSSI();
  body["uptime_s"] = millis() / 1000;
  JsonObject tm = body["time"].to<JsonObject>();
  tm["epoch"] = timeValid() ? (uint32_t)time(nullptr) : 0;
  tm["synced"] = timeValid() && G.timeSrc != TS_NONE;
  tm["source"] = timeSrcName(G.timeSrc);
  JsonObject st = body["storage"].to<JsonObject>();
  st["kind"] = gSt->kind(); st["total"] = (double)gSt->total(); st["used"] = (double)gSt->used();

  String payload, raw;
  serializeJson(body, payload);
  int code = httpCall(true, String(API_BASE) + "/api/device/sync", payload, raw);
  if (code != 200) { LOGF("POST sync gagal: %d", code); return false; }
  JsonDocument resp;
  if (deserializeJson(resp, raw) || !(resp["ok"] | false)) { LOGF("balasan sync tidak valid"); return false; }

  {  // laporan terkirim -> buang dari antrean (yang baru masuk selama proses tetap ada)
    std::lock_guard<std::mutex> lk(G.m);
    G.events.erase(G.events.begin(), G.events.begin() + std::min(nE, G.events.size()));
    G.acks.erase(G.acks.begin(), G.acks.begin() + std::min(nA, G.acks.size()));
    G.astatus.erase(G.astatus.begin(), G.astatus.begin() + std::min(nS, G.astatus.size()));
    if (applied) G.configApplied = false;
    for (JsonObjectConst c : resp["commands"].as<JsonArrayConst>()) {
      Command cmd;
      cmd.id = (const char*)(c["command_id"] | "");
      cmd.type = (const char*)(c["type"] | "");
      cmd.audioId = (const char*)(c["audio_id"] | "");
      cmd.duration = c["duration_sec"] | 10;
      if (cmd.id.length()) G.commands.push_back(cmd);
    }
  }

  // jam cadangan dari server bila NTP belum berhasil (mis. UDP 123 diblokir jaringan sekolah)
  const long srv = resp["server_epoch"] | 0L;
  if (srv > 1700000000 && G.timeSrc != TS_NTP) {
    const time_t cur = time(nullptr);
    if (!timeValid() || labs((long)cur - srv) > 2) {
      struct timeval tv = {(time_t)srv, 0};
      settimeofday(&tv, nullptr);
      if (G.timeSrc != TS_CLOUD) logEvent("system", "time_set", "Jam diatur dari server (NTP belum tersedia)");
      G.timeSrc = TS_CLOUD;
    }
  }

  int v = resp["config_version"] | 0;
  needConfig = (v != G.version);
  int poll = resp["next_poll_ms"] | 10000;
  G.nextPollMs = constrain(poll, 1500, 60000);
  return true;
}

/* ---------------------------------------------------------------- unduh audio */
enum DlResult { DL_OK, DL_FAIL, DL_DEFER };

static DlResult downloadAudio(const AudioItem& it) {
  if (it.url.length() == 0) { setAudioStatus(it.id, "failed", 0, "Menunggu HP sekolah"); return DL_FAIL; }
  const String tmp = gSt->tmpPath(it.id);
  FS& fs = gSt->audioFs();
  Sha256 sha;
  uint32_t offset = 0;

  {  // lanjutkan unduhan yang terputus: hash ulang bagian yang sudah ada.
     // Kunci berkas dilepas tiap potongan supaya pemutar (core 1) tidak pernah tertahan lama.
    File f;
    {
      std::lock_guard<std::recursive_mutex> lk(gFsLock);
      if (fs.exists(tmp)) f = fs.open(tmp, FILE_READ);
    }
    if (f) {
      const bool fits = (uint32_t)f.size() <= it.size;
      if (fits) {
        std::unique_ptr<uint8_t[]> b(new uint8_t[2048]);
        for (;;) {
          int n;
          {
            std::lock_guard<std::recursive_mutex> lk(gFsLock);
            n = f.read(b.get(), 2048);
          }
          if (n <= 0) break;
          sha.update(b.get(), n);
          offset += n;
          delay(1);
        }
      }
      std::lock_guard<std::recursive_mutex> lk(gFsLock);
      f.close();
      if (!fits) fs.remove(tmp);
    }
  }
  if (offset == 0 && gSt->freeBytes() < (uint64_t)it.size + DL_MIN_FREE) {
    setAudioStatus(it.id, "failed", 0, "Memori ESP32 penuh");
    logEvent("audio", "download_failed", "Memori penuh untuk " + it.name, it.id);
    return DL_FAIL;
  }

  setAudioStatus(it.id, "downloading", it.size ? (int)((uint64_t)offset * 100 / it.size) : 0);
  logEvent("audio", "download_start", "Mengunduh " + it.name, it.id);
  std::unique_ptr<uint8_t[]> buf(new uint8_t[4096]);
  int stalls = 0;

  while (offset < it.size) {
    if (gPl->busy()) return DL_DEFER;  // bel berbunyi: jangan ganggu akses kartu/flash
    const uint32_t before = offset;
    const uint32_t last = min<uint32_t>(it.size, offset + DL_SEGMENT) - 1;
    bool deferred = false;

    {  // klien TLS segmen ini dilepas sebelum doSync() agar tidak ada dua sesi TLS sekaligus di heap
      WiFiClientSecure sc;
      WiFiClient pc;
      HTTPClient http;
      http.setTimeout(15000);
      http.setConnectTimeout(10000);
      http.setReuse(false);
      if (it.url.startsWith("https")) {
#if TLS_INSECURE
        sc.setInsecure();
#endif
        http.begin(sc, it.url);
      } else {
        http.begin(pc, it.url);
      }
      http.addHeader("Range", "bytes=" + String(offset) + "-" + String(last));
      const int code = http.GET();
      if (code != 206 && code != 200) {
        http.end();
        LOGF("unduh %s: HTTP %d", it.name.c_str(), code);
        if (code == 400 || code == 401 || code == 403 || code == 404) G.forceConfig = true;  // URL kedaluwarsa -> minta yang baru
        setAudioStatus(it.id, "failed", 0, "HTTP " + String(code));
        return DL_FAIL;
      }
      int remain = http.getSize();  // panjang isi respons
      if (remain < 0) {  // tanpa Content-Length (chunked): aliran mentah akan merusak checksum
        http.end();
        setAudioStatus(it.id, "failed", 0, "Server tidak memberi ukuran file");
        return DL_FAIL;
      }
      if (code == 200 && offset > 0) {  // server mengabaikan Range: mulai dari awal
        std::lock_guard<std::recursive_mutex> lk(gFsLock);
        fs.remove(tmp);
        sha.reset();
        offset = 0;
      }
      WiFiClient* s = http.getStreamPtr();
      File f;
      {
        std::lock_guard<std::recursive_mutex> lk(gFsLock);
        f = fs.open(tmp, offset == 0 ? FILE_WRITE : FILE_APPEND);
      }
      if (!f) { http.end(); setAudioStatus(it.id, "failed", 0, "Tidak bisa menulis berkas"); return DL_FAIL; }

      uint32_t lastData = millis();
      bool ioFail = false;
      while (remain > 0 && (http.connected() || s->available())) {
        if (gPl->busy()) { deferred = true; break; }  // bel mulai di tengah unduhan: berhenti, lanjut nanti
        const int avail = s->available();
        const int n = avail > 0 ? s->readBytes(buf.get(), min(avail, 4096)) : 0;
        if (n <= 0) {
          if (millis() - lastData > 15000) { ioFail = true; break; }
          delay(2);
          continue;
        }
        lastData = millis();
        size_t w;
        {
          std::lock_guard<std::recursive_mutex> lk(gFsLock);
          w = f.write(buf.get(), n);
        }
        if ((int)w != n) { ioFail = true; break; }
        sha.update(buf.get(), n);
        offset += n;
        remain -= n;
        if (offset >= it.size) break;
      }
      {
        std::lock_guard<std::recursive_mutex> lk(gFsLock);
        f.close();
      }
      http.end();
      if (ioFail) { setAudioStatus(it.id, "failed", 0, "Koneksi terputus saat mengunduh"); return DL_FAIL; }
    }  // akhir blok segmen

    if (deferred) return DL_DEFER;
    if (offset == before) {  // respons kosong / tanpa kemajuan: jangan berputar selamanya
      if (++stalls >= 3) { setAudioStatus(it.id, "failed", 0, "Unduhan tidak berjalan"); return DL_FAIL; }
    } else {
      stalls = 0;
    }
    setAudioStatus(it.id, "downloading", (int)((uint64_t)offset * 100 / it.size));
    bool dummy = false;
    if (offset < it.size) doSync(dummy);  // laporkan progres antar-segmen
  }

  // verifikasi lalu pindahkan ke nama final
  const String got = sha.hex();
  if (!got.equalsIgnoreCase(it.sha256)) {
    std::lock_guard<std::recursive_mutex> lk(gFsLock);
    fs.remove(tmp);
    setAudioStatus(it.id, "failed", 0, "Checksum tidak cocok");
    logEvent("audio", "download_failed", "Checksum tidak cocok: " + it.name, it.id);
    return DL_FAIL;
  }
  if (gPl->busy()) return DL_DEFER;  // rename saat file lain diputar bisa berisiko di FAT; berkas .tmp utuh dipakai lagi nanti
  {
    std::lock_guard<std::recursive_mutex> lk(gFsLock);
    const String fin = gSt->audioPath(it.id, it.ext);
    fs.remove(fin);
    if (!fs.rename(tmp, fin)) {
      setAudioStatus(it.id, "failed", 0, "Gagal menyimpan berkas");
      return DL_FAIL;
    }
  }
  gSt->writeMarker(it);
  setAudioStatus(it.id, "stored", 100);
  logEvent("audio", "download_ok", "Tersimpan: " + it.name + " (" + String(it.size / 1024) + " KB)", it.id);
  return DL_OK;
}

/** Pastikan setiap nada di pustaka ada di memori; unduh yang belum ada / berubah. */
static void syncAudio() {
  if (gPl->busy()) return;  // jangan menyentuh kartu/flash saat bel berbunyi
  std::vector<AudioItem> lib;
  {
    std::lock_guard<std::mutex> lk(G.m);
    lib = G.library;
  }
  if (gNeedPrune) {  // hapus berkas yatim setelah konfigurasi baru (nada yang sudah dihapus dari aplikasi)
    gSt->prune(lib);
    gNeedPrune = false;
  }
  for (const auto& it : lib) {
    if (gPl->busy()) return;
    if (gSt->isVerified(it)) { setAudioStatus(it.id, "stored", 100); continue; }  // ukuran + checksum sama: lewati
    auto r = gRetryAt.find(it.id);
    if (r != gRetryAt.end() && (int32_t)(millis() - r->second) < 0) continue;
    DlResult res = downloadAudio(it);
    if (res == DL_FAIL) gRetryAt[it.id] = millis() + DL_RETRY_MS;
    else if (res == DL_DEFER) return;
    else gRetryAt.erase(it.id);
    bool dummy = false;
    doSync(dummy);  // kirim status segera
  }
}

/* ---------------------------------------------------------------- task */
static void cloudTask(void*) {
  int fails = 0;
  for (;;) {
    uint32_t wait = 5000;
    if (WiFi.status() == WL_CONNECTED) {
      bool needConfig = false;
      if (doSync(needConfig)) {
        fails = 0;
        if (needConfig || G.forceConfig) {
          if (fetchConfig()) G.forceConfig = false;
        }
        syncAudio();
        wait = G.nextPollMs;
      } else {
        fails++;
        wait = min(30000, 4000 * fails);
      }
    }
    vTaskDelay(pdMS_TO_TICKS(wait));
  }
}

void cloudStart(Storage* st, Player* pl) {
  gSt = st;
  gPl = pl;
  xTaskCreatePinnedToCore(cloudTask, "cloud", 20480, nullptr, 1, nullptr, 0);
}
