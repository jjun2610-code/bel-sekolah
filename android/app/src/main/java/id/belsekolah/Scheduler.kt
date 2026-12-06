package id.belsekolah

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/** Satu bel yang akan berbunyi. */
data class Bell(val atMillis: Long, val time: String, val label: String, val audioId: String?, val durationSec: Int)

object Scheduler {
    private val WIB: TimeZone = TimeZone.getTimeZone("Asia/Jakarta")
    private const val REQ_ALARM = 4101
    const val EXTRA_AUDIO = "audio_id"
    const val EXTRA_DURATION = "duration"
    const val EXTRA_LABEL = "label"

    /** Cari bel berikutnya dari data jadwal (aturan sama dengan aplikasi web). */
    fun nextBell(stateJson: String, nowMillis: Long = System.currentTimeMillis()): Bell? {
        val st = JSONObject(stateJson)
        val cfg = st.getJSONObject("config")
        val profileMap = cfg.optJSONObject("profile_map") ?: JSONObject()
        val overrides = cfg.optJSONObject("overrides") ?: JSONObject()
        val sched = st.getJSONArray("schedule")
        val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = WIB }

        for (add in 0..7) {
            val day = Calendar.getInstance(WIB, Locale.US).apply {
                timeInMillis = nowMillis
                add(Calendar.DAY_OF_MONTH, add)
            }
            val date = dateFmt.format(day.time)
            val wday = day.get(Calendar.DAY_OF_WEEK) - 1 // 0 = Minggu
            val profile = overrides.optString(date, "").ifEmpty { profileMap.optString(wday.toString(), "reguler") }
            var best: Bell? = null
            for (i in 0 until sched.length()) {
                val e = sched.getJSONObject(i)
                if (e.optString("profile") != profile || !e.optBoolean("enabled", true)) continue
                val days = e.optJSONArray("days") ?: continue
                var onDay = false
                for (k in 0 until days.length()) if (days.getInt(k) == wday) onDay = true
                if (!onDay) continue
                val hhmm = e.optString("time")
                if (hhmm.length != 5) continue
                val at = Calendar.getInstance(WIB, Locale.US).apply {
                    timeInMillis = day.timeInMillis
                    set(Calendar.HOUR_OF_DAY, hhmm.substring(0, 2).toInt())
                    set(Calendar.MINUTE, hhmm.substring(3).toInt())
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }.timeInMillis
                if (at <= nowMillis) continue
                if (best == null || at < best.atMillis) {
                    best = Bell(at, hhmm, e.optString("label"), if (e.isNull("audio_id")) null else e.optString("audio_id"), e.optInt("duration_sec", 10))
                }
            }
            if (best != null) return best
        }
        return null
    }

    private fun pending(c: Context, bell: Bell?): PendingIntent {
        val i = Intent(c, AlarmReceiver::class.java)
        if (bell != null) {
            i.putExtra(EXTRA_AUDIO, bell.audioId)
            i.putExtra(EXTRA_DURATION, bell.durationSec)
            i.putExtra(EXTRA_LABEL, bell.label.ifEmpty { "Bel ${bell.time}" })
        }
        return PendingIntent.getBroadcast(c, REQ_ALARM, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** Pasang alarm untuk bel berikutnya (atau batalkan bila HP tidak siaga). Mengembalikan bel yang dijadwalkan. */
    fun scheduleNext(c: Context): Bell? {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(pending(c, null))
        if (!Store.armed(c)) return null
        val json = Store.state(c) ?: return null
        val bell = try { nextBell(json) } catch (e: Exception) { null } ?: return null
        val show = PendingIntent.getActivity(c, 4102, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        // setAlarmClock = diperlakukan seperti alarm jam: tepat waktu, menembus mode hemat daya (Doze)
        am.setAlarmClock(AlarmManager.AlarmClockInfo(bell.atMillis, show), pending(c, bell))
        return bell
    }
}
