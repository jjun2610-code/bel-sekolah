// Pemutar bel: relay -> I2S (MAX98357A). Tanpa blocking; panggil tick() sesering mungkin dari loop().
#pragma once
#include <Arduino.h>
#include <functional>
#include "storage.h"

class AudioFileSourceFS;
class AudioGenerator;
class AudioOutputI2S;

class Player {
 public:
  void begin(Storage* st);
  /** audioId kosong / berkas tidak ada -> nada bawaan. durationSec 0 = sekali putar sampai selesai. */
  bool start(const String& audioId, int durationSec, const String& label, const String& cmdId, const char* source);
  void stop(const char* why);
  void tick();
  void setVolume(int pct);
  bool active() const { return _state == WARMUP || _state == PLAY; }
  bool busy() const { return _state != IDLE; }
  // dipanggil saat bel selesai/dihentikan: (commandId, alasan)
  std::function<void(const String&, const char*)> onFinished;

 private:
  enum State : uint8_t { IDLE, WARMUP, PLAY, COOLDOWN };
  Storage* _st = nullptr;
  AudioOutputI2S* _out = nullptr;
  AudioFileSourceFS* _src = nullptr;
  AudioGenerator* _gen = nullptr;
  State _state = IDLE;
  bool _beep = false;
  bool _relayOn = false;
  String _path, _ext, _label, _cmdId;
  int _dur = 0;
  uint32_t _t0 = 0, _playStart = 0, _openedAt = 0;
  uint32_t _beepN = 0;
  float _phase = 0;

  void relay(bool on);
  bool openSource();
  void closeSource();
  void tickBeep();
  void finish(const char* why);
};
