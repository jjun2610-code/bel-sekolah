package id.belsekolah

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout

/** Membuka aplikasi web Bel Sekolah (tampilan sama persis), ditambah alarm Android di latar belakang. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var chooser: ValueCallback<Array<Uri>>? = null

    /** Dipanggil dari JavaScript sebagai window.BelNative. */
    inner class Bridge {
        @JavascriptInterface fun deviceId(): String = Store.device(this@MainActivity)

        /* ---- pustaka suara di HP ---- */
        @JavascriptInterface fun audioBegin(id: String): Boolean = LocalAudio.begin(this@MainActivity, id)
        @JavascriptInterface fun audioChunk(b64: String): Boolean = LocalAudio.chunk(b64)
        @JavascriptInterface fun audioEnd(id: String, sha256: String, size: Double): String = LocalAudio.end(this@MainActivity, id, sha256, size.toLong())
        @JavascriptInterface fun audioAbort() = LocalAudio.abort()
        @JavascriptInterface fun audioHas(id: String): Boolean = LocalAudio.has(this@MainActivity, id)
        @JavascriptInterface fun audioDelete(id: String) = LocalAudio.delete(this@MainActivity, id)
        @JavascriptInterface fun audioPreview(id: String): String = LocalAudio.preview(this@MainActivity, id)
        @JavascriptInterface fun audioPreviewStop() = LocalAudio.stopPreview()
        @JavascriptInterface fun audioPlaying(): Boolean = LocalAudio.playing
        /** Daftarkan alamat HP ke server (ESP32 mengambil file suara dari HP ini). */
        @JavascriptInterface fun phoneRegister() {
            Thread { try { Api.phoneRegister(this@MainActivity) } catch (_: Exception) {} }.start()
        }
        @JavascriptInterface fun phoneInfo(): String =
            org.json.JSONObject().put("ip", FileServer.lanIp() ?: "").put("port", FileServer.port).toString()

        @JavascriptInterface fun armed(): Boolean = Store.armed(this@MainActivity)

        @JavascriptInterface fun setArmed(on: Boolean) {
            Store.setArmed(this@MainActivity, on)
            if (on) {
                runOnUiThread { askNotif(); askBattery() }
                SyncWorker.enqueuePeriodic(this@MainActivity)
                Thread { SyncWorker.sync(this@MainActivity) }.start()
            }
            Scheduler.scheduleNext(this@MainActivity)
            StandbyService.sync(this@MainActivity)
        }

        /** Token login dari halaman web, supaya HP bisa sinkron walau PIN belum tersimpan. */
        @JavascriptInterface fun setToken(t: String) {
            if (t.isNotEmpty() && Store.token(this@MainActivity) != t) Store.setToken(this@MainActivity, t)
        }

        @JavascriptInterface fun status(): String {
            val c = this@MainActivity
            val pm = c.getSystemService(POWER_SERVICE) as PowerManager
            val next = try { Scheduler.scheduleNext(c) } catch (e: Exception) { null }
            val notif = Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            return org.json.JSONObject()
                .put("armed", Store.armed(c))
                .put("logged_in", Store.loggedIn(c))
                .put("has_state", Store.state(c) != null)
                .put("next_at", next?.atMillis ?: 0L)
                .put("next_time", next?.time ?: "")
                .put("last_sync", Store.lastSync(c))
                .put("error", Store.lastError(c) ?: "")
                .put("battery_ok", pm.isIgnoringBatteryOptimizations(c.packageName))
                .put("notif_ok", notif)
                .toString()
        }

        @JavascriptInterface fun fixPermissions() {
            runOnUiThread { askNotif(); askBattery() }
        }

        @JavascriptInterface fun version(): String =
            org.json.JSONObject().put("code", BuildConfig.VERSION_CODE).put("name", BuildConfig.VERSION_NAME).toString()

        @JavascriptInterface fun updateStart() { Updater.download(this@MainActivity) }

        @JavascriptInterface fun updateStatus(): String = Updater.status()

        @JavascriptInterface fun updateInstall(): String {
            var r = "belum_siap"
            val latch = java.util.concurrent.CountDownLatch(1)
            runOnUiThread { r = Updater.install(this@MainActivity); latch.countDown() }
            latch.await(3, java.util.concurrent.TimeUnit.SECONDS)
            return r
        }

        @JavascriptInterface fun login(school: String, pin: String) {
            Thread {
                try {
                    Api.login(this@MainActivity, pin, school)
                    SyncWorker.sync(this@MainActivity)
                    SyncWorker.enqueuePeriodic(this@MainActivity)
                } catch (_: Exception) {}
            }.start()
        }

        @JavascriptInterface fun logout() {
            Store.setArmed(this@MainActivity, false)
            Scheduler.scheduleNext(this@MainActivity)
            SyncWorker.cancel(this@MainActivity)
            BellService.stop(this@MainActivity)
            val server = Store.server(this@MainActivity)
            Store.clear(this@MainActivity)
            Store.setServer(this@MainActivity, server)
        }

        @JavascriptInterface fun sync() {
            Thread { SyncWorker.sync(this@MainActivity) }.start()
        }

        @JavascriptInterface fun ring(audioId: String, duration: Int, label: String) {
            BellService.start(this@MainActivity, audioId.ifEmpty { null }, duration, label)
        }

        @JavascriptInterface fun stop() {
            BellService.stop(this@MainActivity)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.statusBarColor = Color.parseColor("#0E1A2C")
        if (Store.loggedIn(this)) { FileServer.ensure(this); Thread { try { Api.phoneRegister(this) } catch (_: Exception) {} }.start() }
        web = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Color.parseColor("#0E1A2C"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            addJavascriptInterface(Bridge(), "BelNative")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                    val host = Uri.parse(Store.server(this@MainActivity)).host
                    if (r.url.host == host) return false
                    try { startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (_: Exception) {}
                    return true
                }

                override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                    if (!r.isForMainFrame) return
                    v.loadData(
                        "<html><body style='font-family:sans-serif;background:#0E1A2C;color:#fff;text-align:center;padding:48px 24px'>" +
                            "<h2>Tidak ada koneksi</h2><p>Aplikasi belum bisa terhubung ke server. Alarm bel yang sudah tersimpan di HP tetap berbunyi.</p>" +
                            "<p><a style='color:#E8A800;font-size:20px' href='${Store.server(this@MainActivity)}'>Coba lagi</a></p></body></html>",
                        "text/html", "utf-8",
                    )
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                    chooser?.onReceiveValue(null)
                    chooser = cb
                    return try {
                        startActivityForResult(p.createIntent(), 9)
                        true
                    } catch (e: Exception) {
                        chooser = null
                        false
                    }
                }
            }
        }
        setContentView(web)
        if (b != null) web.restoreState(b) else web.loadUrl(Store.server(this))
        if (Store.loggedIn(this)) Thread { SyncWorker.sync(this) }.start()
        StandbyService.sync(this)
    }

    override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        if (req == 9) {
            chooser?.onReceiveValue(if (res == RESULT_OK && data != null) WebChromeClient.FileChooserParams.parseResult(res, data) else null)
            chooser = null
        } else super.onActivityResult(req, res, data)
    }

    override fun onSaveInstanceState(o: Bundle) {
        super.onSaveInstanceState(o)
        web.saveState(o)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    private fun askNotif() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    private fun askBattery() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            try { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (_: Exception) {}
        }
    }
}
