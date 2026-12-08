package id.belsekolah

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Menyinkronkan jadwal dan file suara dari server secara berkala (tiap 15 menit bila ada internet). */
class SyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result = if (sync(applicationContext)) Result.success() else Result.retry()

    companion object {
        /** Mengembalikan true bila berhasil (atau tidak ada yang perlu disinkronkan). */
        fun sync(c: Context): Boolean {
            if (!Store.loggedIn(c)) return true
            return try {
                val st = Api.fetchState(c)
                Store.setState(c, st.toString())
                prefetch(c, st)
                try { Api.phoneRegister(c) } catch (_: Exception) {}
                Scheduler.scheduleNext(c)
                StandbyService.sync(c)
                true
            } catch (e: Exception) {
                Store.setError(c, e.message ?: "Gagal sinkronisasi")
                // tetap pasang alarm dari data yang sudah ada di HP
                Scheduler.scheduleNext(c)
                false
            }
        }

        /**
         * Suara contoh (salinan dari admin) diunduh ke HP supaya bel tetap bunyi walau internet mati.
         * Suara unggahan sekolah sudah ada di HP; hanya file yang id-nya sudah dihapus dari pustaka yang dibersihkan.
         */
        private fun prefetch(c: Context, st: JSONObject) {
            val audio = st.getJSONArray("audio")
            val keep = HashSet<String>()
            for (i in 0 until audio.length()) {
                val a = audio.getJSONObject(i)
                val id = a.getString("id")
                keep.add("$id.bin")
                if (a.optBoolean("shared", false)) Api.ensureAudio(c, id, a.optLong("size_bytes", 0L))
            }
            Api.audioFile(c, "x").parentFile?.listFiles()?.forEach { if (it.name !in keep) it.delete() }
        }

        fun enqueuePeriodic(c: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, req)
        }

        fun cancel(c: Context) {
            WorkManager.getInstance(c).cancelUniqueWork("sync")
        }
    }
}
