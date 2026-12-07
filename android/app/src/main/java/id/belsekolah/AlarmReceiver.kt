package id.belsekolah

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Dipanggil Android tepat pada jam bel, walau aplikasi tertutup. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Store.armed(context)) {
            BellService.start(
                context,
                intent.getStringExtra(Scheduler.EXTRA_AUDIO),
                intent.getIntExtra(Scheduler.EXTRA_DURATION, 10),
                intent.getStringExtra(Scheduler.EXTRA_LABEL) ?: "Bel sekolah",
            )
        }
        // jadwalkan bel sesudahnya
        Scheduler.scheduleNext(context)
        StandbyService.sync(context)
    }
}
