package com.examsignal.detector

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.concurrent.Executors

class LocalHttpServer(
    private val context: Context,
    private val ble: BleScannerManager,
    private val wifi: WifiScannerManager,
    private val onAlert: () -> Unit,
    private val onOpenFolder: (String) -> Unit,
    private val onQuit: () -> Unit
) {
    private val startedAt = System.currentTimeMillis()
    private val pool = Executors.newCachedThreadPool()
    private var serverSocket: ServerSocket? = null
    @Volatile private var running = false
    var port: Int = 0
        private set

    fun start(): Int {
        val ss = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        serverSocket = ss
        port = ss.localPort
        running = true
        Thread {
            while (running) {
                try {
                    val client = ss.accept()
                    pool.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running) break
                }
            }
        }.apply { isDaemon = true; start() }
        return port
    }

    fun stop() {
        running = false
        try { serverSocket?.close() } catch (_: Exception) {}
        pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            s.soTimeout = 5000
            val input = BufferedInputStream(s.getInputStream())
            val output = s.getOutputStream()

            val headerBytes = ByteArrayOutputStream()
            var prev3 = 0; var prev2 = 0; var prev1 = 0
            while (true) {
                val b = input.read()
                if (b == -1) return
                headerBytes.write(b)
                if (prev3 == 13 && prev2 == 10 && prev1 == 13 && b == 10) break
                if (headerBytes.size() > 32768) return
                prev3 = prev2; prev2 = prev1; prev1 = b
            }

            val headerText = headerBytes.toString("UTF-8")
            val lines = headerText.split("
")
            if (lines.isEmpty()) return
            val parts = lines[0].split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            var contentLength = 0
            for (i in 1 until lines.size) {
                val idx = lines[i].indexOf(':')
                if (idx > 0) {
                    val k = lines[i].substring(0, idx).trim().lowercase()
                    val v = lines[i].substring(idx + 1).trim()
                    if (k == "content-length") contentLength = v.toIntOrNull() ?: 0
                }
            }

            val body = if (contentLength > 0 && contentLength <= 20 * 1024 * 1024) {
                val buf = ByteArray(contentLength)
                var read = 0
                while (read < contentLength) {
                    val n = input.read(buf, read, contentLength - read)
                    if (n <= 0) break
                    read += n
                }
                buf
            } else ByteArray(0)

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val query = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""

            when {
                method == "GET" && (path == "/" || path == "/index.html") ->
                    sendAsset(output, "index.html", "text/html; charset=utf-8")
                method == "GET" && path == "/classify.js" ->
                    sendAsset(output, "classify.js", "text/javascript; charset=utf-8")
                method == "GET" && path == "/tables.js" ->
                    sendAsset(output, "tables.js", "text/javascript; charset=utf-8")
                method == "GET" && (path == "/icon.png" || path == "/favicon.ico") ->
                    sendAsset(output, "icon.png", "image/png")
                method == "GET" && path == "/state" -> {
                    val st = JSONObject()
                    st.put("now", System.currentTimeMillis())
                    st.put("started", startedAt)
                    st.put("ver", "0.6.1-android")
                    st.put("dir", "Download/ExamSignalDetector")
                    st.put("ble", ble.toJson())
                    st.put("wifi", wifi.toJson())
                    send(output, 200, "application/json; charset=utf-8", st.toString().toByteArray(Charsets.UTF_8))
                }
                method == "GET" && path == "/hist" -> {
                    val kind = queryParam(query, "k")
                    val id = queryParam(query, "id")
                    val arr = if (kind == "wifi") wifi.histJson(id) else ble.histJson(id)
                    send(output, 200, "application/json; charset=utf-8", arr.toString().toByteArray(Charsets.UTF_8))
                }
                method == "POST" && path == "/save" -> {
                    val safeName = sanitizeFilename(queryParam(query, "name"))
                    val savedPath = saveToDownloads(safeName, body)
                    send(output, 200, "text/plain; charset=utf-8", savedPath.toByteArray(Charsets.UTF_8))
                }
                method == "POST" && path == "/clear" -> {
                    ble.clear()
                    wifi.clear()
                    send(output, 200, "text/plain; charset=utf-8", "ok".toByteArray())
                }
                method == "POST" && path == "/alert" -> {
                    onAlert()
                    send(output, 200, "text/plain; charset=utf-8", "ok".toByteArray())
                }
                method == "POST" && path == "/openfolder" -> {
                    onOpenFolder("Download/ExamSignalDetector")
                    send(output, 200, "text/plain; charset=utf-8", "ok".toByteArray())
                }
                method == "POST" && path == "/quit" -> {
                    send(output, 200, "text/plain; charset=utf-8", "ok".toByteArray())
                    onQuit()
                }
                else -> send(output, 404, "text/plain; charset=utf-8", "not found".toByteArray())
            }
        }
    }

    private fun sendAsset(output: OutputStream, assetName: String, contentType: String) {
        val bytes = context.assets.open(assetName).use { it.readBytes() }
        send(output, 200, contentType, bytes)
    }

    private fun send(output: OutputStream, code: Int, contentType: String, body: ByteArray) {
        val statusText = if (code == 200) "OK" else "Not Found"
        val header = "HTTP/1.1 $code $statusText
" +
            "Content-Type: $contentType
" +
            "Content-Length: ${body.size}
" +
            "Cache-Control: no-store
" +
            "X-Content-Type-Options: nosniff
" +
            "Connection: close

"
        output.write(header.toByteArray(Charsets.US_ASCII))
        output.write(body)
        output.flush()
    }

    private fun queryParam(query: String, key: String): String {
        if (query.isEmpty()) return ""
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0 && pair.substring(0, idx) == key) {
                return URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
            }
        }
        return ""
    }

    private fun sanitizeFilename(name: String): String {
        val cleaned = name.replace(Regex("[\\/:*?"<>|]"), "_").trim().trimStart('.')
        return if (cleaned.isEmpty()) "record.csv" else cleaned.take(120)
    }

    @Suppress("DEPRECATION")
    private fun saveToDownloads(fileName: String, data: ByteArray): String {
        val mime = if (fileName.endsWith(".png", true)) "image/png" else "text/csv"
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ExamSignalDetector")
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            if (uri != null) {
                resolver.openOutputStream(uri)?.use { it.write(data) }
            }
            "Download/ExamSignalDetector/$fileName"
        } else {
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "ExamSignalDetector")
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, fileName)
            FileOutputStream(file).use { it.write(data) }
            file.absolutePath
        }
    }
}
