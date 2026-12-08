package id.belsekolah

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Layanan siaga: tetap hidup (dengan notifikasi) selama "Bel di HP" aktif, supaya Android tidak mematikan alarm saat aplikasi ditutup. */
class StandbyService : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (Store.loggedIn(this)) FileServer.ensure(this)
        val next = try { if (Store.armed(this)) Scheduler.scheduleNext(this) else null } catch (e: Exception) { null }
        val fmt = SimpleDateFormat("EEE HH:mm", Locale("id", "ID")).apply { timeZone = TimeZone.getTimeZone("Asia/Jakarta") }
        val text = if (next != null) "Bel berikutnya: ${fmt.format(Date(next.atMillis))} WIB" else "Belum ada bel terjadwal"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Bel siaga", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_bell)
            .setContentTitle("Bel Sekolah siaga")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(NOTIF_ID, n)
        if (!Store.armed(this)) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    /** Aplikasi digeser dari daftar terbaru: pasang ulang alarm. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        try { Scheduler.scheduleNext(this) } catch (_: Exception) {}
        super.onTaskRemoved(rootIntent)
    }

    companion object {
        private const val CHANNEL = "bel_standby"
        private const val NOTIF_ID = 78

        /** Nyalakan (atau segarkan) layanan siaga bila bel di HP aktif; matikan bila tidak. */
        fun sync(c: Context) {
            try {
                if (Store.armed(c)) ContextCompat.startForegroundService(c, Intent(c, StandbyService::class.java))
                else c.stopService(Intent(c, StandbyService::class.java))
            } catch (_: Exception) {}
        }
    }
}
