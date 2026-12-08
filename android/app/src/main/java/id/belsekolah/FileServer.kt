package id.belsekolah

import android.content.Context
import java.io.BufferedInputStream
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Server file kecil di HP: ESP32 mengambil file suara dari sini lewat Wi-Fi sekolah (tanpa lewat internet/server).
 * Hanya melayani GET /a/<id>?k=<kunci> (mendukung Range) dan hanya file di pustaka suara HP ini.
 */
object FileServer {
    @Volatile private var server: ServerSocket? = null
    @Volatile var port = 0
        private set
    private val pool = Executors.newFixedThreadPool(4)
    private val ID_RE = Regex("^[0-9a-fA-F-]{36}$")

    @Synchronized fun ensure(c: Context) {
        val s = server
        if (s != null && !s.isClosed) return
        val app = c.applicationContext
        for (p in 8765..8785) {
            try {
                val ss = ServerSocket(p)
                server = ss; port = p
                Thread({ accept(app, ss) }, "file-server").apply { isDaemon = true }.start()
                return
            } catch (_: Exception) { /* port terpakai: coba berikutnya */ }
        }
    }

    private fun accept(c: Context, ss: ServerSocket) {
        while (!ss.isClosed) {
            val sock = try { ss.accept() } catch (_: Exception) { break }
            try { pool.execute { handle(c, sock) } } catch (_: Exception) { try { sock.close() } catch (_: Exception) {} }
        }
        synchronized(this) { if (server === ss) { server = null; port = 0 } }
    }

    private fun readLine(i: java.io.InputStream): String? {
        val sb = StringBuilder()
        while (sb.length < 4096) {
            val b = i.read()
            if (b < 0) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) return sb.toString().trimEnd('\r')
            sb.append(b.toChar())
        }
        return null
    }

    private fun send(o: java.io.OutputStream, code: Int, msg: String, extra: String = "", len: Long = 0) {
        o.write("HTTP/1.1 $code $msg\r\nContent-Length: $len\r\nConnection: close\r\n$extra\r\n".toByteArray())
        o.flush()
    }

    private fun handle(c: Context, sock: Socket) {
        try {
            sock.soTimeout = 20000
            val inp = BufferedInputStream(sock.getInputStream())
            val out = sock.getOutputStream()
            val first = readLine(inp) ?: return
            var range: String? = null
            var n = 0
            while (n++ < 40) {
                val h = readLine(inp) ?: break
                if (h.isEmpty()) break
                if (h.startsWith("Range:", ignoreCase = true)) range = h.substringAfter(':').trim()
            }
            val parts = first.split(' ')
            if (parts.size < 2 || (parts[0] != "GET" && parts[0] != "HEAD")) return send(out, 405, "Method Not Allowed")
            val path = parts[1].substringBefore('?')
            val key = parts[1].substringAfter("k=", "").substringBefore('&')
            val real = Store.serveKey(c)
            if (!MessageDigest.isEqual(key.toByteArray(), real.toByteArray())) return send(out, 403, "Forbidden")
            val id = path.removePrefix("/a/")
            if (!path.startsWith("/a/") || !ID_RE.matches(id)) return send(out, 404, "Not Found")
            val f = LocalAudio.file(c, id)
            if (!f.exists()) return send(out, 404, "Not Found")
            val total = f.length()
            var start = 0L; var end = total - 1
            var partial = false
            val m = range?.let { Regex("bytes=(\\d*)-(\\d*)").find(it) }
            if (m != null) {
                val a = m.groupValues[1]; val b = m.groupValues[2]
                if (a.isNotEmpty()) { start = a.toLong(); if (b.isNotEmpty()) end = minOf(end, b.toLong()) }
                else if (b.isNotEmpty()) { start = maxOf(0, total - b.toLong()) }
                partial = true
            }
            if (start > end || start >= total) return send(out, 416, "Range Not Satisfiable", "Content-Range: bytes */$total\r\n")
            val len = end - start + 1
            val hdr = (if (partial) "Content-Range: bytes $start-$end/$total\r\n" else "") + "Accept-Ranges: bytes\r\nContent-Type: application/octet-stream\r\n"
            send(out, if (partial) 206 else 200, if (partial) "Partial Content" else "OK", hdr, len)
            if (parts[0] == "HEAD") return
            RandomAccessFile(f, "r").use { r ->
                r.seek(start)
                val buf = ByteArray(8192)
                var left = len
                while (left > 0) {
                    val k = r.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                    if (k <= 0) break
                    out.write(buf, 0, k)
                    left -= k
                }
            }
            out.flush()
        } catch (_: Exception) {
        } finally {
            try { sock.close() } catch (_: Exception) {}
        }
    }

    /** Alamat IPv4 HP di Wi-Fi (bukan data seluler), atau null bila tidak tersambung ke Wi-Fi. */
    fun lanIp(): String? {
        return try {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback && it.name.startsWith("wlan") }
                .flatMap { it.inetAddresses.toList() }
                .filterIsInstance<Inet4Address>()
                .firstOrNull { it.isSiteLocalAddress }?.hostAddress
        } catch (_: Exception) { null }
    }
}
