import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { cleanCommand } from '../lib/validate.js';
import { defaultDeviceId, isOnline, latestDevice } from '../lib/config.js';

// POST /api/command  { type: 'ring', audio_id?, duration_sec? }  |  { type: 'stop' }
// Perintah berlaku 60 detik. Perangkat yang offline lebih lama dari itu TIDAK akan
// membunyikan bel terlambat saat tersambung kembali.
export default api({ methods: ['POST'], auth: 'admin' }, async ({ db, body }) => {
  const cmd = cleanCommand(body);

  let audioName = 'Nada bawaan';
  if (cmd.audio_id) {
    const a = must(await db.from('audio_library').select('id,name').eq('id', cmd.audio_id).eq('ready', true).maybeSingle());
    if (!a) throw new HttpError(400, 'Nada yang dipilih tidak ditemukan. Pilih ulang.');
    audioName = a.name;
  }

  const pending = must(await db.from('manual_command').select('command_id').eq('status', 'pending').gt('expires_at', new Date().toISOString()));
  if (pending.length >= 5) throw new HttpError(429, 'Masih ada perintah yang menunggu perangkat. Tunggu sebentar.');

  const dev = await latestDevice(db);
  const row = must(await db.from('manual_command').insert({ ...cmd, device_id: dev?.device_id ?? defaultDeviceId }).select().single());

  await db.from('bell_log').insert({
    device_id: row.device_id,
    source: 'manual',
    event: 'cmd_sent',
    message: cmd.type === 'stop' ? 'Perintah STOP dikirim' : `Bunyikan: ${audioName} (${cmd.duration_sec === 0 ? 'sekali' : cmd.duration_sec + ' dtk'})`,
    ref: row.command_id,
  });

  return {
    command: { command_id: row.command_id, type: row.type, status: row.status, expires_at: row.expires_at },
    device_online: isOnline(dev),
  };
});
