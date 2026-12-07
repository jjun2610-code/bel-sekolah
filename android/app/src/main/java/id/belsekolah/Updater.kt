package id.belsekolah

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Pembaruan aplikasi: unduh APK resmi, lalu pasang di atas aplikasi lama (data & login tetap, tanpa uninstall). */
object Updater {
    /** Alamat APK resmi (hanya ini yang pernah diunduh; tidak diambil dari input apa pun). */
    const val APK_URL = "https://github.com/jjun2610-code/bel-sekolah/releases/download/apk-latest/bel-sekolah.apk"

    @Volatile private var state = "idle" // idle | downloading | ready | error
    @Volatile private var pct = 0
    @Volatile private var error = ""

    fun status(): String = JSONObject().put("state", state).put("pct", pct).put("error", error).toString()

    private fun file(c: Context) = File(File(c.cacheDir, "updates").apply { mkdirs() }, "bel-sekolah.apk")

    @Synchronized
    fun download(c: Context) {
        if (state == "downloading") return
        state = "downloading"; pct = 0; error = ""
        Thread {
            try {
                val out = file(c)
                val tmp = File(out.path + ".part")
                var con = URL(APK_URL).openConnection() as HttpURLConnection
                con.connectTimeout = 20000
                con.readTimeout = 60000
                con.instanceFollowRedirects = true
                val total = con.contentLengthLong
                con.inputStream.use { i ->
                    tmp.outputStream().use { o ->
                        val buf = ByteArray(64 * 1024)
                        var done = 0L
                        while (true) {
                            val n = i.read(buf)
                            if (n < 0) break
                            o.write(buf, 0, n)
                            done += n
                            if (total > 0) pct = (done * 100 / total).toInt().coerceIn(0, 99)
                        }
                    }
                }
                con.disconnect()
                if (tmp.length() < 100_000) throw IllegalStateException("File unduhan tidak lengkap")
                out.delete()
                tmp.renameTo(out)
                pct = 100
                state = "ready"
            } catch (e: Exception) {
                state = "error"
                error = e.message ?: "Gagal mengunduh"
            }
        }.start()
    }

    /** Membuka pemasang Android. Mengembalikan "ok", "perlu_izin" (izin pasang aplikasi belum diberikan), atau "belum_siap". */
    fun install(c: Context): String {
        val f = file(c)
        if (state != "ready" || !f.exists()) return "belum_siap"
        if (!c.packageManager.canRequestPackageInstalls()) {
            c.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${c.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            return "perlu_izin"
        }
        val uri = FileProvider.getUriForFile(c, "${c.packageName}.files", f)
        c.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        return "ok"
    }

    fun reset() { state = "idle"; pct = 0; error = "" }
}
