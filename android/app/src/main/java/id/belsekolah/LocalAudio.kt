package id.belsekolah

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/** Pustaka suara di dalam HP (privat untuk aplikasi). Server tidak menyimpan file suara sekolah. */
object LocalAudio {
    private const val MAX_BYTES = 13L * 1024 * 1024
    private val ID_RE = Regex("^[0-9a-fA-F-]{36}$")

    private var out: FileOutputStream? = null
    private var md: MessageDigest? = null
    private var tmp: File? = null
    private var written = 0L

    fun file(c: Context, id: String): File = Api.audioFile(c, id)
    fun has(c: Context, id: String): Boolean = ID_RE.matches(id) && file(c, id).exists()
    fun delete(c: Context, id: String) { if (ID_RE.matches(id)) file(c, id).delete() }

    @Synchronized fun begin(c: Context, id: String): Boolean {
        abort()
        if (!ID_RE.matches(id)) return false
        return try {
            val t = File(file(c, id).path + ".tmp")
            tmp = t; out = FileOutputStream(t); md = MessageDigest.getInstance("SHA-256"); written = 0
            true
        } catch (e: Exception) { abort(); false }
    }

    @Synchronized fun chunk(b64: String): Boolean {
        val o = out ?: return false
        return try {
            val b = Base64.decode(b64, Base64.DEFAULT)
            written += b.size
            if (written > MAX_BYTES) { abort(); return false }
            o.write(b); md!!.update(b)
            true
        } catch (e: Exception) { abort(); false }
    }

    /** Menutup berkas, memeriksa ukuran + checksum, lalu menamai final. Mengembalikan "ok" atau pesan kesalahan. */
    @Synchronized fun end(c: Context, id: String, sha256: String, size: Long): String {
        val o = out; val t = tmp; val m = md
        out = null; tmp = null; md = null
        if (o == null || t == null || m == null) return "Penyimpanan di HP belum dimulai"
        return try {
            o.flush(); o.close()
            val got = m.digest().joinToString("") { "%02x".format(it) }
            when {
                written != size -> { t.delete(); "Ukuran file tersimpan tidak cocok" }
                !got.equals(sha256, ignoreCase = true) -> { t.delete(); "Checksum file tidak cocok" }
                else -> { val f = file(c, id); f.delete(); if (t.renameTo(f)) "ok" else { t.delete(); "Gagal menyimpan file di HP" } }
            }
        } catch (e: Exception) { t.delete(); "Gagal menyimpan file di HP" }
    }

    @Synchronized fun abort() {
        try { out?.close() } catch (_: Exception) {}
        tmp?.delete()
        out = null; tmp = null; md = null; written = 0
    }

    /* ---- pratinjau di HP ---- */
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var player: MediaPlayer? = null
    @Volatile var playing = false
        private set

    fun preview(c: Context, id: String): String {
        if (!has(c, id)) return "File belum ada di HP ini"
        main.post {
            stopPreview()
            try {
                val mp = MediaPlayer()
                mp.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                mp.setDataSource(file(c, id).absolutePath)
                mp.setOnCompletionListener { stopPreview() }
                mp.setOnErrorListener { _, _, _ -> stopPreview(); true }
                mp.prepare(); mp.start()
                player = mp; playing = true
            } catch (e: Exception) { stopPreview() }
        }
        return ""
    }

    fun stopPreview() {
        main.post {
            player?.let { try { it.stop() } catch (_: Exception) {}; it.release() }
            player = null; playing = false
        }
    }
}
