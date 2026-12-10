package com.fieldsurvey.s5

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import android.bluetooth.BluetoothDevice
import com.fieldsurvey.s5.transport.BleS5Transport
import com.fieldsurvey.s5.transport.BluetoothDeviceInfo
import com.fieldsurvey.s5.transport.BluetoothSppTransport
import com.fieldsurvey.s5.transport.FtConnectTransport
import com.fieldsurvey.s5.transport.S5Transport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.Locale

class MainActivity : ComponentActivity(), TextToSpeech.OnInitListener {

    private lateinit var btTransport: BluetoothSppTransport
    private lateinit var bleTransport: BleS5Transport
    private lateinit var ftConnectTransport: FtConnectTransport
    private var activeTransport: S5Transport? = null
    private var connectJob: Job? = null
    private var rxCollectorJob: Job? = null
    private var lostCollectorJob: Job? = null
    private var ftEventCollectorJob: Job? = null

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false

    private lateinit var webView: WebView
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingSaveContent: String? = null
    private var pendingSaveFilename: String? = null
    @Volatile
    private var remoteShutterInterceptEnabled: Boolean = true
    @Volatile
    private var remoteKeyCaptureActive: Boolean = false

    private val requestBtPermissions = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val allGranted = results.values.all { it }
        evalJs("window.__onAndroidBtPermissionsResult && window.__onAndroidBtPermissionsResult(${if (allGranted) "true" else "false"})")
    }

    private var pendingWebPermissionRequest: PermissionRequest? = null

    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null

    private val requestLocationPermission = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val granted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            results[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        val origin = pendingGeoOrigin
        val cb = pendingGeoCallback
        pendingGeoOrigin = null
        pendingGeoCallback = null
        cb?.invoke(origin, granted, false)
    }

    private val requestCameraPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val pending = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (pending != null) {
            if (granted) {
                pending.grant(pending.resources)
            } else {
                pending.deny()
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (cb == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data
        val uris: Array<Uri>? = when {
            data?.clipData != null -> {
                val clip = data.clipData!!
                Array(clip.itemCount) { idx -> clip.getItemAt(idx).uri }
            }
            data?.data != null -> arrayOf(data.data!!)
            pendingCameraUri != null -> arrayOf(pendingCameraUri!!)
            else -> null
        }
        pendingCameraUri = null
        cb.onReceiveValue(uris)
    }

    private val createDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("*/*")
    ) { uri ->
        val content = pendingSaveContent
        val filename = pendingSaveFilename ?: "export.txt"
        pendingSaveContent = null
        pendingSaveFilename = null
        if (uri != null && content != null) {
            val writeOk = runCatching {
                val stream = contentResolver.openOutputStream(uri, "wt")
                    ?: contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Cannot open output stream")
                stream.use { out ->
                    out.write(content.toByteArray(Charsets.UTF_8))
                    out.flush()
                }
            }.isSuccess
            if (!writeOk) {
                shareTextFileInternal(filename, content)
            }
        } else if (uri != null && content == null) {
            evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error('ファイル保存データが見つかりません。再度出力してください')")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            pendingSaveContent = savedInstanceState.getString("pendingSaveContent")
            pendingSaveFilename = savedInstanceState.getString("pendingSaveFilename")
        }

        tts = TextToSpeech(this, this)
        btTransport = BluetoothSppTransport(applicationContext, lifecycleScope)
        bleTransport = BleS5Transport(applicationContext, lifecycleScope)
        ftConnectTransport = FtConnectTransport(applicationContext, lifecycleScope)
        ftEventCollectorJob = lifecycleScope.launch {
            ftConnectTransport.events.collect { json ->
                evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($json)")
            }
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/") { path ->
                serveWebAsset(path)
            }
            .build()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                setGeolocationEnabled(true)
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            }

            addJavascriptInterface(AndroidS5Bridge(), "AndroidS5Bridge")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val url = request?.url ?: return null
                    if (url.host == "appassets.androidplatform.net") {
                        return assetLoader.shouldInterceptRequest(url)
                    }
                    return super.shouldInterceptRequest(view, request)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    if (callback == null) return
                    val fineGranted = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_FINE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                    val coarseGranted = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                    if (fineGranted || coarseGranted) {
                        callback.invoke(origin, true, false)
                    } else {
                        pendingGeoCallback?.invoke(pendingGeoOrigin, false, false)
                        pendingGeoOrigin = origin
                        pendingGeoCallback = callback
                        requestLocationPermission.launch(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val needsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (needsCamera && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        pendingWebPermissionRequest = request
                        requestCameraPermission.launch(Manifest.permission.CAMERA)
                    } else {
                        request.grant(request.resources)
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback

                    val acceptTypes = fileChooserParams?.acceptTypes.orEmpty()
                    val wantsImage = acceptTypes.any { it.contains("image") }
                    val wantsCamera = fileChooserParams?.isCaptureEnabled == true || wantsImage

                    if (wantsCamera && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        requestCameraPermission.launch(Manifest.permission.CAMERA)
                    }

                    val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = if (wantsImage) "image/*" else "*/*"
                    }

                    var captureIntent: Intent? = null
                    if (wantsCamera) {
                        runCatching {
                            val photoFile = File(cacheDir, "site_photo_${System.currentTimeMillis()}.jpg")
                            val uri = FileProvider.getUriForFile(
                                this@MainActivity,
                                "${packageName}.fileprovider",
                                photoFile
                            )
                            pendingCameraUri = uri
                            captureIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                            }
                        }
                    }

                    val chooser = Intent(Intent.ACTION_CHOOSER).apply {
                        putExtra(Intent.EXTRA_INTENT, contentIntent)
                        captureIntent?.let { cap ->
                            putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cap))
                        }
                    }
                    runCatching {
                        fileChooserLauncher.launch(chooser)
                    }.onFailure {
                        fileChooserCallback?.onReceiveValue(null)
                        fileChooserCallback = null
                    }
                    return true
                }
            }
        }

        setContentView(webView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        // Request BT permissions cleanly on startup if missing
        ensureBluetoothPermissions(silentIfGranted = true)

        webView.loadUrl("https://appassets.androidplatform.net/index.html")
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val mappedKey = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> "AudioVolumeUp"
            KeyEvent.KEYCODE_VOLUME_DOWN -> "AudioVolumeDown"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "MediaTrackPrevious"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "MediaTrackNext"
            KeyEvent.KEYCODE_MEDIA_STOP -> "MediaStop"
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_HEADSETHOOK -> "MediaPlayPause"
            KeyEvent.KEYCODE_CAMERA -> "Camera"
            else -> null
        }

        if (mappedKey != null && (remoteShutterInterceptEnabled || remoteKeyCaptureActive)) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                val keyQuoted = JSONObject.quote(mappedKey)
                evalJs(
                    "window.dispatchEvent(new KeyboardEvent('keydown', { key: $keyQuoted, bubbles: true, cancelable: true }))"
                )
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun serveWebAsset(rawPath: String): WebResourceResponse? {
        val clean = rawPath.trimStart('/').ifEmpty { "index.html" }
        val assetPath = "web/$clean"
        val stream: InputStream = runCatching { assets.open(assetPath) }.getOrNull()
            ?: runCatching { assets.open("web/index.html") }.getOrNull()
            ?: return null

        val mime = when {
            clean.endsWith(".html", ignoreCase = true) -> "text/html"
            clean.endsWith(".js", ignoreCase = true) || clean.endsWith(".mjs", ignoreCase = true) -> "application/javascript"
            clean.endsWith(".css", ignoreCase = true) -> "text/css"
            clean.endsWith(".json", ignoreCase = true) || clean.endsWith(".webmanifest", ignoreCase = true) -> "application/json"
            clean.endsWith(".svg", ignoreCase = true) -> "image/svg+xml"
            clean.endsWith(".png", ignoreCase = true) -> "image/png"
            clean.endsWith(".jpg", ignoreCase = true) || clean.endsWith(".jpeg", ignoreCase = true) -> "image/jpeg"
            clean.endsWith(".woff2", ignoreCase = true) -> "font/woff2"
            clean.endsWith(".woff", ignoreCase = true) -> "font/woff"
            clean.endsWith(".ico", ignoreCase = true) -> "image/x-icon"
            else -> "text/plain"
        }
        return WebResourceResponse(mime, "UTF-8", stream)
    }

    private fun evalJs(script: String) {
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(script, null)
            }
        }
    }

    private fun attachTransport(transport: S5Transport, mode: String) {
        rxCollectorJob?.cancel()
        lostCollectorJob?.cancel()
        activeTransport = transport

        rxCollectorJob = lifecycleScope.launch {
            transport.incomingBytes.collect { bytes ->
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                evalJs("window.__onAndroidS5Bytes && window.__onAndroidS5Bytes('$b64')")
            }
        }
        lostCollectorJob = lifecycleScope.launch {
            transport.connectionLost.collect { reason ->
                val escaped = JSONObject.quote(reason)
                evalJs("window.__onAndroidS5Disconnected && window.__onAndroidS5Disconnected($escaped)")
            }
        }

        val labelQuoted = JSONObject.quote(transport.connectionLabel)
        evalJs("window.__onAndroidS5Connected && window.__onAndroidS5Connected('$mode', $labelQuoted)")
    }

    private fun ensureBluetoothPermissions(silentIfGranted: Boolean) {
        val needed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            )
        } else {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }

        if (needed.isNotEmpty()) {
            requestBtPermissions.launch(needed.toTypedArray())
        } else if (!silentIfGranted) {
            evalJs("window.__onAndroidBtPermissionsResult && window.__onAndroidBtPermissionsResult(true)")
        }
    }

    private fun deviceToJson(d: BluetoothDeviceInfo): JSONObject {
        return JSONObject().apply {
            put("name", d.name)
            put("address", d.address)
            put("deviceType", d.deviceType)
            put("bonded", d.bonded)
            if (d.rssi != null) put("rssi", d.rssi)
        }
    }

    inner class AndroidS5Bridge {
        @JavascriptInterface
        fun isAndroidNative(): Boolean = true

        @JavascriptInterface
        fun getBluetoothStatusJson(): String {
            val arr = JSONArray()
            btTransport.getBondedDevices().forEach { arr.put(deviceToJson(it)) }
            return JSONObject().apply {
                put("supported", btTransport.isBluetoothSupported())
                put("enabled", btTransport.isBluetoothEnabled())
                put("hasPermission", btTransport.hasRequiredPermissions())
                put("devices", arr)
            }.toString()
        }

        @JavascriptInterface
        fun requestBluetoothPermissions() {
            runOnUiThread {
                ensureBluetoothPermissions(silentIfGranted = false)
            }
        }

        @JavascriptInterface
        fun openBluetoothSettings() {
            runOnUiThread {
                runCatching {
                    startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun startBluetoothScan() {
            runOnUiThread {
                if (!btTransport.hasRequiredPermissions()) {
                    ensureBluetoothPermissions(silentIfGranted = false)
                    evalJs("window.__onAndroidBtScanFinished && window.__onAndroidBtScanFinished()")
                    return@runOnUiThread
                }
                btTransport.startDiscovery(
                    onDeviceFound = { info ->
                        val json = deviceToJson(info).toString()
                        evalJs("window.__onAndroidBtDeviceFound && window.__onAndroidBtDeviceFound($json)")
                    },
                    onFinished = {
                        evalJs("window.__onAndroidBtScanFinished && window.__onAndroidBtScanFinished()")
                    }
                )
            }
        }

        @JavascriptInterface
        fun stopBluetoothScan() {
            runOnUiThread {
                btTransport.stopDiscovery()
            }
        }

        @JavascriptInterface
        fun connectBluetooth(address: String) {
            connectJob?.cancel()
            connectJob = lifecycleScope.launch {
                try {
                    rxCollectorJob?.cancel()
                    lostCollectorJob?.cancel()
                    activeTransport = null
                    btTransport.stopDiscovery()
                    runCatching { ftConnectTransport.close() }
                    runCatching { btTransport.close() }
                    runCatching { bleTransport.close() }

                    val device = btTransport.findDeviceByAddress(address)
                        ?: throw IllegalArgumentException("Bluetooth機器が見つかりません ($address)")

                    @SuppressLint("MissingPermission")
                    val devType = runCatching { device.type }.getOrDefault(BluetoothDevice.DEVICE_TYPE_UNKNOWN)

                    if (devType == BluetoothDevice.DEVICE_TYPE_LE) {
                        try {
                            bleTransport.connect(device)
                            attachTransport(bleTransport, "android_bt")
                        } catch (bleErr: Exception) {
                            if (bleErr is CancellationException) throw bleErr
                            // Fallback to Classic SPP in case Android cached stale LE type
                            try {
                                btTransport.connect(device)
                                attachTransport(btTransport, "android_bt")
                            } catch (sppErr: Exception) {
                                if (sppErr is CancellationException) throw sppErr
                                throw IllegalStateException("${bleErr.message} / ${sppErr.message}")
                            }
                        }
                    } else {
                        try {
                            btTransport.connect(device)
                            attachTransport(btTransport, "android_bt")
                        } catch (sppErr: Exception) {
                            if (sppErr is CancellationException) throw sppErr
                            if (devType == BluetoothDevice.DEVICE_TYPE_DUAL || devType == BluetoothDevice.DEVICE_TYPE_UNKNOWN) {
                                try {
                                    bleTransport.connect(device)
                                    attachTransport(bleTransport, "android_bt")
                                } catch (bleErr: Exception) {
                                    if (bleErr is CancellationException) throw bleErr
                                    throw IllegalStateException("${sppErr.message} / ${bleErr.message}")
                                }
                            } else {
                                throw sppErr
                            }
                        }
                    }
                } catch (ce: CancellationException) {
                    throw ce
                } catch (err: Exception) {
                    val msg = JSONObject.quote(err.message ?: "Bluetooth接続に失敗しました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                }
            }
        }

        @JavascriptInterface
        fun isFtConnectInstalled(): Boolean = ftConnectTransport.isInstalled()

        @JavascriptInterface
        fun connectFtConnectBluetooth(address: String, deviceType: Int) {
            connectJob?.cancel()
            connectJob = lifecycleScope.launch {
                try {
                    rxCollectorJob?.cancel()
                    lostCollectorJob?.cancel()
                    activeTransport = null
                    btTransport.stopDiscovery()
                    runCatching { btTransport.close() }
                    runCatching { bleTransport.close() }
                    runCatching { ftConnectTransport.close() }

                    val label = ftConnectTransport.connectBluetooth(address, deviceType)
                    val labelQuoted = JSONObject.quote(label)
                    evalJs("window.__onAndroidS5Connected && window.__onAndroidS5Connected('android_ftconnect', $labelQuoted)")
                } catch (ce: CancellationException) {
                    throw ce
                } catch (err: Exception) {
                    val msg = JSONObject.quote(err.message ?: "FTConnect接続に失敗しました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectObserve(requestId: String, withDistance: Boolean) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.observe(withDistance)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect観測エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSearch(requestId: String, hRangeDeg: Float, vRangeDeg: Float) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.search(hRangeDeg, vRangeDeg)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnectサーチエラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectTurnTo(requestId: String, haRad: Double, vaRad: Double) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.turnTo(haRad, vaRad)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect旋回エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectTurnBy(requestId: String, deltaHaRad: Double, deltaVaRad: Double) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.turnBy(deltaHaRad, deltaVaRad)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect相対旋回エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectJoystick(direction: Int, speed: Int) {
            lifecycleScope.launch {
                runCatching {
                    ftConnectTransport.startJoystick(direction, speed)
                }
            }
        }

        @JavascriptInterface
        fun ftConnectStop() {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.stopJoystick() }
                runCatching { ftConnectTransport.stopSearch() }
            }
        }

        @JavascriptInterface
        fun ftConnectSetLockMode(lockMode: Int) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setLockMode(lockMode) }
            }
        }

        @JavascriptInterface
        fun ftConnectSetTarget(targetType: Int, activeTargetId: Int, useLaser: Boolean, guideLight: Boolean) {
            lifecycleScope.launch {
                runCatching {
                    ftConnectTransport.setTargetAndLaser(targetType, activeTargetId, useLaser, guideLight)
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetGuideLight(enabled: Boolean) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setGuideLight(enabled) }
            }
        }

        @JavascriptInterface
        fun ftConnectSetStatusLight(enabled: Boolean) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setStatusLight(enabled) }
            }
        }

        @JavascriptInterface
        fun setRemoteShutterIntercept(enabled: Boolean, captureActive: Boolean) {
            remoteShutterInterceptEnabled = enabled
            remoteKeyCaptureActive = captureActive
        }

        @JavascriptInterface
        fun writeBase64(base64: String) {
            val data = runCatching { Base64.decode(base64, Base64.NO_WRAP) }.getOrNull() ?: return
            lifecycleScope.launch {
                runCatching {
                    activeTransport?.write(data)
                }.onFailure { err ->
                    val msg = JSONObject.quote("送信エラー: ${err.message}")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                }
            }
        }

        @JavascriptInterface
        fun disconnect() {
            connectJob?.cancel()
            connectJob = null
            lifecycleScope.launch {
                rxCollectorJob?.cancel()
                lostCollectorJob?.cancel()
                activeTransport = null
                btTransport.stopDiscovery()
                runCatching { ftConnectTransport.close() }
                runCatching { btTransport.close() }
                runCatching { bleTransport.close() }
            }
        }

        @JavascriptInterface
        fun saveTextFile(filename: String, content: String) {
            runOnUiThread {
                pendingSaveContent = content
                pendingSaveFilename = filename
                runCatching {
                    createDocumentLauncher.launch(filename)
                }.onFailure {
                    pendingSaveContent = null
                    pendingSaveFilename = null
                    shareTextFileInternal(filename, content)
                }
            }
        }

        @JavascriptInterface
        fun speakJa(text: String, gender: String) {
            if (text.isBlank()) return
            runOnUiThread {
                if (!ttsReady) return@runOnUiThread
                runCatching {
                    tts?.setPitch(if (gender == "male") 0.85f else 1.08f)
                    tts?.setSpeechRate(1.05f)
                    tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "s5_tts_${System.currentTimeMillis()}")
                }
            }
        }

        @JavascriptInterface
        fun shareTextFile(filename: String, content: String) {
            runOnUiThread {
                shareTextFileInternal(filename, content)
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (pendingSaveContent != null) {
            outState.putString("pendingSaveContent", pendingSaveContent)
        }
        if (pendingSaveFilename != null) {
            outState.putString("pendingSaveFilename", pendingSaveFilename)
        }
    }

    private fun shareTextFileInternal(filename: String, content: String) {
        runCatching {
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._\\-\\u3000-\\u9FFF]"), "_")
            val outFile = File(cacheDir, safeName)
            outFile.writeText(content, Charsets.UTF_8)
            val uri = FileProvider.getUriForFile(
                this@MainActivity,
                "${packageName}.fileprovider",
                outFile
            )
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, filename)
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(shareIntent, "測量データを保存・共有 ($filename)"))
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val res = tts?.setLanguage(Locale.JAPAN)
            ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
            if (!ttsReady) {
                val fallback = tts?.setLanguage(Locale.getDefault())
                ttsReady = fallback != TextToSpeech.LANG_MISSING_DATA && fallback != TextToSpeech.LANG_NOT_SUPPORTED
            }
        } else {
            ttsReady = false
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        runCatching {
            tts?.stop()
            tts?.shutdown()
        }
        tts = null
        ttsReady = false
        btTransport.stopDiscovery()
        ftEventCollectorJob?.cancel()
        lifecycleScope.launch {
            runCatching { ftConnectTransport.close() }
            runCatching { btTransport.close() }
            runCatching { bleTransport.close() }
        }
    }
}
