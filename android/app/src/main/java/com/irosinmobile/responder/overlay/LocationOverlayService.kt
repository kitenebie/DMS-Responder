package com.irosinmobile.responder.overlay

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.irosinmobile.responder.R
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

class LocationOverlayService : Service() {
  private var windowManager: WindowManager? = null
  private var overlayView: View? = null
  private var overlayLayoutParams: WindowManager.LayoutParams? = null
  private var foregroundStarted = false
  private var wakeLock: PowerManager.WakeLock? = null
  private var lastFixSent: Location? = null
  private val serverWriteInFlight = AtomicBoolean(false)
  @Volatile private var serverWriteBlocked = false

  // HandlerThread: dedicated background thread that survives everything
  private var workerThread: HandlerThread? = null
  private var workerHandler: Handler? = null

  // Network pool: fire-and-forget HTTP writes (never blocks GPS callbacks)
  private var networkPool: ExecutorService? = null

  // Main handler for UI
  private val mainHandler = Handler(Looper.getMainLooper())

  companion object {
    const val ACTION_START = "overlay_location_action_start"
    const val ACTION_STOP = "overlay_location_action_stop"
    const val ACTION_SET_VISIBILITY = "overlay_location_action_set_visibility"
    const val EXTRA_BASE_URL = "extra_base_url"
    const val EXTRA_TOKEN = "extra_token"
    const val EXTRA_OVERLAY_VISIBLE = "extra_overlay_visible"

    private const val PREFS_NAME = "overlay_location_preferences"
    private const val PREF_BASE_URL = "base_url"
    private const val PREF_TOKEN = "token"
    private const val PREF_OVERLAY_VISIBLE = "overlay_visible"
    private const val PREF_PENDING_SCREEN = "pending_screen"
    private const val PREF_PENDING_REPORT_ID = "pending_report_id"
    private const val PREF_LAST_REPORT_ID = "last_report_id"
    private const val CHANNEL_ID = "overlay_location_channel"
    private const val NOTIFICATION_ID = 4051
    private const val WAKE_LOCK_TAG = "Responder:OverlayLocationServiceWakeLock"

    private val running = AtomicBoolean(false)

    data class PendingNavigation(val screen: String, val reportId: Int)

    fun isRunning(): Boolean = running.get()

    fun consumePendingNavigation(context: Context): PendingNavigation? {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val screen = prefs.getString(PREF_PENDING_SCREEN, null)
      val reportId = prefs.getInt(PREF_PENDING_REPORT_ID, 0)
      if (screen.isNullOrBlank() || reportId <= 0) return null
      prefs.edit().remove(PREF_PENDING_SCREEN).remove(PREF_PENDING_REPORT_ID).apply()
      return PendingNavigation(screen, reportId)
    }
  }

  // ==========================================================
  // LIFECYCLE
  // ==========================================================

  override fun onCreate() {
    super.onCreate()
    windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
    createNotificationChannel()
    acquireWakeLock()

    // Create the worker thread
    workerThread = HandlerThread("LocationOverlayWorker").apply { start() }
    workerHandler = Handler(workerThread!!.looper)

    // Create network pool
    networkPool = Executors.newFixedThreadPool(3)
    connectivity.registerDefaultNetworkCallback(networkCallback)
    workerHandler?.postDelayed(flushTimer, 30_000)

    android.util.Log.i("LocationOverlayService", "=== SERVICE CREATED === workerThread=${workerThread?.isAlive}")
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    android.util.Log.i("LocationOverlayService", "onStartCommand: action=${intent?.action}, hasIntent=${intent != null}")

    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }

    // Persist config
    if (intent != null) {
      persistConfig(intent)
      serverWriteBlocked = false
    }

    // Log config
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val token = prefs.getString(PREF_TOKEN, "").orEmpty()
    android.util.Log.i("LocationOverlayService", "[CONFIG] token=${if (token.isBlank()) "missing" else "present"} | perm=${hasLocationPermission()}")

    val baseUrl = prefs.getString(PREF_BASE_URL, "").orEmpty()
    if (baseUrl.isBlank() || (token.isBlank() && sessionCookies(baseUrl).isNullOrBlank())) {
      android.util.Log.e("LocationOverlayService", "No authenticated location session. Stopping.")
      stopSelf()
      return START_NOT_STICKY
    }

    // A location foreground service cannot be promoted without a granted
    // foreground location permission. This can happen when the permission was
    // denied or revoked between the React Native permission check and service
    // startup. Stop cleanly instead of letting startForeground crash the app.
    if (!hasLocationPermission()) {
      android.util.Log.w("LocationOverlayService", "Location permission is missing. Stopping before foreground startup.")
      stopSelf()
      return START_NOT_STICKY
    }

    // Foreground
    if (!foregroundStarted) {
      try {
        startForeground(NOTIFICATION_ID, createNotification())
        foregroundStarted = true
        running.set(true)
      } catch (error: SecurityException) {
        android.util.Log.e("LocationOverlayService", "Unable to start location foreground service.", error)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    acquireWakeLock()

    // Ensure worker thread is alive
    if (workerThread?.isAlive != true) {
      workerThread = HandlerThread("LocationOverlayWorker").apply { start() }
      workerHandler = Handler(workerThread!!.looper)
    }

    // Ensure network pool is alive
    if (networkPool == null || networkPool!!.isShutdown) {
      networkPool = Executors.newFixedThreadPool(3)
    }

    // Start requesting GPS updates so getLastKnownLocation always has fresh data
    startGpsUpdates()

    workerHandler?.post { getLatestLocation()?.let { sendBackgroundFix(it) } }

    // Overlay
    when (intent?.action) {
      ACTION_SET_VISIBILITY -> {
        val v = intent.getBooleanExtra(EXTRA_OVERLAY_VISIBLE, !isAppInForeground())
        setOverlayVisiblePref(v); mainHandler.post { applyOverlay(v) }
      }
      else -> mainHandler.post { applyOverlay(getOverlayVisiblePref(!isAppInForeground())) }
    }

    return START_STICKY
  }

  override fun onDestroy() {
    android.util.Log.i("LocationOverlayService", "=== SERVICE DESTROYED ===")
    connectivity.unregisterNetworkCallback(networkCallback)
    workerHandler?.removeCallbacks(flushTimer)
    stopGpsUpdates()
    workerThread?.quitSafely()
    workerThread = null; workerHandler = null
    networkPool?.shutdownNow(); networkPool = null
    mainHandler.post { removeOverlayBubble() }
    releaseWakeLock()
    running.set(false)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    android.util.Log.i("LocationOverlayService", "onTaskRemoved — continuing.")
    setOverlayVisiblePref(true); mainHandler.post { applyOverlay(true) }
  }

  // ==========================================================
  // Laravel responder login uses the same session cookie jar as React Native.
  private fun sessionCookies(baseUrl: String) =
    android.webkit.CookieManager.getInstance().getCookie("$baseUrl/responder/location")

  private data class Owner(val base: String, val user: Long, val unit: Long, val token: String) {
    val scope get() = "$base/$user/$unit"
    fun envelope() = JSONObject().put("responder_id", user).put("unit_id", unit)
  }

  private fun owner(): Owner? {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val base = prefs.getString(PREF_BASE_URL, "").orEmpty()
    val user = prefs.getLong("responder_id", 0)
    val unit = prefs.getLong("unit_id", 0)
    if (base.isBlank() || user <= 0 || unit <= 0) return null
    return Owner(base, user, unit, prefs.getString(PREF_TOKEN, "").orEmpty())
  }

  private val history by lazy { LocationHistory(applicationContext) }
  private val flushing = AtomicBoolean()
  private val flushTimer = object : Runnable {
    override fun run() {
      flush()
      workerHandler?.postDelayed(this, 30_000)
    }
  }
  private val connectivity by lazy { getSystemService(android.net.ConnectivityManager::class.java) }
  private val networkCallback = object : android.net.ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: android.net.Network) {
      workerHandler?.post { flush() }
    }
  }

  private fun flush() {
    val account = owner() ?: return
    val pool = networkPool ?: return
    if (serverWriteBlocked || connectivity.activeNetwork == null || !flushing.compareAndSet(false, true)) return
    pool.execute {
      try {
        while (account == owner() && !pool.isShutdown) {
          val points = history.pending(account.scope)
          if (points.length() == 0) break
          val result = post(account, "batch", account.envelope().put("points", points))
          if (result?.optInt("confirmed") != points.length()) break
          history.confirm(account.scope, points)
          if (points.length() < 120) break
        }
      } catch (e: Exception) {
        android.util.Log.w("LocationOverlayService", "History upload deferred", e)
      } finally {
        flushing.set(false)
      }
    }
  }

  @Volatile private var standbyUntil = 0L

  private fun sendBackgroundFix(location: Location) {
    if (isAppInForeground() || serverWriteBlocked || System.currentTimeMillis() < standbyUntil) return
    val account = owner() ?: return
    val ms = location.time
    if (System.currentTimeMillis() - ms !in -5000L..15000L ||
        ms / 5000 <= (lastFixSent?.time ?: 0L) / 5000) return
    lastFixSent = location
    val live = account.envelope().put("lat", location.latitude).put("lng", location.longitude).put("captured_at_ms", ms)
    if (location.hasAccuracy() && location.accuracy in 0f..100000f) live.put("accuracy_m", location.accuracy)
    if (location.hasSpeed() && location.speed in 0f..1000f) live.put("speed_mps", location.speed)
    val pool = networkPool ?: return
    if (connectivity.activeNetwork != null && serverWriteInFlight.compareAndSet(false, true)) {
      pool.execute {
        try {
          val result = post(account, "live", live)
          if (result?.optBoolean("standby") == true && account == owner()) standbyUntil = ms + 10000
        }
        finally { serverWriteInFlight.set(false) }
      }
    }
    val point = JSONObject().put("lat", location.latitude).put("lng", location.longitude).put("captured_at_ms", ms)
    if (location.hasAccuracy() && location.accuracy in 0f..100_000f) point.put("accuracy_m", location.accuracy.toDouble())
    if (location.hasBearing()) point.put("degree", location.bearing.toDouble())
    try { history.save(account.scope, point) }
    catch (e: Exception) { android.util.Log.e("LocationOverlayService", "Cannot store GPS point", e) }
  }

  private var gpsListener: android.location.LocationListener? = null

  @SuppressLint("MissingPermission")
  private fun startGpsUpdates() {
    if (!hasLocationPermission()) return
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    val handler = workerHandler ?: return

    // Already registered
    if (gpsListener != null) return

    gpsListener = object : android.location.LocationListener {
      override fun onLocationChanged(location: Location) {
        sendBackgroundFix(Location(location))
      }
      override fun onProviderEnabled(provider: String) {}
      override fun onProviderDisabled(provider: String) {}
      @Deprecated("") override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
    }

    // Include stationary fixes for the server’s 90-second presence window.
    if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
      try {
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5_000L, 0f, gpsListener!!, handler.looper)
        android.util.Log.i("LocationOverlayService", "[GPS] GPS provider registered")
      } catch (_: Throwable) {}
    }

    if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
      try {
        lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 5_000L, 0f, gpsListener!!, handler.looper)
        android.util.Log.i("LocationOverlayService", "[GPS] Network provider registered")
      } catch (_: Throwable) {}
    }
  }

  private fun stopGpsUpdates() {
    val listener = gpsListener ?: return
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    try { lm.removeUpdates(listener) } catch (_: Throwable) {}
    gpsListener = null
  }

  private fun getLatestLocation(): Location? {
    if (!hasLocationPermission()) return null
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
    var best: Location? = null
    val providers = try { lm.getProviders(true) } catch (_: Throwable) { emptyList() }
    for (p in providers) {
      val loc = try { lm.getLastKnownLocation(p) } catch (_: Throwable) { null } ?: continue
      if (best == null || loc.time > best.time) best = loc
    }
    return best
  }

  // ==========================================================
  // SERVER WRITE
  // ==========================================================

  private fun post(account: Owner, path: String, body: JSONObject): JSONObject? {
    val baseUrl = account.base
    val token = account.token
    val endpoint = "$baseUrl/responder/location/$path"
    val cookie = if (token.isBlank()) sessionCookies(baseUrl) else null
    if (token.isBlank() && cookie.isNullOrBlank()) return null
    val payload = body.toString()
    var conn: HttpURLConnection? = null
    try {
      conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"; connectTimeout = 4000; readTimeout = if (path == "live") 4000 else 20000
        doOutput = true; setRequestProperty("Content-Type", "application/json"); setRequestProperty("Accept", "application/json")
        instanceFollowRedirects = false
        if (token.isNotBlank()) setRequestProperty("Authorization", if (token.startsWith("Bearer ")) token else "Bearer $token")
        else setRequestProperty("Cookie", cookie)
      }
      conn.outputStream.use { it.write(payload.toByteArray()) }
      val code = conn.responseCode
      if (code == 403 && account == owner()) serverWriteBlocked = true
      if (code == 200) return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
      android.util.Log.d("LocationOverlayService", "[Server] HTTP $code")
    } catch (e: Throwable) {
      android.util.Log.e("LocationOverlayService", "[Server] ❌ ${e.message}")
    } finally {
      try { conn?.disconnect() } catch (_: Throwable) {}
    }
    return null
  }

  // ==========================================================
  // CONFIG
  // ==========================================================

  private fun persistConfig(intent: Intent?) {
    if (intent == null) return
    val ed = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
    for (key in listOf("responder_id", "unit_id")) {
      if (intent.hasExtra(key)) ed.putLong(key, intent.getLongExtra(key, 0L))
    }
    if (intent.hasExtra(EXTRA_BASE_URL)) ed.putString(PREF_BASE_URL, intent.getStringExtra(EXTRA_BASE_URL)?.trim()?.trimEnd('/') ?: "")
    if (intent.hasExtra(EXTRA_TOKEN)) ed.putString(PREF_TOKEN, intent.getStringExtra(EXTRA_TOKEN)?.trim() ?: "")
    ed.apply()
  }

  // ==========================================================
  // OVERLAY
  // ==========================================================

  private fun showOverlayBubble() {
    if (overlayView != null) return
    val wm = windowManager ?: return
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
    val params = WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
      type, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT
    ).apply { gravity = Gravity.TOP or Gravity.START; x = dp(16); y = dp(220) }

    val container = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
    val icon = ImageView(this).apply {
      setImageResource(R.drawable.overlay_location_icon); scaleType = ImageView.ScaleType.FIT_CENTER
      setPadding(dp(1), dp(1), dp(1), dp(1))
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.TRANSPARENT) }
      layoutParams = LinearLayout.LayoutParams(dp(70), dp(70)); elevation = dp(6).toFloat(); isClickable = true; isFocusable = true
    }
    container.addView(icon); overlayView = container; overlayLayoutParams = params
    try { wm.addView(container, params) } catch (_: Throwable) { overlayView = null; overlayLayoutParams = null; return }
    icon.setOnClickListener {
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().remove(PREF_PENDING_SCREEN).remove(PREF_PENDING_REPORT_ID).apply()
      packageManager.getLaunchIntentForPackage(packageName)?.let { l -> l.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP); startActivity(l) }
    }
    setupDrag(icon, container)
  }

  private fun setupDrag(h: View, r: View) {
    val p = overlayLayoutParams ?: return; val wm = windowManager ?: return
    var sx = 0; var sy = 0; var tx = 0f; var ty = 0f; var m = false
    h.setOnTouchListener { v, e -> when (e.actionMasked) {
      MotionEvent.ACTION_DOWN -> { sx=p.x; sy=p.y; tx=e.rawX; ty=e.rawY; m=false; true }
      MotionEvent.ACTION_MOVE -> { val dx=(e.rawX-tx).toInt(); val dy=(e.rawY-ty).toInt(); if(abs(dx)>dp(4)||abs(dy)>dp(4)) m=true; p.x=sx+dx; p.y=sy+dy; try{wm.updateViewLayout(r,p)}catch(_:Throwable){}; true }
      MotionEvent.ACTION_UP -> { if(!m) v.performClick(); true }
      else -> false
    }}
  }

  private fun removeOverlayBubble() {
    val wm = windowManager ?: return; val v = overlayView ?: return
    try { wm.removeView(v) } catch (_: Throwable) {}; overlayView = null; overlayLayoutParams = null
  }

  private fun applyOverlay(visible: Boolean) { if (visible && canDrawOverlays()) showOverlayBubble() else removeOverlayBubble() }

  // ==========================================================
  // HELPERS
  // ==========================================================

  private fun isAppInForeground(): Boolean = try {
    val pi = ActivityManager.RunningAppProcessInfo(); ActivityManager.getMyMemoryState(pi)
    // The location service itself has IMPORTANCE_FOREGROUND_SERVICE even on the launcher.
    pi.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  } catch (_: Throwable) { false }

  private fun getOverlayVisiblePref(d: Boolean): Boolean { val p=getSharedPreferences(PREFS_NAME,Context.MODE_PRIVATE); return if(p.contains(PREF_OVERLAY_VISIBLE)) p.getBoolean(PREF_OVERLAY_VISIBLE,d) else d }
  private fun setOverlayVisiblePref(v: Boolean) { getSharedPreferences(PREFS_NAME,Context.MODE_PRIVATE).edit().putBoolean(PREF_OVERLAY_VISIBLE,v).apply() }
  private fun canDrawOverlays() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) Settings.canDrawOverlays(this) else true
  private fun hasLocationPermission() = ContextCompat.checkSelfPermission(this,Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(this,Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    (getSystemService(NotificationManager::class.java))?.createNotificationChannel(NotificationChannel(CHANNEL_ID,"Location",NotificationManager.IMPORTANCE_LOW).apply{setShowBadge(false)})
  }

  private fun createNotification() = NotificationCompat.Builder(this, CHANNEL_ID)
    .setSmallIcon(R.drawable.ic_notification_irorescue).setContentTitle("Responder active").setContentText("Authenticated location sync active")
    .setPriority(NotificationCompat.PRIORITY_LOW).setOngoing(true).setOnlyAlertOnce(true)
    .setContentIntent(packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this,9001,it,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) })
    .addAction(R.mipmap.ic_launcher,"Stop",PendingIntent.getService(this,9002,Intent(this,LocationOverlayService::class.java).apply{action=ACTION_STOP},PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
    .build()

  private fun acquireWakeLock() { if(wakeLock?.isHeld==true)return; val pm=getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return; wakeLock=pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,WAKE_LOCK_TAG).apply{setReferenceCounted(false);acquire()} }
  private fun releaseWakeLock() { try{if(wakeLock?.isHeld==true)wakeLock?.release()}catch(_:Throwable){}; wakeLock=null }
  private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
}
