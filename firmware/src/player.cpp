#include "player.h"
#include <AudioFileSourceFS.h>
#include <AudioGeneratorMP3.h>
#include <AudioGeneratorWAV.h>
#include <AudioOutputI2S.h>
#include <math.h>
#include "config.h"

static const uint32_t BEEP_RATE = 22050;

void Player::begin(Storage* st) {
  _st = st;
  pinMode(PIN_RELAY, OUTPUT);
  relay(false);
  _out = new AudioOutputI2S(0, AudioOutputI2S::EXTERNAL_I2S);
  _out->SetPinout(PIN_I2S_BCLK, PIN_I2S_LRC, PIN_I2S_DOUT);
  setVolume(G.volume);
}

void Player::setVolume(int pct) {
  if (_out) _out->SetGain(constrain(pct, 0, 100) / 100.0f);
}

void Player::relay(bool on) {
  if (on == _relayOn) return;
  _relayOn = on;
  digitalWrite(PIN_RELAY, (on == (RELAY_ACTIVE_HIGH != 0)) ? HIGH : LOW);
}

bool Player::start(const String& audioId, int durationSec, const String& label, const String& cmdId, const char* source) {
  // bel baru menggantikan yang sedang berbunyi (relay dibiarkan menyala)
  if (_state == WARMUP || _state == PLAY) {
    closeSource();
    if (_cmdId.length() && onFinished) onFinished(_cmdId, "diganti");
  }
  _label = label;
  _cmdId = cmdId;
  _dur = durationSec;
  _path = "";
  _beep = false;

  if (audioId.length()) {
    AudioItem it;
    if (G.findAudio(audioId, it) && _st->hasFile(it)) {
      _path = _st->audioPath(it.id, it.ext);
      _ext = it.ext;
    } else {
      logEvent("audio", "audio_missing", "Nada belum ada di memori, memakai nada bawaan: " + label, audioId);
    }
  }
  relay(true);
  _state = WARMUP;
  _t0 = millis();
  {
    std::lock_guard<std::mutex> lk(G.m);
    G.playingLabel = label;
  }
  G.playing = true;
  logEvent(source, "ring_start", label + (_path.length() ? "" : " (nada bawaan)"), cmdId);
  return true;
}

bool Player::openSource() {
  _openedAt = millis();
  if (_path.length()) {
    std::lock_guard<std::recursive_mutex> lk(gFsLock);
    _src = new AudioFileSourceFS(_st->audioFs(), _path.c_str());
    _gen = _ext == "wav" ? (AudioGenerator*)new AudioGeneratorWAV() : (AudioGenerator*)new AudioGeneratorMP3();
    if (_gen->begin(_src, _out)) return true;
    logEvent("audio", "audio_error", "Gagal memutar berkas " + _path);
    closeSource();
  }
  // nada bawaan "ding-dong"
  _beep = true;
  _beepN = 0;
  _phase = 0;
  _out->SetRate(BEEP_RATE);
  _out->SetBitsPerSample(16);
  _out->SetChannels(2);
  _out->begin();
  return true;
}

void Player::closeSource() {
  std::lock_guard<std::recursive_mutex> lk(gFsLock);
  if (_gen) { if (_gen->isRunning()) _gen->stop(); delete _gen; _gen = nullptr; }
  if (_src) { delete _src; _src = nullptr; }
  if (_beep || _state == PLAY || _state == WARMUP) _out->stop();
  _beep = false;
}

void Player::tickBeep() {
  // dua nada bergantian (E5 -> C5), masing-masing 0,6 dtk dengan peluruhan
  const uint32_t noteLen = BEEP_RATE * 6 / 10;
  for (int i = 0; i < 512; i++) {
    const uint32_t idx = (_beepN / noteLen) % 2;
    const float pos = (float)(_beepN % noteLen) / noteLen;
    const float freq = idx ? 523.25f : 659.25f;
    const float amp = 0.7f * (1.0f - pos) * (1.0f - pos * 0.3f);
    int16_t v = (int16_t)(sinf(_phase) * amp * 30000.0f);
    int16_t s[2] = {v, v};
    if (!_out->ConsumeSample(s)) break;  // buffer DMA penuh, coba lagi di tick berikutnya
    _phase += 2.0f * (float)M_PI * freq / BEEP_RATE;
    if (_phase > 2.0f * (float)M_PI) _phase -= 2.0f * (float)M_PI;
    _beepN++;
  }
}

void Player::finish(const char* why) {
  closeSource();
  _state = COOLDOWN;
  _t0 = millis();
  G.playing = false;
  logEvent("system", "ring_end", _label + " (" + why + ")", _cmdId);
  String id = _cmdId;
  _cmdId = "";
  if (id.length() && onFinished) onFinished(id, why);
}

void Player::stop(const char* why) {
  if (_state == WARMUP || _state == PLAY) finish(why);
}

void Player::tick() {
  switch (_state) {
    case IDLE:
      return;
    case WARMUP:
      if (millis() - _t0 >= RELAY_LEAD_MS) {
        openSource();
        _playStart = millis();
        _state = PLAY;
      }
      return;
    case PLAY: {
      const uint32_t elapsed = millis() - _playStart;
      if (_dur > 0 && elapsed >= (uint32_t)_dur * 1000UL) { finish("selesai"); return; }
      if (_beep) {
        if (_dur == 0 && elapsed >= BEEP_DEFAULT_SEC * 1000UL) { finish("selesai"); return; }
        tickBeep();
        return;
      }
      bool running;
      {
        std::lock_guard<std::recursive_mutex> lk(gFsLock);
        running = _gen && _gen->isRunning() && _gen->loop();
      }
      if (running) return;
      // berkas habis: ulangi bila durasi masih tersisa, selain itu selesai
      if (_dur > 0 && millis() - _playStart < (uint32_t)_dur * 1000UL) {
        if (millis() - _openedAt < 800) { finish("berkas rusak"); return; }  // berhenti sebentar setelah dibuka = berkas rusak, jangan diulang terus
        closeSource();
        openSource();
      } else {
        finish("selesai");
      }
      return;
    }
    case COOLDOWN:
      if (millis() - _t0 >= RELAY_TAIL_MS) { relay(false); _state = IDLE; }
      return;
  }
}
