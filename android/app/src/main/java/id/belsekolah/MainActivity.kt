package id.belsekolah

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class MainActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var root: LinearLayout
    private val navy = Color.parseColor("#0E1A2C")
    private val brass = Color.parseColor("#E8A800")
    private val tick = object : Runnable {
        override fun run() { if (Store.loggedIn(this@MainActivity)) render(); ui.postDelayed(this, 30000) }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.statusBarColor = navy
        render()
    }

    override fun onResume() {
        super.onResume()
        render()
        ui.postDelayed(tick, 30000)
        if (Store.loggedIn(this)) bg { SyncWorker.sync(this); ui.post { render() } }
    }

    override fun onPause() {
        ui.removeCallbacks(tick)
        super.onPause()
    }

    private fun bg(f: () -> Unit) = Thread { try { f() } catch (_: Exception) {} }.start()

    private fun text(s: String, size: Float = 16f, bold: Boolean = false, color: Int = Color.parseColor("#1B2433")) =
        TextView(this).apply {
            text = s; textSize = size; setTextColor(color)
            if (bold) setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) }
        }

    private fun btn(s: String, primary: Boolean = true, onClick: () -> Unit) = Button(this).apply {
        text = s; isAllCaps = false; textSize = 16f
        setTextColor(if (primary) navy else Color.parseColor("#1B2433"))
        background = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(if (primary) brass else Color.parseColor("#E6E9EF"))
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(10) }
        setOnClickListener { onClick() }
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(16))
        background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(Color.WHITE) }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) }
    }

    private fun render() {
        val sv = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#F2F4F8")) }
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(20), dp(16), dp(32)) }
        sv.addView(root)
        root.addView(text("Bel Sekolah", 26f, true, navy))
        if (Store.loggedIn(this)) home() else login()
        setContentView(sv)
    }

    /* ------------------------------------------------ masuk */
    private fun login() {
        val c = card()
        c.addView(text("Masuk", 20f, true))
        c.addView(text("Masukkan PIN admin yang sama dengan aplikasi web."))
        val pin = EditText(this).apply {
            hint = "PIN admin"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            textSize = 18f
        }
        val server = EditText(this).apply {
            hint = "Alamat server"
            setText(Store.server(this@MainActivity))
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            textSize = 14f
        }
        val msg = text("", 14f, false, Color.parseColor("#B3261E"))
        c.addView(pin); c.addView(server); c.addView(msg)
        c.addView(btn("Masuk") {
            val p = pin.text.toString().trim()
            if (p.isEmpty()) { msg.text = "PIN belum diisi"; return@btn }
            Store.setServer(this, server.text.toString())
            msg.text = "Memproses…"
            bg {
                try {
                    Api.login(this, p)
                    SyncWorker.sync(this)
                    SyncWorker.enqueuePeriodic(this)
                    ui.post { render() }
                } catch (e: Exception) {
                    ui.post { msg.text = e.message ?: "Gagal masuk" }
                }
            }
        })
        root.addView(c)
    }

    /* ------------------------------------------------ beranda */
    private fun home() {
        val armed = Store.armed(this)

        val c1 = card()
        val sw = Switch(this).apply {
            text = "Bel berbunyi di HP ini"; textSize = 18f; isChecked = armed
            setOnCheckedChangeListener { _, on ->
                Store.setArmed(this@MainActivity, on)
                if (on) { askNotif(); SyncWorker.enqueuePeriodic(this@MainActivity) }
                Scheduler.scheduleNext(this@MainActivity)
                render()
            }
        }
        c1.addView(sw)
        val next = if (armed) try { Scheduler.scheduleNext(this) } catch (e: Exception) { null } else null
        val fmt = SimpleDateFormat("EEEE, d MMM HH:mm", Locale("id", "ID")).apply { timeZone = TimeZone.getTimeZone("Asia/Jakarta") }
        c1.addView(
            text(
                when {
                    !armed -> "Nonaktif. HP ini tidak akan membunyikan bel."
                    next != null -> "Bel berikutnya: ${fmt.format(Date(next.atMillis))} WIB" + (if (next.label.isNotEmpty()) "\n${next.label}" else "")
                    else -> "Siaga, tetapi belum ada bel terjadwal."
                },
                15f,
            ),
        )
        root.addView(c1)

        val c2 = card()
        c2.addView(text("Status", 18f, true))
        val last = Store.lastSync(this)
        val fmt2 = SimpleDateFormat("d MMM HH:mm", Locale("id", "ID")).apply { timeZone = TimeZone.getTimeZone("Asia/Jakarta") }
        c2.addView(text(if (last > 0) "Terakhir sinkron: ${fmt2.format(Date(last))} WIB" else "Belum pernah sinkron", 14f))
        Store.lastError(this)?.let { c2.addView(text("Catatan: $it", 13f, false, Color.parseColor("#B3261E"))) }
        c2.addView(text("Jadwal dan suara disimpan di HP, jadi bel tetap berbunyi walau internet mati.", 13f))
        c2.addView(btn("Sinkronkan sekarang", false) {
            Toast.makeText(this, "Menyinkronkan…", Toast.LENGTH_SHORT).show()
            bg {
                val ok = SyncWorker.sync(this)
                ui.post {
                    Toast.makeText(this, if (ok) "Selesai" else "Gagal: ${Store.lastError(this) ?: ""}", Toast.LENGTH_LONG).show()
                    render()
                }
            }
        })
        root.addView(c2)

        val c3 = card()
        c3.addView(text("Coba bunyi", 18f, true))
        c3.addView(btn("Bunyikan sekarang") { BellService.start(this, firstAudio(), 10, "Tes bel") })
        c3.addView(btn("STOP", false) { BellService.stop(this) })
        root.addView(c3)

        val c4 = card()
        c4.addView(text("Agar bel tidak terlewat", 18f, true))
        c4.addView(text("Izinkan notifikasi dan matikan penghemat baterai untuk aplikasi ini.", 14f))
        c4.addView(btn("Izin notifikasi", false) { askNotif(true) })
        c4.addView(btn("Baterai: tanpa pembatasan", false) { batteryOpt() })
        c4.addView(btn("Keluar akun", false) {
            Scheduler.let { Store.setArmed(this, false); it.scheduleNext(this) }
            SyncWorker.cancel(this)
            Store.clear(this)
            render()
        })
        root.addView(c4)
    }

    private fun firstAudio(): String? = try {
        val st = org.json.JSONObject(Store.state(this) ?: "")
        val a = st.getJSONArray("audio")
        if (a.length() > 0) a.getJSONObject(0).getString("id") else null
    } catch (e: Exception) { null }

    private fun askNotif(force: Boolean = false) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        } else if (force) {
            Toast.makeText(this, "Izin notifikasi sudah aktif", Toast.LENGTH_SHORT).show()
        }
    }

    private fun batteryOpt() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            Toast.makeText(this, "Sudah tanpa pembatasan", Toast.LENGTH_SHORT).show()
            return
        }
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }
}
