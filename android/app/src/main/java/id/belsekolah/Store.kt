package id.belsekolah

import android.content.Context

/** Penyimpanan kecil di dalam HP (privat untuk aplikasi ini). */
object Store {
    const val DEFAULT_SERVER = "https://bel-sekolah-five.vercel.app"

    private fun p(c: Context) = c.getSharedPreferences("bel", Context.MODE_PRIVATE)

    fun server(c: Context): String = p(c).getString("server", DEFAULT_SERVER) ?: DEFAULT_SERVER
    fun setServer(c: Context, v: String) = p(c).edit().putString("server", v.trim().trimEnd('/')).apply()

    fun school(c: Context): String = p(c).getString("school", "sekolah-utama") ?: "sekolah-utama"
    fun setSchool(c: Context, v: String) = p(c).edit().putString("school", v.trim().lowercase()).apply()

    fun pin(c: Context): String? = p(c).getString("pin", null)
    fun token(c: Context): String? = p(c).getString("token", null)
    fun setLogin(c: Context, pin: String?, token: String?) =
        p(c).edit().putString("pin", pin).putString("token", token).apply()
    fun setToken(c: Context, token: String?) = p(c).edit().putString("token", token).apply()

    fun loggedIn(c: Context) = !pin(c).isNullOrEmpty() || !token(c).isNullOrEmpty()

    /** Data jadwal terakhir dari server (JSON /api/state). */
    fun state(c: Context): String? = p(c).getString("state", null)
    fun setState(c: Context, json: String) =
        p(c).edit().putString("state", json).putLong("lastSync", System.currentTimeMillis()).putString("lastError", null).apply()

    fun lastSync(c: Context): Long = p(c).getLong("lastSync", 0L)
    fun lastError(c: Context): String? = p(c).getString("lastError", null)
    fun setError(c: Context, msg: String?) = p(c).edit().putString("lastError", msg).apply()

    /** true = HP ini membunyikan bel sesuai jadwal. */
    fun armed(c: Context): Boolean = p(c).getBoolean("armed", false)
    fun setArmed(c: Context, v: Boolean) = p(c).edit().putBoolean("armed", v).apply()

    /** Kunci pengambilan file oleh ESP32 dari HP ini (acak, dibuat sekali). */
    fun serveKey(c: Context): String {
        p(c).getString("serve_key", null)?.let { return it }
        val b = ByteArray(16); java.security.SecureRandom().nextBytes(b)
        val k = b.joinToString("") { "%02x".format(it) }
        p(c).edit().putString("serve_key", k).apply()
        return k
    }

    fun lastReg(c: Context): String? = p(c).getString("last_reg", null)
    fun setLastReg(c: Context, v: String?) = p(c).edit().putString("last_reg", v).apply()

    /** Id perangkat ini (acak, dibuat sekali). Tidak ikut terhapus saat keluar, dipakai aturan satu akun satu perangkat. */
    fun device(c: Context): String {
        p(c).getString("device", null)?.let { return it }
        val d = java.util.UUID.randomUUID().toString()
        p(c).edit().putString("device", d).apply()
        return d
    }

    fun clear(c: Context) {
        val d = device(c)
        p(c).edit().clear().putString("device", d).apply()
    }
}
