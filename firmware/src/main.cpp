// Bel Sekolah Otomatis — firmware ESP32
//  core 1 (loop): jadwal, perintah manual, pemutar audio
//  core 0 (task cloud): heartbeat, konfigurasi, unduh audio
#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_sntp.h>
#include <sys/time.h>
#include "cloud.h"
#include "config.h"
#include "player.h"
#include "scheduler.h"
#include "shared.h"
#include "storage.h"

#if USE_DS3231
#include <RTClib.h>
static RTC_DS3231 rtc;
static bool rtcOk = false;
#endif

static Storage storage;
static Player player;
static Preferences prefs;
static bell::Scheduler scheduler;
static String seenCmds;  // id perintah yang sudah ditangani, dipisah koma (maks 8), disimpan di NVS

/* ---------------------------------------------------------------- waktu */
static void onNtpSync(struct timeval*) {
  G.timeSrc = TS_NTP;
  G.ntpJustSynced = true;
}

static bell::LocalTime toLocal(time_t t) {
  struct tm x;
  localtime_r(&t, &x);
  return {x.tm_year + 1900, x.tm_mon + 1, x.tm_mday, x.tm_wday, x.tm_hour, x.tm_min, x.tm_sec};
}

static void setupTime() {
  setenv("TZ", TZ_WIB, 1);
  tzset();
#if USE_DS3231
  Wire.begin(PIN_RTC_SDA, PIN_RTC_SCL);
  rtcOk = rtc.begin();
  if (rtcOk && !rtc.lostPower()) {
    struct timeval tv = {(time_t)rtc.now().unixtime(), 0};  // RTC menyimpan UTC
    settimeofday(&tv, nullptr);
    G.timeSrc = TS_RTC;
    LOGF("Jam dari RTC DS3231");
  } else if (rtcOk) {
    LOGF("RTC kehilangan daya, menunggu NTP");
  }
#endif
  sntp_set_time_sync_notification_cb(onNtpSync);
  configTzTime(TZ_WIB, NTP_1, NTP_2, NTP_3);
}

/* ---------------------------------------------------------------- perintah manual */
static bool alreadySeen(const String& id) { return seenCmds.indexOf(id) >= 0; }

static void markSeen(const String& id) {
  seenCmds = id + (seenCmds.length() ? "," + seenCmds : "");
  // simpan 8 id terbaru (tiap UUID 36 karakter + koma)
  while (seenCmds.length() > 8 * 37) {
    const int p = seenCmds.lastIndexOf(',');
    if (p < 0) break;
    seenCmds.remove(p);
  }
  prefs.putString("seen", seenCmds);
}

static void handleCommands() {
  std::vector<Command> cmds;
  {
    std::lock_guard<std::mutex> lk(G.m);
    if (G.commands.empty()) return;
    cmds.swap(G.commands);
  }
  for (const auto& c : cmds) {
    if (alreadySeen(c.id)) {  // sudah dijalankan: server masih mengirim karena ack belum sampai
      queueAck(c.id, "received", "duplikat diabaikan");
      continue;
    }
    markSeen(c.id);
    queueAck(c.id, "received");
    if (c.type == "stop") {
      player.stop("dihentikan");
      logEvent("manual", "stop", "STOP dari aplikasi", c.id);
      queueAck(c.id, "done");
    } else if (c.type == "ring" && !G.espOutput) {
      queueAck(c.id, "ignored", "suara ESP32 dimatikan di aplikasi");
    } else if (c.type == "ring") {
      String label = "Bel manual";
      if (c.audioId.length()) {
        AudioItem it;
        if (G.findAudio(c.audioId, it)) label = it.name;
      }
      player.start(c.audioId, c.duration, label, c.id, "manual");
    } else {
      queueAck(c.id, "failed", "perintah tidak dikenal");
    }
  }
}

/* ---------------------------------------------------------------- jadwal */
static void runSchedule() {
  if (!timeValid() || G.timeSrc == TS_NONE) return;  // jangan membunyikan bel dengan jam yang belum benar
  const time_t now = time(nullptr);
  const bell::LocalTime t = toLocal(now), prev = toLocal(now - 60);

  String audioId, label;
  int duration = 0;
  int64_t stamp = 0;
  bool fire = false;
  {
    std::lock_guard<std::mutex> lk(G.m);
    // check() tetap dipanggil di mode manual supaya menit yang lewat tercatat dan tidak
    // berbunyi terlambat saat mode dikembalikan ke otomatis
    const bell::Entry* e = scheduler.check(G.schedule, t, prev);
    if (e && G.autoMode && G.espOutput) {
      fire = true;
      audioId = e->audioId.c_str();
      label = e->label.length() ? e->label.c_str() : "Bel";
      label += " ";
      char hm[8];
      snprintf(hm, sizeof hm, "%02d:%02d", e->minute / 60, e->minute % 60);
      label += hm;
      duration = e->duration;
      stamp = scheduler.lastStamp();
    }
  }
  if (!fire) return;
  player.start(audioId, duration, label, "", "schedule");
  prefs.putULong64("lastfire", (uint64_t)stamp);  // bertahan saat reboot di menit yang sama (ditulis setelah bel mulai agar tak menunda bunyi)
}

/* ---------------------------------------------------------------- setup / loop */
static void wifiConnect() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);
  WiFi.setHostname("bel-sekolah");
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void setup() {
  Serial.begin(115200);
  delay(200);
  LOGF("Bel Sekolah fw %s", FW_VERSION);
  pinMode(PIN_LED, OUTPUT);

  prefs.begin("bel", false);
  seenCmds = prefs.getString("seen", "");
  scheduler.setLastStamp((int64_t)prefs.getULong64("lastfire", 0));

  if (!storage.begin()) LOGF("PERINGATAN: penyimpanan tidak tersedia");
  cloudLoadCached(storage);  // jadwal tetap jalan walau internet mati saat boot

  player.onFinished = [](const String& cmdId, const char* why) {
    if (cmdId.length()) queueAck(cmdId, "done", why);
  };
  player.begin(&storage);

  setupTime();
  wifiConnect();
  cloudStart(&storage, &player);
  logEvent("system", "boot", String("Modul menyala, fw ") + FW_VERSION);
}

void loop() {
  static uint32_t lastSched = 0, lastVol = 0, lastLed = 0;
  const uint32_t ms = millis();

  player.tick();
  handleCommands();

  if (ms - lastSched >= 300) {
    lastSched = ms;
    runSchedule();
  }
  if (ms - lastVol >= 1000) {
    lastVol = ms;
    int v;
    { std::lock_guard<std::mutex> lk(G.m); v = G.volume; }
    player.setVolume(v);
  }

  if (G.ntpJustSynced) {
    G.ntpJustSynced = false;
    logEvent("system", "time_synced", "Jam disinkronkan lewat NTP (WIB)");
#if USE_DS3231
    if (rtcOk) rtc.adjust(DateTime((uint32_t)time(nullptr)));
#endif
  }

  if (ms - lastLed >= 500) {  // LED: kedip lambat = belum online, menyala = online
    lastLed = ms;
    static bool on = false;
    on = !on;
    digitalWrite(PIN_LED, WiFi.status() == WL_CONNECTED ? HIGH : (on ? HIGH : LOW));
  }
  delay(2);
}
