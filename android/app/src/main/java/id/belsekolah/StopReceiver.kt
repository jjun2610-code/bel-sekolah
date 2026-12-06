package id.belsekolah

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Tombol STOP di notifikasi. */
class StopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        BellService.stop(context)
    }
}
