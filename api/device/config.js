import { api } from '../../lib/http.js';
import { buildDeviceConfig } from '../../lib/config.js';

// GET /api/device/config  - ESP32 mengambil jadwal + pustaka audio (dengan URL unduhan bertanda tangan)
// saat config_version dari /sync berbeda dengan miliknya, atau untuk mencoba ulang unduhan yang gagal.
export default api({ methods: ['GET'], auth: 'device' }, async ({ db }) => {
  return { server_time: new Date().toISOString(), ...(await buildDeviceConfig(db)) };
});
