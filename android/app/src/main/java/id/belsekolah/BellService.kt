package id.belsekolah

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File

/** Memutar suara bel (sebagai layanan latar depan, jadi tidak dimatikan Android). */
class BellService : Service() {
    private var player: MediaPlayer? = null
    private var wake: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    private val stopRunnable = Runnable { stopSelf() }
    private var generation = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val audioId = intent?.getStringExtra(Scheduler.EXTRA_AUDIO)
        val duration = intent?.getIntExtra(Scheduler.EXTRA_DURATION, 10) ?: 10
        val label = intent?.getStringExtra(Scheduler.EXTRA_LABEL) ?: "Bel sekolah"
        showForeground(label)
        stopPlayback()
        val my = ++generation

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wake?.let { if (it.isHeld) it.release() }
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bel:ring").apply {
            acquire((if (duration > 0) duration + 20 else 180) * 1000L)
        }

        Thread {
            val file = audioId?.let { findFile(it) }
            handler.post { if (my == generation) play(file, duration) }
        }.start()
        return START_NOT_STICKY
    }

    private fun findFile(audioId: String): File? {
        val st = Store.state(this) ?: return null
        return try {
            val audio = JSONObject(st).getJSONArray("audio")
            var size = 0L
            for (i in 0 until audio.length()) {
                val a = audio.getJSONObject(i)
                if (a.getString("id") == audioId) size = a.optLong("size_bytes", 0L)
            }
            Api.ensureAudio(this, audioId, size)
        } catch (e: Exception) {
            null
        }
    }

    private fun volume(): Float {
        val st = Store.state(this) ?: return 1f
        return try {
            JSONObject(st).getJSONObject("config").getJSONObject("settings").optInt("volume", 100).coerceIn(0, 100) / 100f
        } catch (e: Exception) {
            1f
        }
    }

    private fun play(file: File?, duration: Int) {
        val mp = MediaPlayer()
        try {
            mp.setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(),
            )
            if (file != null) mp.setDataSource(file.absolutePath)
            else mp.setDataSource(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
            val loop = duration > 0 && file != null
            mp.isLooping = loop
            val v = volume()
            mp.setVolume(v, v)
            mp.setOnCompletionListener { if (!loop && duration <= 0) stopSelf() }
            mp.setOnErrorListener { _, _, _ -> stopSelf(); true }
            mp.prepare()
            mp.start()
            player = mp
            when {
                duration > 0 -> handler.postDelayed(stopRunnable, duration * 1000L)
                file == null -> handler.postDelayed(stopRunnable, 6000L)
            }
        } catch (e: Exception) {
            mp.release()
            if (file != null) play(null, duration) else stopSelf() // file rusak: pakai nada alarm bawaan HP
        }
    }

    private fun stopPlayback() {
        handler.removeCallbacks(stopRunnable)
        player?.let { try { it.stop() } catch (_: Exception) {}; it.release() }
        player = null
    }

    private fun showForeground(label: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Bel sedang berbunyi", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getBroadcast(this, 1, Intent(this, StopReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle("Bel berbunyi")
            .setContentText(label)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "STOP", stop).build())
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        else startForeground(NOTIF_ID, n)
    }

    override fun onDestroy() {
        stopPlayback()
        wake?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "bel_ring"
        private const val NOTIF_ID = 77

        fun start(c: Context, audioId: String?, durationSec: Int, label: String) {
            val i = Intent(c, BellService::class.java)
                .putExtra(Scheduler.EXTRA_AUDIO, audioId)
                .putExtra(Scheduler.EXTRA_DURATION, durationSec)
                .putExtra(Scheduler.EXTRA_LABEL, label)
            ContextCompat.startForegroundService(c, i)
        }

        fun stop(c: Context) {
            c.stopService(Intent(c, BellService::class.java))
        }
    }
}
