// Uji logika jadwal di komputer (tanpa ESP32):
//   cd firmware && g++ -std=c++17 -Wall -Wextra -I src test/test_scheduler.cpp -o /tmp/t_sched && /tmp/t_sched
#include <cassert>
#include <cstdio>
#include "scheduler.h"

using namespace bell;

static int fails = 0;
#define CHECK(c) do { if (!(c)) { printf("GAGAL baris %d: %s\n", __LINE__, #c); fails++; } } while (0)

static LocalTime T(int y, int m, int d, int wday, int h, int mi, int s = 0) { return {y, m, d, wday, h, mi, s}; }

static Entry E(const char* id, const char* profile, int h, int m, uint8_t days = 0b1111110, bool en = true) {
  Entry e; e.id = id; e.profile = profile; e.minute = h * 60 + m; e.days = days; e.enabled = en; return e;
}

static Schedule base() {
  Schedule s;
  const char* map[7] = {"libur", "reguler", "reguler", "reguler", "reguler", "jumat", "reguler"};
  for (int i = 0; i < 7; i++) s.profileMap[i] = map[i];
  s.entries = {E("masuk", "reguler", 7, 0), E("istirahat", "reguler", 9, 30), E("pulang-jumat", "jumat", 11, 0, 1 << 5)};
  return s;
}

int main() {
  // 2026-11-19 adalah Kamis (wday 4)
  {
    Schedule s = base(); Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 19, 4, 6, 59, 59), T(2026, 11, 19, 4, 6, 58, 59)) == nullptr);
    const Entry* e = sc.check(s, T(2026, 11, 19, 4, 7, 0, 0), T(2026, 11, 19, 4, 6, 59, 0));
    CHECK(e && e->id == "masuk");
    // tidak bunyi ganda dalam menit yang sama, berapa kali pun dicek
    for (int sec = 0; sec < 60; sec++) CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0, sec), T(2026, 11, 19, 4, 6, 59, sec)) == nullptr);
    // menit berikutnya tidak ada bel
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 1, 0), T(2026, 11, 19, 4, 7, 0, 0)) == nullptr);
  }
  { // loop sempat tertahan: bel menit lalu masih dibunyikan (detik < 30), tetapi tidak jika terlalu telat
    Schedule s = base(); Scheduler sc;
    const Entry* e = sc.check(s, T(2026, 11, 19, 4, 7, 1, 10), T(2026, 11, 19, 4, 7, 0, 10));
    CHECK(e && e->id == "masuk");
    Scheduler sc2;
    CHECK(sc2.check(s, T(2026, 11, 19, 4, 7, 1, 45), T(2026, 11, 19, 4, 7, 0, 45)) == nullptr);
  }
  { // dua jadwal di menit yang sama: hanya satu bunyi
    Schedule s = base(); s.entries.push_back(E("kembar", "reguler", 7, 0)); Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59)) != nullptr);
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0, 5), T(2026, 11, 19, 4, 6, 59, 5)) == nullptr);
  }
  { // profil per hari: Jumat memakai profil "jumat", bel reguler tidak bunyi
    Schedule s = base(); Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 20, 5, 7, 0), T(2026, 11, 20, 5, 6, 59)) == nullptr);
    const Entry* e = sc.check(s, T(2026, 11, 20, 5, 11, 0), T(2026, 11, 20, 5, 10, 59));
    CHECK(e && e->id == "pulang-jumat");
  }
  { // Minggu = libur
    Schedule s = base(); Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 22, 0, 7, 0), T(2026, 11, 22, 0, 6, 59)) == nullptr);
  }
  { // tanggal khusus menimpa profil hari
    Schedule s = base(); s.overrides["2026-11-19"] = "libur"; Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59)) == nullptr);
    s.overrides["2026-11-19"] = "jumat"; s.entries.push_back(E("khusus", "jumat", 7, 0, 0b1111111));
    const Entry* e = sc.check(s, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59));
    CHECK(e && e->id == "khusus");
  }
  { // nonaktif tidak bunyi; hari tak termasuk tidak bunyi
    Schedule s = base(); s.entries[0].enabled = false; Scheduler sc;
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59)) == nullptr);
    Schedule s2 = base(); s2.entries[0].days = 1 << 1;  // hanya Senin
    Scheduler sc2;
    CHECK(sc2.check(s2, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59)) == nullptr);
  }
  { // tengah malam: bel 00:00 yang tertahan dicek lewat prev = hari kemarin 23:59
    Schedule s; for (int i = 0; i < 7; i++) s.profileMap[i] = "reguler";
    s.entries = {E("tengah", "reguler", 23, 59, 0b1111111)}; Scheduler sc;
    const Entry* e = sc.check(s, T(2026, 11, 20, 5, 0, 0, 5), T(2026, 11, 19, 4, 23, 59, 5));
    CHECK(e && e->id == "tengah");
  }
  { // penanda tersimpan: reboot di menit yang sama tidak membunyikan ulang
    Schedule s = base(); Scheduler sc; sc.setLastStamp(stampOf(T(2026, 11, 19, 4, 7, 0)));
    CHECK(sc.check(s, T(2026, 11, 19, 4, 7, 0, 3), T(2026, 11, 19, 4, 6, 59, 3)) == nullptr);
    const Entry* e = sc.check(s, T(2026, 11, 19, 4, 9, 30), T(2026, 11, 19, 4, 9, 29));
    CHECK(e && e->id == "istirahat");
  }
  { // jam dikoreksi mundur ke hari sebelumnya: penanda di-reset, bel hari itu tetap bunyi
    Schedule s = base(); Scheduler sc; sc.setLastStamp(stampOf(T(2030, 1, 1, 2, 7, 0)));
    const Entry* e = sc.check(s, T(2026, 11, 19, 4, 7, 0), T(2026, 11, 19, 4, 6, 59));
    CHECK(e && e->id == "masuk");
  }

  if (fails) { printf("%d pengecekan gagal\n", fails); return 1; }
  puts("semua uji jadwal lulus");
  return 0;
}
