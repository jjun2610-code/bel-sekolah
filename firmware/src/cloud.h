#pragma once
#include "player.h"
#include "storage.h"

/** Muat konfigurasi cadangan dari flash (dipanggil sekali saat boot, sebelum Wi-Fi). */
void cloudLoadCached(Storage& st);

/** Mulai task cloud di core 0: heartbeat, perintah, konfigurasi, dan unduhan audio. */
void cloudStart(Storage* st, Player* pl);
