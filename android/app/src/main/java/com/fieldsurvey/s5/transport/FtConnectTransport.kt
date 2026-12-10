package com.fieldsurvey.s5.transport

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * IPC client for Fukui Computer FTConnect (`jp.co.fukuicompu.FTConnect.Service`),
 * allowing Trimble S5 / S9 / FOCUS 35 / FOCUS 50 control via the installed FTConnect
 * Android Messenger service without needing proprietary 0xA1 SLIP keys directly.
 */
class FtConnectTransport(
    private val context: Context,
    private val scope: CoroutineScope
) {
    companion object {
        const val FTCONNECT_PACKAGE = "jp.co.fukuicompu.ftconnect"
        const val FTCONNECT_SERVICE = "jp.co.fukuicompu.FTConnect.Service"

        // Handshake & Session
        const val MSG_CHECK_PERMISSION = 10015
        const val MSG_CHECK_PERMISSION_RESPONSE = 10016
        const val MSG_CONNECT_TS_BLUETOOTH = 10050
        const val MSG_CONNECT_TS_BLUETOOTH_RADIO = 10051
        const val MSG_CONNECT_TS_BLUETOOTH_RESPONSE = 10055
        const val MSG_CONNECT_TS_WIFI = 10060
        const val MSG_CONNECT_TS_WIFI_RESPONSE = 10065
        const val MSG_REQUEST_RECONNECT_WIFI = 10066
        const val MSG_DISCONNECT_TRIMBLE_TS = 10100
        const val MSG_DISCONNECT_TRIMBLE_TS_RESPONSE = 10101
        const val MSG_LINKDOWN_TRIMBLE_TS = 10102
        const val MSG_ERROR_RESPONSE_MODE = 20000

        // Parameters & Target / Lights
        const val MSG_GET_SETTING_PARAM = 10200
        const val MSG_GET_SETTING_PARAM_RESPONSE = 10201
        const val MSG_SET_SETTING_PARAM = 10210
        const val MSG_SET_SETTING_PARAM_RESPONSE = 10211
        const val MSG_SET_LOCK_MODE = 10244
        const val MSG_SET_LOCK_MODE_RESPONSE = 10245
        const val MSG_CHANGE_PRISM_TARGET = 10250
        const val MSG_CHANGE_PRISM_TARGET_RESPONSE = 10251
        const val MSG_GET_PRISM_TARGET = 10252
        const val MSG_GET_PRISM_TARGET_RESPONSE = 10253
        const val MSG_PRISM_WORKINGMODE_FIX = 10255
        const val MSG_PRISM_WORKINGMODE_FIX_RESPONSE = 10256
        const val MSG_SET_GUIDELIGHT = 10260
        const val MSG_SET_GUIDELIGHT_RESPONSE = 10261
        const val MSG_SET_STATUS_LIGHT = 10280
        const val MSG_SET_STATUS_LIGHT_RESPONSE = 10281
        const val MSG_SET_ZERO_HORIZON_ANGLE = 10290
        const val MSG_SET_SEARCH_RANGE = 10291

        // Search & Observation
        const val MSG_SEARCH_START = 10300
        const val MSG_SEARCH_START_RESPONSE = 10301
        const val MSG_SEARCH_STATE = 10305
        const val MSG_SEARCH_STOP = 10350
        const val MSG_SEARCH_STOP_RESPONSE = 10351
        const val MSG_OBSERVE_VHSD = 10500
        const val MSG_OBSERVE_VH = 10501
        const val MSG_OBSERVE_RESPONSE = 10510
        const val MSG_OBSERVE_STOP = 10520
        const val MSG_OBSERVE_STOP_RESPONSE = 10521

        // Tracking & Monitoring
        const val MSG_TRACKING_START = 10550
        const val MSG_TRACKING_START_RESPONSE = 10551
        const val MSG_TRACKING_STATE_CHANGED = 10556
        const val MSG_TRACKING_STOP = 10600
        const val MSG_TRACKING_STOP_RESPONSE = 10601
        const val MSG_MONITORING_START = 10800
        const val MSG_MONITORING_START_RESPONSE = 10801
        const val MSG_MONITORING_STOP = 10805
        const val MSG_MONITORING_STOP_RESPONSE = 10806
        const val MSG_MONITORING_GET = 10810

        // Servo & Joystick
        const val MSG_JOYSTICK_TURN_START = 10700
        const val MSG_JOYSTICK_TURN_START_RESPONSE = 10701
        const val MSG_JOYSTICK_TURN_STOP = 10702
        const val MSG_JOYSTICK_TURN_STOP_RESPONSE = 10703
        const val MSG_ROTATE_START = 10900
        const val MSG_ROTATE_START_RESPONSE = 10901
        const val MSG_ROTATE_TO_STOP = 10910
        const val MSG_ROTATE_TO_STOP_RESPONSE = 10911
        const val MSG_ROTATE_BY_START = 10920
        const val MSG_ROTATE_BY_START_RESPONSE = 10921
    }

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 128)
    val events: SharedFlow<String> = _events

    @Volatile
    var isConnected: Boolean = false
        private set

    @Volatile
    var connectionLabel: String = "FTConnect未接続"
        private set

    private var serviceMessenger: Messenger? = null
    private var serviceBound = false
    private var bindDeferred: CompletableDeferred<Boolean>? = null
    private val pendingResponses = ConcurrentHashMap<Int, CompletableDeferred<Bundle?>>()
    private val rpcMutex = Mutex()

    private val incomingHandler = object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(msg: Message) {
            val data = msg.data?.apply { classLoader = context.classLoader }
            val waiter = pendingResponses.remove(msg.what)
            if (waiter != null) {
                waiter.complete(data)
            }
            handleServiceNotification(msg.what, data)
        }
    }

    private val clientMessenger = Messenger(incomingHandler)

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            serviceMessenger = Messenger(service)
            serviceBound = true
            bindDeferred?.complete(true)
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            serviceMessenger = null
            serviceBound = false
            val wasConnected = isConnected
            isConnected = false
            pendingResponses.values.forEach { it.cancel() }
            pendingResponses.clear()
            bindDeferred?.complete(false)
            if (wasConnected) {
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnectサービスとの接続が切断されました")
                }
            }
        }
    }

    fun isInstalled(): Boolean {
        return runCatching {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(FTCONNECT_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(FTCONNECT_PACKAGE, 0)
            }
            true
        }.getOrDefault(false)
    }

    private fun emitJsonEvent(type: String, builder: JSONObject.() -> Unit) {
        val json = JSONObject().apply {
            put("type", type)
            builder()
        }.toString()
        scope.launch {
            _events.emit(json)
        }
    }

    private fun handleServiceNotification(what: Int, data: Bundle?) {
        when (what) {
            MSG_MONITORING_GET -> {
                if (data == null) return
                emitJsonEvent("monitoring") {
                    if (data.containsKey("observe_angle_h")) {
                        put("haRad", data.getDouble("observe_angle_h"))
                    }
                    if (data.containsKey("observe_angle_v")) {
                        put("vaRad", data.getDouble("observe_angle_v"))
                    }
                    if (data.containsKey("auto_lock_state")) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    if (data.containsKey("battery_state")) {
                        val battStr = data.getString("battery_state")
                        battStr?.toIntOrNull()?.let { put("batteryPct", it) }
                    }
                    val err = data.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_OBSERVE_RESPONSE -> {
                if (data == null) return
                emitJsonEvent("observe") {
                    if (data.containsKey("observe_angle_h")) {
                        put("haRad", data.getDouble("observe_angle_h"))
                    }
                    if (data.containsKey("observe_angle_v")) {
                        put("vaRad", data.getDouble("observe_angle_v"))
                    }
                    if (data.containsKey("observe_slant_distance")) {
                        put("sd", data.getDouble("observe_slant_distance"))
                    }
                    if (data.containsKey("auto_lock_state")) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    if (data.containsKey("battery_state")) {
                        data.getString("battery_state")?.toIntOrNull()?.let { put("batteryPct", it) }
                    }
                    val err = data.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_SEARCH_STATE -> {
                emitJsonEvent("search_state") {
                    if (data?.containsKey("auto_lock_state") == true) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    val err = data?.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_TRACKING_STATE_CHANGED -> {
                emitJsonEvent("tracking_state") {
                    if (data?.containsKey("auto_lock_state") == true) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    val err = data?.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_LINKDOWN_TRIMBLE_TS -> {
                isConnected = false
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnect経由のTS通信が切断されました (LINKDOWN)")
                }
            }

            MSG_REQUEST_RECONNECT_WIFI -> {
                emitJsonEvent("warning") {
                    put("message", "FTConnectからWi-Fi再接続要求を受信しました")
                }
            }

            else -> {
                val err = data?.getString("error_message")
                if (!err.isNullOrEmpty()) {
                    emitJsonEvent("ft_error") {
                        put("what", what)
                        put("message", err)
                    }
                }
            }
        }
    }

    private suspend fun ensureBound(): Boolean {
        if (serviceBound && serviceMessenger != null) return true
        if (!isInstalled()) {
            throw IllegalStateException("FTConnectアプリ (jp.co.fukuicompu.ftconnect) がインストールされていません")
        }

        val deferred = CompletableDeferred<Boolean>()
        bindDeferred = deferred
        val intent = Intent().apply {
            component = ComponentName(FTCONNECT_PACKAGE, FTCONNECT_SERVICE)
        }
        val started = runCatching {
            context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
        }.getOrElse { err ->
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスへのバインドに失敗しました: ${err.message}")
        }
        if (!started) {
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスを起動できませんでした")
        }

        val ok = withTimeout(6000) { deferred.await() }
        bindDeferred = null
        return ok && serviceMessenger != null
    }

    private fun sendFireAndForget(what: Int, bundle: Bundle? = null) {
        val messenger = serviceMessenger ?: throw IllegalStateException("FTConnect未バインド")
        val msg = Message.obtain(null, what).apply {
            replyTo = clientMessenger
            if (bundle != null) data = bundle
        }
        messenger.send(msg)
    }

    private suspend fun request(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): Bundle? = rpcMutex.withLock {
        val messenger = serviceMessenger ?: throw IllegalStateException("FTConnect未バインド")
        val deferred = CompletableDeferred<Bundle?>()
        pendingResponses.remove(responseWhat)?.cancel()
        pendingResponses[responseWhat] = deferred
        try {
            val msg = Message.obtain(null, what).apply {
                replyTo = clientMessenger
                if (bundle != null) data = bundle
            }
            messenger.send(msg)
            withTimeout(timeoutMs) { deferred.await() }
        } catch (t: Throwable) {
            pendingResponses.remove(responseWhat)
            throw t
        }
    }

    suspend fun connectBluetooth(address: String, deviceType: Int = 2): String {
        if (!ensureBound()) {
            throw IllegalStateException("FTConnectサービスとの接続に失敗しました")
        }

        // 1. Check FTConnect permission
        val permRes = request(MSG_CHECK_PERMISSION, MSG_CHECK_PERMISSION_RESPONSE, null, 6000)
        val permOk = permRes?.getBoolean("check_permission_result", false) ?: false
        if (!permOk) {
            val err = permRes?.getString("error_message")
            throw IllegalStateException(
                if (!err.isNullOrEmpty()) "FTConnect権限エラー: $err"
                else "FTConnectのライセンス/利用権限チェックに失敗しました (FTConnectアプリ側で初期設定を確認してください)"
            )
        }

        // 2. Enable detailed error message strings
        runCatching {
            sendFireAndForget(MSG_ERROR_RESPONSE_MODE, Bundle().apply {
                putBoolean("error_response_flag", true)
            })
        }

        // 3. Connect Bluetooth TS via FTConnect
        val connBundle = Bundle().apply {
            putString("connect_bluetooth_address", address)
            putInt("connect_device_type", deviceType)
        }
        val connRes = request(
            MSG_CONNECT_TS_BLUETOOTH,
            MSG_CONNECT_TS_BLUETOOTH_RESPONSE,
            connBundle,
            35000
        )
        val connOk = connRes?.getBoolean("connect_bluetooth_result", false) ?: false
        if (!connOk) {
            val errMsg = connRes?.getString("error_message")
            throw IllegalStateException(
                if (!errMsg.isNullOrEmpty()) "FTConnect BT接続失敗: $errMsg"
                else "FTConnect経由でTS ($address) に接続できませんでした"
            )
        }

        isConnected = true
        val modelName = when (deviceType) {
            0 -> "FOCUS 35"
            1 -> "FOCUS 50"
            else -> "Trimble S5/S9"
        }
        connectionLabel = "FTConnect ($modelName · $address)"

        // 4. Query current instrument settings and start live angle monitoring
        runCatching {
            val settingsRes = request(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 5000)
            if (settingsRes != null) {
                emitJsonEvent("settings") {
                    put("targetType", settingsRes.getInt("target_type", 0))
                    put("activeTargetId", settingsRes.getInt("active_target_id", 0))
                    put("useLaser", settingsRes.getBoolean("use_laser", false))
                    put("guideLight", settingsRes.getBoolean("guide_light", true))
                    put("targetLockMode", settingsRes.getInt("target_lock_mode", 1))
                }
            }
        }
        runCatching {
            request(MSG_MONITORING_START, MSG_MONITORING_START_RESPONSE, null, 5000)
        }

        return connectionLabel
    }

    suspend fun observe(withDistance: Boolean): JSONObject {
        val what = if (withDistance) MSG_OBSERVE_VHSD else MSG_OBSERVE_VH
        val res = request(what, MSG_OBSERVE_RESPONSE, null, 15000)
            ?: throw IllegalStateException("FTConnect観測応答タイムアウト")
        val err = res.getString("error_message")
        if (!err.isNullOrEmpty() && !res.containsKey("observe_angle_h")) {
            throw IllegalStateException(err)
        }
        return JSONObject().apply {
            if (res.containsKey("observe_angle_h")) put("haRad", res.getDouble("observe_angle_h"))
            if (res.containsKey("observe_angle_v")) put("vaRad", res.getDouble("observe_angle_v"))
            if (res.containsKey("observe_slant_distance")) put("sd", res.getDouble("observe_slant_distance"))
            if (res.containsKey("auto_lock_state")) put("prismLocked", res.getBoolean("auto_lock_state"))
            res.getString("battery_state")?.toIntOrNull()?.let { put("batteryPct", it) }
            if (!err.isNullOrEmpty()) put("error", err)
        }
    }

    suspend fun search(hRangeDeg: Float = 15.0f, vRangeDeg: Float = 15.0f): Boolean {
        runCatching {
            request(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                putInt("target_lock_mode", 2)
            }, 4000)
        }
        val res = request(MSG_SEARCH_START, MSG_SEARCH_START_RESPONSE, Bundle().apply {
            putFloat("search_param_h", hRangeDeg)
            putFloat("search_param_v", vRangeDeg)
        }, 25000)
        val err = res?.getString("error_message")
        val ok = res?.getBoolean("search_start_result", false) ?: false
        if (!ok && !err.isNullOrEmpty()) {
            throw IllegalStateException(err)
        }
        return ok
    }

    suspend fun stopSearch(): Boolean {
        val res = request(MSG_SEARCH_STOP, MSG_SEARCH_STOP_RESPONSE, null, 5000)
        return res?.getBoolean("search_stop_result", false) ?: false
    }

    suspend fun turnTo(haRad: Double, vaRad: Double): Boolean {
        val res = request(MSG_ROTATE_START, MSG_ROTATE_START_RESPONSE, Bundle().apply {
            putDouble("observe_angle_h", haRad)
            putDouble("observe_angle_v", vaRad)
        }, 15000)
        val err = res?.getString("error_message")
        val ok = res?.getBoolean("rotate_result", false) ?: false
        if (!ok && !err.isNullOrEmpty()) {
            throw IllegalStateException(err)
        }
        return ok
    }

    suspend fun turnBy(deltaHaRad: Double, deltaVaRad: Double): Boolean {
        val res = request(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
            putDouble("observe_angle_h", deltaHaRad)
            putDouble("observe_angle_v", deltaVaRad)
        }, 15000)
        val err = res?.getString("error_message")
        val ok = res?.getBoolean("rotate_result", false) ?: false
        if (!ok && !err.isNullOrEmpty()) {
            throw IllegalStateException(err)
        }
        return ok
    }

    suspend fun startJoystick(direction: Int, speed: Int): Boolean {
        val res = request(MSG_JOYSTICK_TURN_START, MSG_JOYSTICK_TURN_START_RESPONSE, Bundle().apply {
            putInt("joystick_turn_direction", direction)
            putInt("joystick_turn_speed", speed)
        }, 4000)
        return res != null
    }

    suspend fun stopJoystick() {
        runCatching { request(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 3000) }
        runCatching { request(MSG_ROTATE_TO_STOP, MSG_ROTATE_TO_STOP_RESPONSE, null, 3000) }
    }

    suspend fun setLockMode(lockMode: Int): Boolean {
        val res = request(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
            putInt("target_lock_mode", lockMode)
        }, 5000)
        return res?.getBoolean("working_mode_change_result", false) ?: false
    }

    suspend fun setTargetAndLaser(
        targetType: Int,
        activeTargetId: Int,
        useLaser: Boolean,
        guideLight: Boolean
    ): Boolean {
        val res = request(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
            putInt("target_type", targetType)
            putInt("active_target_id", activeTargetId)
            putBoolean("use_laser", useLaser)
            putBoolean("guide_light", guideLight)
        }, 5000)
        return res?.getBoolean("set_parameter_result", false) ?: false
    }

    suspend fun setGuideLight(enabled: Boolean): Boolean {
        val res = request(MSG_SET_GUIDELIGHT, MSG_SET_GUIDELIGHT_RESPONSE, Bundle().apply {
            putBoolean("guide_light", enabled)
        }, 5000)
        return res?.getBoolean("guide_light_result", false) ?: false
    }

    suspend fun setStatusLight(enabled: Boolean): Boolean {
        val res = request(MSG_SET_STATUS_LIGHT, MSG_SET_STATUS_LIGHT_RESPONSE, Bundle().apply {
            putBoolean("status_light", enabled)
        }, 5000)
        return res?.getBoolean("status_light_result", false) ?: false
    }

    suspend fun setZeroHorizonAngle(angleRad: Double) {
        sendFireAndForget(MSG_SET_ZERO_HORIZON_ANGLE, Bundle().apply {
            putDouble("zero_horizon_Angle", angleRad)
        })
    }

    suspend fun close() {
        val wasConnected = isConnected
        isConnected = false
        if (serviceBound && serviceMessenger != null) {
            if (wasConnected) {
                runCatching { request(MSG_MONITORING_STOP, MSG_MONITORING_STOP_RESPONSE, null, 2000) }
                runCatching { request(MSG_DISCONNECT_TRIMBLE_TS, MSG_DISCONNECT_TRIMBLE_TS_RESPONSE, null, 3000) }
            }
            runCatching { context.unbindService(serviceConnection) }
        }
        serviceBound = false
        serviceMessenger = null
        pendingResponses.values.forEach { it.cancel() }
        pendingResponses.clear()
        connectionLabel = "FTConnect未接続"
    }
}
