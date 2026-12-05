#include "shared.h"
#include "config.h"

Shared G;

bool Shared::findAudio(const String& id, AudioItem& out) {
  std::lock_guard<std::mutex> lk(m);
  for (const auto& a : library) if (a.id == id) { out = a; return true; }
  return false;
}

const char* timeSrcName(TimeSrc s) {
  switch (s) {
    case TS_NTP: return "ntp";
    case TS_CLOUD: return "cloud";
    case TS_RTC: return "rtc";
    default: return "none";
  }
}

void logEvent(const char* source, const char* event, const String& message, const String& ref) {
  LOGF("event %s/%s: %s", source, event, message.c_str());
  std::lock_guard<std::mutex> lk(G.m);
  if (G.events.size() >= 30) G.events.erase(G.events.begin());
  G.events.push_back({timeValid() ? (uint32_t)time(nullptr) : 0u, source, event, message, ref});
}

void queueAck(const String& commandId, const char* status, const String& message) {
  std::lock_guard<std::mutex> lk(G.m);
  if (G.acks.size() >= 20) G.acks.erase(G.acks.begin());
  G.acks.push_back({commandId, status, message});
}

void setAudioStatus(const String& audioId, const char* status, int progress, const String& error) {
  std::lock_guard<std::mutex> lk(G.m);
  const String key = String(status) + ":" + progress + ":" + error;
  auto it = G.reported.find(audioId);
  if (it != G.reported.end() && it->second == key) return;  // tidak berubah
  G.reported[audioId] = key;
  for (auto& s : G.astatus) {
    if (s.id == audioId) { s.status = status; s.progress = progress; s.error = error; return; }
  }
  if (G.astatus.size() >= 40) G.astatus.erase(G.astatus.begin());
  G.astatus.push_back({audioId, status, error, progress});
}
