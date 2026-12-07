package id.belsekolah

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Setelah HP menyala ulang, aplikasi diperbarui, atau jam diubah: pasang ulang alarm. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Scheduler.scheduleNext(context)
        SyncWorker.enqueuePeriodic(context)
        StandbyService.sync(context)
    }
}
