package com.examsignal.detector

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.wifi.ScanResult
import android.net.wifi.WifiManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

class WifiScannerManager(private val context: Context) {

    data class Ap(
        val bssid: String,
        var ssid: String,
        var rssi: Int,
        var maxRssi: Int,
        var quality: Int,
        var freqKhz: Int,
        var cap: Int,
        var bssType: Int,
        var width: Int,
        var centerCh: Int,
        val first: Long,
        var last: Long,
        var seen: Int,
        val ouis: MutableList<String> = ArrayList(),
        val histT: MutableList<Long> = ArrayList(),
        val histR: MutableList<Int> = ArrayList()
    )

    private val lock = Any()
    private val aps = LinkedHashMap<String, Ap>()
    private val executor = Executors.newSingleThreadScheduledExecutor()
    private var future: ScheduledFuture<*>? = null
    private var receiverRegistered = false

    @Volatile var status: String = "시작 전"
    @Volatile var error: String = ""
    @Volatile var lastScan: Long = 0
    @Volatile var scans: Int = 0

    private val wifiManager: WifiManager? =
        context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager

    private val scanReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            readResults()
        }
    }

    fun start() {
        if (wifiManager == null) {
            status = "지원 안 함"
            error = "Wi-Fi 어댑터가 없습니다."
            return
        }
        if (!receiverRegistered) {
            val filter = IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(scanReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                context.registerReceiver(scanReceiver, filter)
            }
            receiverRegistered = true
        }
        if (future == null) {
            future = executor.scheduleWithFixedDelay({
                triggerScan()
            }, 0, 10, TimeUnit.SECONDS)
        }
    }

    fun stop() {
        future?.cancel(false)
        future = null
        if (receiverRegistered) {
            try {
                context.unregisterReceiver(scanReceiver)
            } catch (_: Exception) {
            }
            receiverRegistered = false
        }
        status = "중지됨"
    }

    fun clear() {
        synchronized(lock) {
            aps.clear()
            scans = 0
        }
    }

    @Suppress("DEPRECATION")
    @SuppressLint("MissingPermission")
    private fun triggerScan() {
        val wm = wifiManager ?: return
        try {
            if (!wm.isWifiEnabled) {
                status = "꺼짐"
                error = "Wi-Fi가 꺼져 있습니다."
                return
            }
            wm.startScan()
            readResults()
        } catch (e: SecurityException) {
            status = "권한 필요"
            error = "위치 권한이 필요합니다."
        } catch (e: Exception) {
            status = "오류"
            error = e.message ?: "Wi-Fi 스캔 오류"
        }
    }

    @Suppress("DEPRECATION")
    @SuppressLint("MissingPermission")
    private fun readResults() {
        val wm = wifiManager ?: return
        try {
            val results: List<ScanResult> = wm.scanResults ?: emptyList()
            val now = System.currentTimeMillis()
            synchronized(lock) {
                scans++
                lastScan = now
                for (sr in results) {
                    val bssid = (sr.BSSID ?: continue).replace(":", "").lowercase()
                    if (bssid.length != 12) continue

                    val ssid = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        sr.wifiSsid?.toString()?.trim('"') ?: (sr.SSID ?: "")
                    } else {
                        sr.SSID ?: ""
                    }
                    val rssi = sr.level
                    val freqKhz = sr.frequency * 1000
                    val quality = ((rssi + 100) * 2).coerceIn(0, 100)
                    val capsStr = sr.capabilities ?: ""
                    val locked = capsStr.contains("WPA", true) || capsStr.contains("WEP", true) || capsStr.contains("SAE", true) || capsStr.contains("EAP", true)
                    val capBits = if (locked) 0x11 else 0x01
                    val bssType = if (capsStr.contains("IBSS", true)) 2 else 1

                    val widthMhz = when (sr.channelWidth) {
                        ScanResult.CHANNEL_WIDTH_40MHZ -> 40
                        ScanResult.CHANNEL_WIDTH_80MHZ -> 80
                        ScanResult.CHANNEL_WIDTH_160MHZ, ScanResult.CHANNEL_WIDTH_80MHZ_PLUS_MHZ -> 160
                        else -> 20
                    }
                    val centerCh = if (sr.centerFreq0 > 0) freqToChannel(sr.centerFreq0) else 0

                    var ap = aps[bssid]
                    if (ap == null) {
                        ap = Ap(
                            bssid = bssid,
                            ssid = ssid,
                            rssi = rssi,
                            maxRssi = rssi,
                            quality = quality,
                            freqKhz = freqKhz,
                            cap = capBits,
                            bssType = bssType,
                            width = widthMhz,
                            centerCh = centerCh,
                            first = now,
                            last = now,
                            seen = 0
                        )
                        aps[bssid] = ap
                    }
                    ap.last = now
                    ap.seen++
                    ap.rssi = rssi
                    if (rssi > ap.maxRssi) ap.maxRssi = rssi
                    ap.quality = quality
                    if (ssid.isNotEmpty()) ap.ssid = ssid
                    ap.freqKhz = freqKhz
                    ap.cap = capBits
                    ap.bssType = bssType
                    ap.width = widthMhz
                    ap.centerCh = centerCh

                    // Extract vendor OUIs from Information Elements on Android 11+ (API 30+)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        sr.informationElements?.forEach { ie ->
                            if (ie.id == 221) { // Vendor Specific IE
                                val buf = ie.bytes
                                if (buf != null && buf.remaining() >= 3) {
                                    val b0 = buf.get().toInt() and 0xFF
                                    val b1 = buf.get().toInt() and 0xFF
                                    val b2 = buf.get().toInt() and 0xFF
                                    val oui = String.format("%02x%02x%02x", b0, b1, b2)
                                    if (!ap.ouis.contains(oui)) ap.ouis.add(oui)
                                }
                            }
                        }
                    }

                    ap.histT.add(now)
                    ap.histR.add(rssi)
                    if (ap.histT.size > 600) {
                        ap.histT.removeAt(0)
                        ap.histR.removeAt(0)
                    }
                }
            }
            status = "스캔 중"
            error = ""
        } catch (e: SecurityException) {
            status = "권한 필요"
            error = "위치 권한이 필요합니다."
        } catch (e: Exception) {
            status = "오류"
            error = e.message ?: "읽기 오류"
        }
    }

    private fun freqToChannel(mhz: Int): Int {
        return when {
            mhz in 2412..2472 -> (mhz - 2407) / 5
            mhz == 2484 -> 14
            mhz in 5000 until 5925 -> (mhz - 5000) / 5
            mhz in 5925..7125 -> (mhz - 5950) / 5
            else -> 0
        }
    }

    fun toJson(): JSONObject {
        val root = JSONObject()
        root.put("status", status)
        root.put("error", error)
        root.put("lastScan", lastScan)
        root.put("scans", scans)
        val arr = JSONArray()
        synchronized(lock) {
            for (w in aps.values) {
                val o = JSONObject()
                o.put("b", w.bssid)
                o.put("s", w.ssid)
                o.put("r", w.rssi)
                o.put("mx", w.maxRssi)
                o.put("q", w.quality)
                o.put("fq", w.freqKhz)
                o.put("cap", w.cap)
                o.put("bt", w.bssType)
                o.put("bc", 100)
                o.put("w", w.width)
                o.put("cc", w.centerCh)
                o.put("f", w.first)
                o.put("l", w.last)
                o.put("n", w.seen)

                val ouArr = JSONArray()
                for (ou in w.ouis) ouArr.put(ou)
                o.put("ou", ouArr)

                val spArr = JSONArray()
                val startIdx = maxOf(0, w.histT.size - 45)
                for (i in startIdx until w.histT.size) {
                    val pt = JSONArray()
                    pt.put(w.histT[i])
                    pt.put(w.histR[i])
                    spArr.put(pt)
                }
                o.put("sp", spArr)
                arr.put(o)
            }
        }
        root.put("list", arr)
        return root
    }

    fun histJson(bssid: String): JSONArray {
        val arr = JSONArray()
        synchronized(lock) {
            val w = aps[bssid.lowercase()] ?: return arr
            for (i in w.histT.indices) {
                val pt = JSONArray()
                pt.put(w.histT[i])
                pt.put(w.histR[i])
                arr.put(pt)
            }
        }
        return arr
    }
}
