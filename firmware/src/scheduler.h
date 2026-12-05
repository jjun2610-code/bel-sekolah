// Logika jadwal bel: C++ murni (tanpa Arduino) supaya bisa diuji di komputer.
//   g++ -std=c++17 -I src test/test_scheduler.cpp -o /tmp/t && /tmp/t
#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <map>
#include <string>
#include <vector>

namespace bell {

struct Entry {
  std::string id, profile, label, audioId;
  int minute = 0;        // menit sejak 00:00 (WIB)
  uint8_t days = 0;      // bit0 = Minggu ... bit6 = Sabtu
  bool enabled = true;
  int duration = 10;     // detik; 0 = putar sekali sampai selesai
};

struct Schedule {
  std::string profileMap[7];                       // indeks 0 = Minggu
  std::map<std::string, std::string> overrides;    // "YYYY-MM-DD" -> profil
  std::vector<Entry> entries;                      // terurut menurut jam
  int version = 0;
};

struct LocalTime {
  int year, month, day, wday, hour, minute, second;  // month 1-12, wday 0=Minggu
};

inline int64_t stampOf(const LocalTime& t) {
  return (int64_t)t.year * 100000000LL + t.month * 1000000LL + t.day * 10000LL + t.hour * 100LL + t.minute;
}

inline std::string dateOf(const LocalTime& t) {
  char b[16];
  snprintf(b, sizeof b, "%04d-%02d-%02d", t.year, t.month, t.day);
  return b;
}

/** Profil yang berlaku: tanggal khusus menimpa profil hari. */
inline std::string profileFor(const Schedule& s, const LocalTime& t) {
  auto it = s.overrides.find(dateOf(t));
  if (it != s.overrides.end()) return it->second;
  const std::string& p = s.profileMap[t.wday % 7];
  return p.empty() ? "reguler" : p;
}

class Scheduler {
 public:
  // Toleransi: bila loop sempat tertahan (mis. akses kartu SD), bel menit sebelumnya
  // masih dibunyikan selama detik ke-0..LATE_GRACE_SEC-1 menit berikutnya.
  static constexpr int LATE_GRACE_SEC = 30;

  void setLastStamp(int64_t s) { last_ = s; }
  int64_t lastStamp() const { return last_; }

  /** Kembalikan entri yang harus berbunyi sekarang, atau nullptr. Maksimal SATU bel per menit. */
  const Entry* check(const Schedule& s, const LocalTime& now, const LocalTime& prev) {
    const int64_t st = stampOf(now);
    // jam mundur melewati hari terakhir bunyi (mis. RTC salah lalu dikoreksi) -> reset penanda
    if (last_ / 10000 > st / 10000) last_ = 0;
    const Entry* e = find(s, now);
    if (!e && now.second < LATE_GRACE_SEC) e = find(s, prev);
    return e;
  }

 private:
  int64_t last_ = 0;

  const Entry* find(const Schedule& s, const LocalTime& t) {
    const int64_t st = stampOf(t);
    if (st <= last_) return nullptr;  // menit ini (atau yang lebih baru) sudah dibunyikan
    const std::string profile = profileFor(s, t);
    const int minute = t.hour * 60 + t.minute;
    for (const Entry& e : s.entries) {
      if (!e.enabled || e.minute != minute || !(e.days & (1u << (t.wday % 7))) || e.profile != profile) continue;
      last_ = st;
      return &e;
    }
    return nullptr;
  }
};

}  // namespace bell
