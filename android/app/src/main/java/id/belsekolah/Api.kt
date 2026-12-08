package id.belsekolah

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Panggilan ke server Bel Sekolah (Vercel). Dipanggil dari thread latar belakang. */
object Api {
    class ApiError(val code: Int, message: String) : Exception(message)

    private fun call(c: Context, method: String, path: String, body: JSONObject?, auth: Boolean): JSONObject {
        val con = URL(Store.server(c).trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            con.requestMethod = method
            con.connectTimeout = 15000
            con.readTimeout = 30000
            con.setRequestProperty("Accept", "application/json")
            if (auth) Store.token(c)?.let { con.setRequestProperty("Authorization", "Bearer $it") }
            if (body != null) {
                con.doOutput = true
                con.setRequestProperty("Content-Type", "application/json")
                con.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = con.responseCode
            val text = (if (code in 200..299) con.inputStream else con.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
            if (code !in 200..299) throw ApiError(code, json.optString("error", "Kesalahan server ($code)"))
            return json
        } finally {
            con.disconnect()
        }
    }

    fun login(c: Context, pin: String, school: String = Store.school(c)) {
        val r = call(c, "POST", "/api/login", JSONObject().put("pin", pin).put("school", school).put("device", Store.device(c)), false)
        Store.setSchool(c, school)
        Store.setLogin(c, pin, r.getString("token"))
    }

    /** Ambil data terbaru. Bila token habis, masuk lagi memakai PIN yang tersimpan. */
    fun fetchState(c: Context): JSONObject {
        fun go() = call(c, "GET", "/api/state?logs=0", null, true)
        return try {
            go()
        } catch (e: ApiError) {
            if (e.code != 401) throw e
            val pin = Store.pin(c) ?: throw e
            login(c, pin)
            go()
        }
    }

    /** Panggilan terautentikasi; bila token habis masuk lagi memakai PIN tersimpan. */
    private fun authed(c: Context, path: String, body: JSONObject): JSONObject {
        return try {
            call(c, "POST", path, body, true)
        } catch (e: ApiError) {
            if (e.code != 401) throw e
            val pin = Store.pin(c) ?: throw e
            login(c, pin)
            call(c, "POST", path, body, true)
        }
    }

    /** Beri tahu server alamat HP di Wi-Fi sekolah, supaya ESP32 bisa mengambil file suara dari HP ini. */
    fun phoneRegister(c: Context) {
        val ip = FileServer.lanIp() ?: return
        FileServer.ensure(c)
        val port = FileServer.port
        if (port == 0) return
        val key = Store.serveKey(c)
        val sig = "$ip:$port:$key"
        if (Store.lastReg(c) == sig) return
        authed(c, "/api/audio", JSONObject().put("op", "phone_register").put("host", ip).put("port", port).put("key", key))
        Store.setLastReg(c, sig)
    }

    private fun previewUrl(c: Context, audioId: String): String {
        fun go() = call(c, "POST", "/api/audio", JSONObject().put("op", "preview").put("id", audioId), true).getString("url")
        return try {
            go()
        } catch (e: ApiError) {
            if (e.code != 401) throw e
            val pin = Store.pin(c) ?: throw e
            login(c, pin)
            go()
        }
    }

    fun audioFile(c: Context, audioId: String): File = File(File(c.filesDir, "audio").apply { mkdirs() }, "$audioId.bin")

    /** Pastikan file suara ada di HP. Mengembalikan file, atau null bila gagal. */
    fun ensureAudio(c: Context, audioId: String, sizeBytes: Long): File? {
        val f = audioFile(c, audioId)
        if (f.exists() && f.length() == sizeBytes) return f
        return try {
            val con = URL(previewUrl(c, audioId)).openConnection() as HttpURLConnection
            con.connectTimeout = 15000
            con.readTimeout = 60000
            val tmp = File(f.path + ".tmp")
            con.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
            con.disconnect()
            if (sizeBytes > 0 && tmp.length() != sizeBytes) { tmp.delete(); return null }
            tmp.renameTo(f)
            f
        } catch (e: Exception) {
            null
        }
    }
}
