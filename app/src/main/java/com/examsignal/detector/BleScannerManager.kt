package com.examsignal.detector

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

class BleScannerManager(private val context: Context) {

    data class MfEntry(val company: Int, var hex: String, var t: Long)

    data class BleDev(
        val addr: String,
        var addrType: String,
        val first: Long,
        var last: Long,
        var count: Int,
        var ema: Double,
        var lastRssi: Int,
        var maxRssi: Int,
        var name: String,
        var appearance: Int,
        var txPower: Int,
        var connectable: Boolean,
        val mf: MutableMap<Int, MfEntry> = LinkedHashMap(),
        val svc: MutableList<String> = ArrayList(),
        val svcData: MutableMap<String, String> = LinkedHashMap(),
        val histT: MutableList<Long> = ArrayList(),
        val histR: MutableList<Int> = ArrayList()
    )

    private val lock = Any()
    private val devs = LinkedHashMap<String, BleDev>()
    private val maxDevs = 1200
    private val bucketMs = 2000L

    @Volatile var status: String = "시작 전"
    @Volatile var error: String = ""
    @Volatile var totalPackets: Long = 0

    private var scanner: BluetoothLeScanner? = null
    private var scanning = false

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            handleResult(result)
        }

        override fun onBatchScanResults(results: MutableList<ScanResult>) {
            for (r in results) handleResult(r)
        }

        override fun onScanFailed(errorCode: Int) {
            status = "오류"
            error = "BLE 스캔 실패 (코드 $errorCode)"
            scanning = false
        }
    }

    @SuppressLint("MissingPermission")
    fun start() {
        if (scanning) return
        try {
            val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            val adapter: BluetoothAdapter? = bm?.adapter
            if (adapter == null) {
                status = "지원 안 함"
                error = "블루투스 어댑터가 없습니다."
                return
            }
            if (!adapter.isEnabled) {
                status = "꺼짐"
                error = "블루투스가 꺼져 있습니다."
                return
            }
            val leScanner = adapter.bluetoothLeScanner
            if (leScanner == null) {
                status = "오류"
                error = "BLE 스캐너를 열 수 없습니다."
                return
            }
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                .build()
            leScanner.startScan(null, settings, scanCallback)
            scanner = leScanner
            scanning = true
            status = "수신 중"
            error = ""
        } catch (e: SecurityException) {
            status = "권한 필요"
            error = "블루투스/위치 권한이 필요합니다."
        } catch (e: Exception) {
            status = "오류"
            error = e.message ?: "알 수 없는 오류"
        }
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        if (!scanning) return
        try {
            scanner?.stopScan(scanCallback)
        } catch (_: Exception) {
        }
        scanning = false
        status = "중지됨"
    }

    fun clear() {
        synchronized(lock) {
            devs.clear()
            totalPackets = 0
        }
    }

    @SuppressLint("MissingPermission")
    private fun handleResult(result: ScanResult) {
        val now = System.currentTimeMillis()
        val rawAddr = result.device?.address ?: return
        val addrHex = rawAddr.replace(":", "").lowercase()
        if (addrHex.length != 12) return

        val rssi = result.rssi
        val record = result.scanRecord
        val localName = record?.deviceName ?: try { result.device?.name ?: "" } catch (_: Exception) { "" }
        val txPower = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && result.txPower != ScanResult.TX_POWER_NOT_PRESENT) {
            result.txPower
        } else {
            record?.txPowerLevel ?: 127
        }
        val connectable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) result.isConnectable else false

        // Estimate address type from top 2 bits if Android doesn't expose it directly
        val firstByte = addrHex.substring(0, 2).toIntOrNull(16) ?: 0
        val addrType = if ((firstByte and 0x02) != 0) "Random" else "Public"

        synchronized(lock) {
            totalPackets++
            var dev = devs[addrHex]
            if (dev == null) {
                if (devs.size >= maxDevs) {
                    val oldestKey = devs.entries.minByOrNull { it.value.last }?.key
                    if (oldestKey != null) devs.remove(oldestKey)
                }
                dev = BleDev(
                    addr = addrHex,
                    addrType = addrType,
                    first = now,
                    last = now,
                    count = 0,
                    ema = rssi.toDouble(),
                    lastRssi = rssi,
                    maxRssi = rssi,
                    name = localName,
                    appearance = -1,
                    txPower = txPower,
                    connectable = connectable
                )
                devs[addrHex] = dev
            }

            dev.last = now
            dev.count++
            dev.lastRssi = rssi
            dev.ema = dev.ema * 0.7 + rssi * 0.3
            if (rssi > dev.maxRssi) dev.maxRssi = rssi
            if (localName.isNotEmpty()) dev.name = localName
            if (txPower != 127) dev.txPower = txPower
            if (connectable) dev.connectable = true

            // Manufacturer specific data
            val msd = record?.manufacturerSpecificData
            if (msd != null) {
                for (i in 0 until msd.size()) {
                    val companyId = msd.keyAt(i)
                    val bytes = msd.valueAt(i) ?: continue
                    val hex = bytesToHex(bytes)
                    val existing = dev.mf[companyId]
                    if (existing == null) {
                        dev.mf[companyId] = MfEntry(companyId, hex, now)
                    } else {
                        existing.hex = hex
                        existing.t = now
                    }
                }
            }

            // Service UUIDs
            record?.serviceUuids?.forEach { parcelUuid ->
                val shortUuid = normalizeUuid(parcelUuid.uuid.toString())
                if (shortUuid.isNotEmpty() && !dev.svc.contains(shortUuid)) {
                    dev.svc.add(shortUuid)
                }
            }

            // Service Data
            record?.serviceData?.forEach { (parcelUuid, bytes) ->
                val shortUuid = normalizeUuid(parcelUuid.uuid.toString())
                if (shortUuid.isNotEmpty() && bytes != null) {
                    dev.svcData[shortUuid] = bytesToHex(bytes)
                    if (!dev.svc.contains(shortUuid)) dev.svc.add(shortUuid)
                }
            }

            // Parse GAP Appearance (AD Type 0x19) from raw scanRecord bytes if present
            val rawBytes = record?.bytes
            if (rawBytes != null) {
                val ap = parseGapAppearance(rawBytes)
                if (ap >= 0) dev.appearance = ap
            }

            // History bucketing (every 2 seconds)
            if (dev.histT.isEmpty() || now - dev.histT.last() >= bucketMs) {
                dev.histT.add(now)
                dev.histR.add(rssi)
                if (dev.histT.size > 1800) {
                    dev.histT.removeAt(0)
                    dev.histR.removeAt(0)
                }
            } else {
                val lastIdx = dev.histR.size - 1
                if (rssi > dev.histR[lastIdx]) dev.histR[lastIdx] = rssi
            }
        }
    }

    fun toJson(): JSONObject {
        val root = JSONObject()
        root.put("status", status)
        root.put("error", error)
        root.put("total", totalPackets)
        val arr = JSONArray()
        synchronized(lock) {
            for (d in devs.values) {
                val o = JSONObject()
                o.put("a", d.addr)
                o.put("at", d.addrType)
                o.put("f", d.first)
                o.put("l", d.last)
                o.put("n", d.count)
                o.put("r", d.ema.roundToInt())
                o.put("rl", d.lastRssi)
                o.put("mx", d.maxRssi)
                o.put("nm", d.name)
                o.put("ap", d.appearance)
                o.put("tx", d.txPower)
                o.put("cn", d.connectable)

                val mfArr = JSONArray()
                for (m in d.mf.values) {
                    val mo = JSONObject()
                    mo.put("c", m.company)
                    mo.put("h", m.hex)
                    mo.put("t", m.t)
                    mfArr.put(mo)
                }
                o.put("mf", mfArr)

                val svArr = JSONArray()
                for (s in d.svc) svArr.put(s)
                o.put("sv", svArr)

                val sdObj = JSONObject()
                for ((k, v) in d.svcData) sdObj.put(k, v)
                o.put("sd", sdObj)

                val spArr = JSONArray()
                val startIdx = maxOf(0, d.histT.size - 45)
                for (i in startIdx until d.histT.size) {
                    val pt = JSONArray()
                    pt.put(d.histT[i])
                    pt.put(d.histR[i])
                    spArr.put(pt)
                }
                o.put("sp", spArr)
                arr.put(o)
            }
        }
        root.put("list", arr)
        return root
    }

    fun histJson(addrHex: String): JSONArray {
        val arr = JSONArray()
        synchronized(lock) {
            val d = devs[addrHex.lowercase()] ?: return arr
            for (i in d.histT.indices) {
                val pt = JSONArray()
                pt.put(d.histT[i])
                pt.put(d.histR[i])
                arr.put(pt)
            }
        }
        return arr
    }

    private fun bytesToHex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append(String.format("%02x", b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun normalizeUuid(uuidStr: String): String {
        val lower = uuidStr.lowercase()
        // Standard Bluetooth Base UUID: 0000xxxx-0000-1000-8000-00805f9b34fb -> xxxx
        return if (lower.startsWith("0000") && lower.endsWith("-0000-1000-8000-00805f9b34fb")) {
            lower.substring(4, 8)
        } else {
            lower
        }
    }

    private fun parseGapAppearance(raw: ByteArray): Int {
        var i = 0
        while (i < raw.size) {
            val len = raw[i].toInt() and 0xFF
            if (len == 0 || i + len >= raw.size) break
            val type = raw[i + 1].toInt() and 0xFF
            if (type == 0x19 && len >= 3) {
                val lo = raw[i + 2].toInt() and 0xFF
                val hi = raw[i + 3].toInt() and 0xFF
                return (hi shl 8) or lo
            }
            i += len + 1
        }
        return -1
    }
}
