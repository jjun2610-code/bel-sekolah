// Data yang dipakai bersama oleh task cloud (core 0) dan loop utama (core 1).
#pragma once
#include <Arduino.h>
#include <map>
#include <mutex>
#include <vector>
#include "scheduler.h"

struct AudioItem {
  String id, name, ext, sha256, url;
  int trackNo = 0;
  uint32_t size = 0;
};
struct Command { String id, type, audioId; int duration = 10; };
struct Event { uint32_t ts; String source, event, message, ref; };
struct Ack { String id, status, message; };
struct AStatus { String id, status, error; int progress = 0; };

enum TimeSrc : uint8_t { TS_NONE = 0, TS_RTC = 1, TS_CLOUD = 2, TS_NTP = 3 };

struct Shared {
  std::mutex m;  // melindungi semua anggota non-volatile di bawah
  bell::Schedule schedule;
  std::vector<AudioItem> library;
  int volume = 80;
  bool espOutput = true;       // false = ESP32 diam: jadwal dan perintah ring diabaikan
  bool autoMode = true;       // false = mode manual: jadwal tidak membunyikan bel
  int version = 0;            // versi konfigurasi yang sedang dipakai
  bool configApplied = false;  // dilaporkan sekali setelah konfigurasi baru diterapkan
  bool forceConfig = false;    // paksa ambil ulang (mis. URL unduhan kedaluwarsa)
  std::vector<Event> events;
  std::vector<Ack> acks;
  std::vector<AStatus> astatus;
  std::vector<Command> commands;
  std::map<String, String> reported;  // id audio -> status:progres terakhir yang dilaporkan
  String playingLabel;

  volatile bool playing = false;
  volatile TimeSrc timeSrc = TS_NONE;
  volatile bool ntpJustSynced = false;
  volatile int nextPollMs = 10000;

  bool findAudio(const String& id, AudioItem& out);
};
extern Shared G;

inline bool timeValid() { return time(nullptr) > 1700000000; }
const char* timeSrcName(TimeSrc s);

void logEvent(const char* source, const char* event, const String& message, const String& ref = "");
void queueAck(const String& commandId, const char* status, const String& message = "");
void setAudioStatus(const String& audioId, const char* status, int progress = 0, const String& error = "");
