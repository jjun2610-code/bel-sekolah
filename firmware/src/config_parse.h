// Mengubah JSON dari GET /api/device/config menjadi struktur firmware.
#pragma once
#include <ArduinoJson.h>
#include <algorithm>
#include "shared.h"

inline bool parseConfig(const JsonDocument& d, bell::Schedule& sc, std::vector<AudioItem>& lib, int& volume, bool& autoMode, bool& espOutput) {
  if (!d["bell_schedule"].is<JsonObject>()) return false;
  sc = bell::Schedule();
  sc.version = d["config_version"] | 0;
  // mode "manual" mematikan jadwal otomatis; selain itu (termasuk konfigurasi lama) dianggap otomatis
  autoMode = strcmp(d["settings"]["mode"] | "auto", "manual") != 0;
  espOutput = d["settings"]["esp_output"] | true;  // false = suara hanya dari laptop/HP
  volume = d["settings"]["volume"] | 80;
  if (volume < 0) volume = 0;
  if (volume > 100) volume = 100;

  JsonObjectConst pm = d["bell_schedule"]["profile_map"].as<JsonObjectConst>();
  for (int i = 0; i < 7; i++) {
    const char* p = pm[String(i)] | "reguler";
    sc.profileMap[i] = p;
  }
  for (JsonPairConst kv : d["bell_schedule"]["overrides"].as<JsonObjectConst>()) {
    const char* v = kv.value().as<const char*>();
    if (v) sc.overrides[kv.key().c_str()] = v;
  }
  for (JsonObjectConst e : d["bell_schedule"]["entries"].as<JsonArrayConst>()) {
    bell::Entry en;
    en.id = (const char*)(e["id"] | "");
    en.profile = (const char*)(e["profile"] | "reguler");
    en.label = (const char*)(e["label"] | "");
    en.audioId = (const char*)(e["audio_id"] | "");
    en.enabled = e["enabled"] | true;
    en.duration = e["duration_sec"] | 10;
    const char* t = e["time"] | "00:00";
    if (strlen(t) != 5 || t[2] != ':') continue;  // lewati data rusak
    en.minute = atoi(t) * 60 + atoi(t + 3);
    for (JsonVariantConst day : e["days"].as<JsonArrayConst>()) {
      int dd = day.as<int>();
      if (dd >= 0 && dd <= 6) en.days |= (uint8_t)(1u << dd);
    }
    sc.entries.push_back(en);
  }
  std::stable_sort(sc.entries.begin(), sc.entries.end(),
                   [](const bell::Entry& a, const bell::Entry& b) { return a.minute < b.minute; });

  lib.clear();
  for (JsonObjectConst a : d["audio_library"].as<JsonArrayConst>()) {
    AudioItem it;
    it.id = (const char*)(a["id"] | "");
    it.name = (const char*)(a["name"] | "");
    it.ext = (const char*)(a["ext"] | "mp3");
    it.sha256 = (const char*)(a["sha256"] | "");
    it.url = (const char*)(a["download_url"] | "");
    it.trackNo = a["track_no"] | 0;
    it.size = a["size_bytes"] | 0u;
    if (it.id.length() && (it.ext == "mp3" || it.ext == "wav") && it.size > 0) lib.push_back(it);
  }
  return true;
}
