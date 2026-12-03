package dev.angularlynx.shell

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.location.LocationRequestCompat
import com.lynx.jsbridge.LynxContextModule
import com.lynx.jsbridge.LynxMethod
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableMap
import com.lynx.tasm.behavior.LynxContext
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.ceil
import kotlin.math.min

/**
 * The native module behind the runtime's `LynxGeolocation`, which calls it as
 * `NativeModules.AngularLynxGeolocation` (from the background thread, where
 * NativeModules lives): where the phone is, once or as it moves, and whether
 * it's in an area, from Android's own `LocationManager`, so it needs no
 * Google Play services.
 *
 * Only an app whose angular.json sets `permissions.location` has this file,
 * and the location permissions its manifest declares: the generator deletes
 * it from every other app, with MainActivity's lines that register it.
 * Asking for the location all the time and watching areas are only in an
 * app that also sets `permissions.locationAlways`, which declares
 * ACCESS_BACKGROUND_LOCATION: the generator takes out the lines between
 * `angular-lynx:location-always` markers otherwise, and the runtime answers
 * them `unavailable`. A watch goes on in the background only in an app that
 * sets `backgroundLocation`, which keeps [LocationService].
 *
 * Each method calls back once: with its result, or with `{ error, message }`,
 * as the iOS module does. The rest arrives as `angularLynxGeolocation`
 * global events, each an object with a `type`: the `state` changing (with
 * `always`), a watch's `position`s, an area's `region` events (`enter` or
 * `exit`) and a `watchStopped`, each with the `watch` id its startWatch or
 * startRegionWatch was given.
 *
 * It asks for both location permissions, so Android 12 and later let the
 * person choose precise or approximate in the prompt, and reports an app
 * granted only the coarse one as `approximate` rather than refused.
 */
// Lint's MissingPermission check wants every location call next to a
// permission check it can see. Here that check is whenPermitted(), which
// each method that finds the phone goes through first, and lint can't follow
// it through the callbacks. A permission revoked anyway surfaces as a
// SecurityException, which is answered `denied`.
@SuppressLint("MissingPermission")
class GeolocationModule : LynxContextModule {
    // Lynx creates a module through whichever of its constructors it finds.
    constructor(context: LynxContext) : super(context)
    constructor(context: LynxContext, param: Any?) : super(context, param)

    private val appContext: Context = mContext.applicationContext
    private val manager: LocationManager? = appContext.getSystemService(LocationManager::class.java)

    // Every field below is read and written on this one thread. The methods
    // (which Lynx calls from its JavaScript thread), the location callbacks
    // and the mode broadcast all post to it, so nothing needs a lock.
    private val thread = HandlerThread(TAG).apply { start() }
    private val location = Handler(thread.looper)
    private val executor = Executor { location.post(it) }

    // The activity's permission prompt runs on the UI thread.
    private val main = Handler(Looper.getMainLooper())

    // Set once Lynx destroys the module: nothing is posted or sent after it.
    @Volatile
    private var destroyed = false

    // Whether the person refused when this app last asked. Android can't
    // tell an app whether a permission it doesn't hold was ever asked for,
    // so it's kept across launches: until the app has asked, the state is
    // `unknown`, which tells it that asking may still work.
    private val preferences = appContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
    private var refused = preferences.getBoolean(REFUSED, false)

    // Who's waiting for the permission prompt this module has open, so a
    // second call joins it instead of opening another.
    private val askers = mutableListOf<(Answer) -> Unit>()

    // The state the app last heard, so a `state` event goes out only when it
    // changes.
    private var reportedState: String? = null

    // The one-off requests running, which destroy() stops.
    private val requests = mutableSetOf<LocationListenerCompat>()

    // The watches running, by the id the runtime gave them.
    private val watches = HashMap<Int, LocationListenerCompat>()

    // Those that go on in the background, which [LocationService] holds in
    // the foreground while there are any, with what each wants its
    // notification to say: the newest last, whose notification shows.
    private val backgroundWatches = LinkedHashMap<Int, Notice>()

    /** The service that keeps a watch going in the background, or null without `backgroundLocation`. */
    private val serviceClass: Class<*>? = try {
        Class.forName(LOCATION_SERVICE)
    } catch (_: ClassNotFoundException) {
        null
    }

    // This module's key among the [modules] alive, which the rest of the app
    // finds it by: the location service tells them all when Android refuses
    // it the foreground, and an area's alert carries its module's key, so
    // its event reaches that module (a page's areas go with it, and one
    // Android reports for a page that's gone is removed).
    private val instance = UUID.randomUUID().toString()

    // angular-lynx:location-always
    // The areas being watched, by the id the runtime gave them.
    private val regions = HashMap<Int, RegionWatch>()

    // Who's waiting for the prompt (or the settings page) for the location
    // all the time, as [askers] wait for the location prompt.
    private val alwaysAskers = mutableListOf<(Answer) -> Unit>()
    // /angular-lynx:location-always

    // Location being turned on or off for the whole phone, which arrives on
    // the module's thread.
    private val modeChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            guarded {
                stateChanged()
                if (!enabled()) endWatches(Failure(OFF, OFF_MESSAGE))
            }
        }
    }

    init {
        modules[instance] = this
        post {
            reportedState = reportKey()
            // A broadcast only the system sends needs neither
            // RECEIVER_EXPORTED nor RECEIVER_NOT_EXPORTED, which apps
            // targeting Android 14 must otherwise choose between.
            appContext.registerReceiver(
                modeChanges,
                IntentFilter(LocationManager.MODE_CHANGED_ACTION),
                null,
                location,
            )
        }
    }

    /** `{ state, always }`, without asking for anything. */
    @LynxMethod
    fun getState(callback: Callback) = serve(callback) { reply ->
        stateChanged()
        reply.ok(stateResult())
    }

    /**
     * Asks for the location permissions, unless one is granted, and answers
     * `{ state, always }` once the person has chosen.
     */
    @LynxMethod
    fun requestPermission(callback: Callback) = serve(callback) { reply ->
        if (manager == null || granted() != null) {
            stateChanged()
            return@serve reply.ok(stateResult())
        }
        ask(reply) { answer ->
            when (answer) {
                Answer.ANSWERED -> reply.ok(stateResult())
                Answer.BUSY -> reply.fail(BUSY, PROMPT_OPEN)
                Answer.CLOSED -> reply.fail(FAILED, PAGE_CLOSED)
            }
        }
    }

    /**
     * Finds the phone once: `options.accuracy` (`precise` or
     * `approximate`), `options.timeout` in milliseconds, and
     * `options.maximumAge`, the oldest position already known that answers
     * at once. Calls back `{ position }`.
     */
    @LynxMethod
    fun getCurrentPosition(options: ReadableMap?, callback: Callback) = serve(callback) { reply ->
        val precise = options?.getString("accuracy", PRECISE) != APPROXIMATE
        // A timeout under a millisecond is still one: rounded up, not to 0,
        // which would read as none.
        val timeout = options?.getDouble("timeout", 0.0)?.let { ceil(it).toLong() }?.takeIf { it > 0 }
            ?: DEFAULT_TIMEOUT_MS
        val maximumAge = options?.getDouble("maximumAge", 0.0)?.toLong() ?: 0L
        whenPermitted(reply) { manager ->
            // The oldest fix that answers, for a fix Android already has and
            // one a provider hands over first alike: one from before the
            // request only within maximumAge. Not getCurrentLocation(), which
            // takes any fix from the last few seconds, older than a maximumAge
            // of 0 allows.
            // Capped first: a maximumAge of centuries would overflow a Long
            // in nanoseconds. Any age past the phone's uptime takes any fix.
            val oldest = SystemClock.elapsedRealtimeNanos() - min(maximumAge, Long.MAX_VALUE / 1_000_000) * 1_000_000
            if (maximumAge > 0) {
                lastKnown(manager)?.takeIf { it.elapsedRealtimeNanos >= oldest }?.let {
                    return@whenPermitted reply.ok(JavaOnlyMap().apply { putMap("position", position(it)) })
                }
            }
            val provider = provider(manager, precise)
                ?: return@whenPermitted reply.fail(OFF, OFF_MESSAGE)
            lateinit var deadline: Runnable
            val listener = object : LocationListenerCompat {
                override fun onLocationChanged(found: Location) {
                    if (found.elapsedRealtimeNanos < oldest || !requests.remove(this)) return
                    location.removeCallbacks(deadline)
                    LocationManagerCompat.removeUpdates(manager, this)
                    reply.ok(JavaOnlyMap().apply { putMap("position", position(found)) })
                }
            }
            deadline = Runnable {
                if (!requests.remove(listener)) return@Runnable
                LocationManagerCompat.removeUpdates(manager, listener)
                reply.fail(TIMEOUT, "No position came in time.")
            }
            requests += listener
            location.postDelayed(deadline, timeout)
            val request = LocationRequestCompat.Builder(0L)
                .setQuality(quality(precise))
                .build()
            try {
                LocationManagerCompat.requestLocationUpdates(manager, provider, request, executor, listener)
            } catch (error: RuntimeException) {
                // A permission taken back meanwhile throws: nothing is left
                // waiting for a deadline that answers nobody.
                requests -= listener
                location.removeCallbacks(deadline)
                throw error
            }
        }
    }

    /**
     * Starts watch `options.watch`: a position each time the phone moves
     * `options.distanceFilter` meters, at `options.accuracy`. Calls back
     * `{}` once it's started; the positions arrive as `position` events.
     *
     * With `options.background`, the watch goes on with the app in the
     * background, held there by [LocationService], whose notification shows
     * `options.title` (the app's name by default) and `options.text`. It
     * answers `unavailable` in an app without the service
     * (`backgroundLocation`), and `failed` from the background, where
     * Android 12 and later start no foreground service.
     */
    @LynxMethod
    fun startWatch(options: ReadableMap?, callback: Callback) = serve(callback) { reply ->
        val id = options?.getDouble("watch", 0.0)?.toInt() ?: 0
        val precise = options?.getString("accuracy", PRECISE) != APPROXIMATE
        val distance = options?.getDouble("distanceFilter", 0.0)?.toFloat() ?: 0f
        val background = options?.getBoolean("background", false) ?: false
        val notice = Notice(options?.getString("title", null), options?.getString("text", null))
        if (background && serviceClass == null) return@serve reply.fail(UNAVAILABLE, BACKGROUND_UNAVAILABLE)
        whenPermitted(reply) { manager ->
            val provider = provider(manager, precise)
                ?: return@whenPermitted reply.fail(OFF, OFF_MESSAGE)
            // Started (again, for the newest watch's notification) from the
            // app on the screen, as Android 12 and later require, and with
            // the location granted, as 14 requires of a location service:
            // whenPermitted has made sure of it.
            if (background && !startService(notice)) return@whenPermitted reply.fail(FAILED, BACKGROUND_START)
            val request = LocationRequestCompat.Builder(if (precise) PRECISE_INTERVAL_MS else APPROXIMATE_INTERVAL_MS)
                .setQuality(quality(precise))
                .setMinUpdateDistanceMeters(distance)
                .build()
            val listener = object : LocationListenerCompat {
                override fun onLocationChanged(found: Location) {
                    if (watches[id] === this) {
                        emit("position") {
                            putInt("watch", id)
                            putMap("position", position(found))
                        }
                    }
                }
            }
            // A start for an id the runtime already has running replaces it.
            watches.remove(id)?.let { LocationManagerCompat.removeUpdates(manager, it) }
            watches[id] = listener
            if (background) {
                // Last, as the newest, whose notification now shows.
                backgroundWatches.remove(id)
                backgroundWatches[id] = notice
            } else {
                leftBackground(id)
            }
            try {
                LocationManagerCompat.requestLocationUpdates(manager, provider, request, executor, listener)
            } catch (error: RuntimeException) {
                // A permission taken back meanwhile throws, which answers
                // `denied`: the watch didn't start, so it doesn't hold the
                // service either.
                watches.remove(id)
                leftBackground(id)
                throw error
            }
            reply.ok()
        }
    }

    @LynxMethod
    fun stopWatch(id: Int, callback: Callback) = serve(callback) { reply ->
        val listener = watches.remove(id)
        if (listener != null) manager?.let { LocationManagerCompat.removeUpdates(it, listener) }
        leftBackground(id)
        reply.ok()
    }

    // angular-lynx:location-always
    /**
     * Asks for the location all the time, after the location while the app
     * is in use if the person hasn't granted that, and answers
     * `{ state, always }` once they've chosen. Android 10 asks in a prompt;
     * 11 and later open the app's location settings, and answer once the
     * person comes back. Android 9 and older ask for nothing more: their
     * location permission covers the background.
     */
    @LynxMethod
    fun requestAlwaysPermission(callback: Callback) = serve(callback) { reply ->
        if (manager == null || !enabled()) {
            stateChanged()
            return@serve reply.ok(stateResult())
        }
        whenAlwaysAsked(reply) { reply.ok(stateResult()) }
    }

    /**
     * Starts watching area `options.watch`, a circle `options.radius` meters
     * across from `options.latitude` and `options.longitude`, with a
     * proximity alert. Calls back `{}` once it's started; the phone entering
     * and leaving it arrive as `region` events, through
     * [GeolocationRegionReceiver]. Needs the precise location all the time:
     * Android sends an alert to an app in the background only with
     * ACCESS_BACKGROUND_LOCATION, and adds one only with the fine location.
     */
    @LynxMethod
    fun startRegionWatch(options: ReadableMap?, callback: Callback) = serve(callback) { reply ->
        val id = options?.getDouble("watch", 0.0)?.toInt() ?: 0
        val latitude = options?.getDouble("latitude", 0.0) ?: 0.0
        val longitude = options?.getDouble("longitude", 0.0) ?: 0.0
        val radius = options?.getDouble("radius", 0.0)?.toFloat() ?: 0f
        whenPermitted(reply) { manager ->
            whenAlwaysAsked(reply) {
                if (!always() || granted() != PRECISE) return@whenAlwaysAsked reply.fail(DENIED, REGION_DENIED)
                regions.remove(id)?.let { removeAlert(manager, it.alert) }
                val alert = GeolocationRegionReceiver.pendingIntent(
                    appContext,
                    instance,
                    id,
                    PendingIntent.FLAG_UPDATE_CURRENT,
                ) ?: return@whenAlwaysAsked reply.fail(FAILED, "Android couldn't make the area's alert.")
                try {
                    // No expiry: the area stops with the watch, or the page.
                    manager.addProximityAlert(latitude, longitude, radius, -1L, alert)
                } catch (error: RuntimeException) {
                    // Refused, such as for a radius Android rounds to 0 or a
                    // permission taken back meanwhile: the runtime drops the
                    // watch without stopping it, so nothing is kept for it.
                    alert.cancel()
                    throw error
                }
                // Kept once added: an alert's first event posts to this
                // thread, so it can't arrive before.
                regions[id] = RegionWatch(alert)
                reply.ok()
            }
        }
    }

    @LynxMethod
    fun stopRegionWatch(id: Int, callback: Callback) = serve(callback) { reply ->
        val region = regions.remove(id)
        if (region != null) manager?.let { removeAlert(it, region.alert) }
        reply.ok()
    }
    // /angular-lynx:location-always

    // Lynx destroys the module with its page (and the debug build's reload):
    // every request and watch stops, and the thread goes. Nobody's left to
    // hear about it, so there are no events.
    override fun destroy() {
        destroyed = true
        location.post {
            guarded {
                try {
                    appContext.unregisterReceiver(modeChanges)
                } catch (_: IllegalArgumentException) {
                    // It wasn't registered: the module went before it started.
                }
                manager?.let { manager -> requests.forEach { LocationManagerCompat.removeUpdates(manager, it) } }
                requests.clear()
                manager?.let { manager -> watches.values.forEach { LocationManagerCompat.removeUpdates(manager, it) } }
                watches.clear()
                backgroundWatches.clear()
                stopService()
                askers.toList().also { askers.clear() }.forEach { it(Answer.CLOSED) }
                // angular-lynx:location-always
                manager?.let { manager -> regions.values.forEach { removeAlert(manager, it.alert) } }
                regions.clear()
                alwaysAskers.toList().also { alwaysAskers.clear() }.forEach { it(Answer.CLOSED) }
                // /angular-lynx:location-always
            }
        }
        modules.remove(instance)
        // Runs what's posted before it, the teardown above included.
        thread.quitSafely()
        super.destroy()
    }

    // State

    private fun permitted(name: String) =
        ContextCompat.checkSelfPermission(appContext, name) == PackageManager.PERMISSION_GRANTED

    /** `precise` or `approximate` for the permission granted, or null for none. */
    private fun granted(): String? = when {
        permitted(Manifest.permission.ACCESS_FINE_LOCATION) -> PRECISE
        permitted(Manifest.permission.ACCESS_COARSE_LOCATION) -> APPROXIMATE
        else -> null
    }

    private fun enabled(): Boolean = manager?.let { LocationManagerCompat.isLocationEnabled(it) } ?: false

    private fun state(): String {
        if (manager == null) return "unsupported"
        if (!enabled()) return OFF
        return granted() ?: if (refused) DENIED else "unknown"
    }

    /**
     * Whether the manifest declares ACCESS_BACKGROUND_LOCATION, which only
     * angular.json's `permissions.locationAlways` adds. Android 9 and older
     * don't know the permission, so it's read from the manifest rather than
     * asked of Android.
     */
    private val declaresAlways: Boolean by lazy {
        val packages = appContext.packageManager
        val info = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packages.getPackageInfo(
                    appContext.packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()),
                )
            } else {
                @Suppress("DEPRECATION")
                packages.getPackageInfo(appContext.packageName, PackageManager.GET_PERMISSIONS)
            }
        } catch (_: PackageManager.NameNotFoundException) {
            null
        }
        info?.requestedPermissions?.contains(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == true
    }

    /**
     * Whether the app may find the phone while it isn't in use: "Allow all
     * the time", which is ACCESS_BACKGROUND_LOCATION from Android 10. Before
     * it, the location permission covered the background too, but an app
     * without `permissions.locationAlways` still reports false there, as it
     * does on newer versions: it has no way to ask, and no areas.
     */
    private fun always(): Boolean {
        if (!declaresAlways || manager == null || !enabled() || granted() == null) return false
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            permitted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    }

    private fun stateResult() = JavaOnlyMap().apply {
        putString("state", state())
        putBoolean("always", always())
    }

    /** What the app last heard, to tell whether it changed. */
    private fun reportKey() = "${state()} ${always()}"

    /** Sends a `state` event when the state isn't what the app last heard. */
    private fun stateChanged() {
        val key = reportKey()
        if (key == reportedState) return
        reportedState = key
        emit("state") {
            putString("state", state())
            putBoolean("always", always())
        }
    }

    /**
     * Runs [action] once the app may find the phone: with Location on, and
     * with a location permission granted (asked for first when neither is).
     * Otherwise [reply] answers why not.
     */
    private fun whenPermitted(reply: Reply, action: (LocationManager) -> Unit) {
        val manager = manager ?: return reply.fail(FAILED, "This device has no location service.")
        if (!enabled()) return reply.fail(OFF, OFF_MESSAGE)
        if (granted() == null) {
            return ask(reply) { answer ->
                when {
                    answer == Answer.BUSY -> reply.fail(BUSY, PROMPT_OPEN)
                    answer == Answer.CLOSED -> reply.fail(FAILED, PAGE_CLOSED)
                    granted() != null -> whenPermitted(reply, action)
                    else -> reply.fail(DENIED, DENIED_MESSAGE)
                }
            }
        }
        action(manager)
    }

    /**
     * Shows Android's permission prompt through the activity, and calls
     * [done] on the module's thread once it's answered. While this module's
     * prompt is open, a second call waits for the same answer. [done] carries
     * on the method [reply] answers, so it answers as [serve] would when
     * [done] throws.
     */
    private fun ask(reply: Reply, done: (Answer) -> Unit) {
        askers += { answer -> answering(reply) { done(answer) } }
        if (askers.size > 1) return
        val host = mParam as? PermissionHost
        main.post {
            // The page can close first, unregistering the activity's
            // launcher, which then throws: destroy() has answered the calls
            // waiting already.
            if (destroyed) return@post
            val asked = host?.requestPermissions(PERMISSIONS) { post { answered(Answer.ANSWERED) } } ?: false
            // No host can't ask, which is as good as refused; another
            // module's prompt being open is only for now.
            if (!asked) post { answered(if (host == null) Answer.ANSWERED else Answer.BUSY) }
        }
    }

    private fun answered(answer: Answer) {
        if (answer == Answer.ANSWERED) {
            refused = granted() == null
            preferences.edit().putBoolean(REFUSED, refused).apply()
        }
        val waiting = askers.toList()
        askers.clear()
        stateChanged()
        waiting.forEach { it(answer) }
    }

    // Finding the phone

    /**
     * The provider to ask: the fused one from Android 12, which mixes GPS,
     * Wi-Fi and cell towers as the request's quality asks; before it GPS for
     * a precise position, which only the fine permission allows, and the
     * network otherwise. Null when none is on.
     */
    private fun provider(manager: LocationManager, precise: Boolean): String? {
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            val fine = granted() == PRECISE
            if (precise && fine) add(LocationManager.GPS_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
            if (!precise && fine) add(LocationManager.GPS_PROVIDER)
        }
        return candidates.firstOrNull {
            LocationManagerCompat.hasProvider(manager, it) && manager.isProviderEnabled(it)
        }
    }

    private fun quality(precise: Boolean) =
        if (precise) {
            LocationRequestCompat.QUALITY_HIGH_ACCURACY
        } else {
            LocationRequestCompat.QUALITY_BALANCED_POWER_ACCURACY
        }

    /** The newest position any provider already has. */
    private fun lastKnown(manager: LocationManager): Location? =
        manager.getProviders(true)
            .mapNotNull { manager.getLastKnownLocation(it) }
            .maxByOrNull { it.elapsedRealtimeNanos }

    /** Ends every watch, and every area, as Location turning off does. */
    private fun endWatches(failure: Failure) {
        val manager = manager ?: return
        watches.toList().also { watches.clear() }.forEach { (id, listener) ->
            LocationManagerCompat.removeUpdates(manager, listener)
            emitStopped(id, failure)
        }
        if (backgroundWatches.isNotEmpty()) {
            backgroundWatches.clear()
            stopService()
        }
        // angular-lynx:location-always
        regions.toList().also { regions.clear() }.forEach { (id, region) ->
            removeAlert(manager, region.alert)
            emitStopped(id, failure)
        }
        // /angular-lynx:location-always
    }

    private fun emitStopped(id: Int, failure: Failure) = emit("watchStopped") {
        putInt("watch", id)
        putString("error", failure.code)
        putString("message", failure.message)
    }

    /**
     * Takes watch [id] out of the background ones. [LocationService] goes
     * once none is left, so the notification goes with the last; until then,
     * the notification of the one showing gives way to the newest left.
     */
    private fun leftBackground(id: Int) {
        val showing = backgroundWatches.keys.lastOrNull() == id
        backgroundWatches.remove(id) ?: return
        val newest = backgroundWatches.values.lastOrNull()
        if (newest == null) {
            stopService()
        } else if (showing) {
            // From the background too: Android lets an app whose service is
            // in the foreground start it again. Should it refuse, the
            // notification just keeps the stopped watch's words.
            startService(newest)
        }
    }

    /**
     * Starts [LocationService], or starts it again with [notice] for its
     * notification. False when Android refuses: the app is in the background
     * without the service running.
     */
    private fun startService(notice: Notice): Boolean {
        val service = serviceClass ?: return false
        val start = Intent(appContext, service)
            .putExtra(SERVICE_TITLE, notice.title)
            .putExtra(SERVICE_TEXT, notice.text)
        return try {
            appContext.startService(start)
            true
        } catch (_: IllegalStateException) {
            false
        }
    }

    private fun stopService() {
        serviceClass?.let { appContext.stopService(Intent(appContext, it)) }
    }

    /**
     * Ends every background watch: Android refused [LocationService] the
     * foreground, so they'd stop as the app leaves the screen, without
     * saying so.
     */
    private fun endBackgroundWatches(message: String) {
        val manager = manager ?: return
        backgroundWatches.keys.toList().also { backgroundWatches.clear() }.forEach { id ->
            watches.remove(id)?.let { LocationManagerCompat.removeUpdates(manager, it) }
            emitStopped(id, Failure(FAILED, message))
        }
    }

    // angular-lynx:location-always
    /**
     * Runs [action] once the person has answered for the location all the
     * time, asking if the app doesn't have it, with the location while the
     * app is in use granted. Otherwise [action] runs at once, to answer with
     * what the app has.
     */
    private fun whenAlwaysAsked(reply: Reply, action: () -> Unit) {
        if (granted() == null) {
            return ask(reply) { answer ->
                when {
                    answer == Answer.BUSY -> reply.fail(BUSY, PROMPT_OPEN)
                    answer == Answer.CLOSED -> reply.fail(FAILED, PAGE_CLOSED)
                    granted() != null -> whenAlwaysAsked(reply, action)
                    else -> action()
                }
            }
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || always()) return action()
        askAlways(reply) { answer ->
            when (answer) {
                Answer.ANSWERED -> action()
                Answer.BUSY -> reply.fail(BUSY, PROMPT_OPEN)
                Answer.CLOSED -> reply.fail(FAILED, PAGE_CLOSED)
            }
        }
    }

    /**
     * Asks for ACCESS_BACKGROUND_LOCATION on its own, as Android 11 and later
     * require (they ignore a request for it with the others), through the
     * activity's prompt as [ask] does. Android 11 and later show the app's
     * location settings instead of a prompt.
     */
    private fun askAlways(reply: Reply, done: (Answer) -> Unit) {
        alwaysAskers += { answer -> answering(reply) { done(answer) } }
        if (alwaysAskers.size > 1) return
        val host = mParam as? PermissionHost
        main.post {
            if (destroyed) return@post
            val asked = host?.requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
                post { alwaysAnswered(Answer.ANSWERED) }
            } ?: false
            if (!asked) post { alwaysAnswered(if (host == null) Answer.ANSWERED else Answer.BUSY) }
        }
    }

    private fun alwaysAnswered(answer: Answer) {
        val waiting = alwaysAskers.toList()
        alwaysAskers.clear()
        stateChanged()
        waiting.forEach { it(answer) }
    }

    /**
     * Area [id] reports the phone [entering] it, or leaving. An event goes
     * out only when the phone has gone in or out: `enter` the first time
     * it's found inside, which Android reports as the alert starts with the
     * phone in it, and `exit` once it's left.
     */
    private fun regionEvent(id: Int, entering: Boolean) {
        val region = regions[id] ?: return
        if (entering == region.inside) return
        val wasInside = region.inside == true
        region.inside = entering
        if (entering || wasInside) {
            emit("region") {
                putInt("watch", id)
                putString("event", if (entering) "enter" else "exit")
            }
        }
    }

    private fun removeAlert(manager: LocationManager, alert: PendingIntent) {
        manager.removeProximityAlert(alert)
        alert.cancel()
    }

    /** An area's alert, and whether the phone was last in it (null until Android says). */
    private class RegionWatch(val alert: PendingIntent) {
        var inside: Boolean? = null
    }
    // /angular-lynx:location-always

    // Plumbing

    private fun post(action: () -> Unit) {
        if (!destroyed) location.post { guarded(action) }
    }

    private fun guarded(action: () -> Unit) {
        try {
            action()
        } catch (error: RuntimeException) {
            Log.w(TAG, "Location failed", error)
        }
    }

    /**
     * Runs a method's [work] on the module's thread. A page that's gone
     * answers `failed`, and anything [work] didn't expect answers `failed`
     * (or `denied`, for a permission Android says is missing) rather than
     * ending the app.
     */
    private fun serve(callback: Callback, work: (Reply) -> Unit) {
        val reply = Reply(callback)
        val posted = !destroyed && location.post { answering(reply) { work(reply) } }
        if (!posted) reply.fail(FAILED, PAGE_CLOSED)
    }

    private fun answering(reply: Reply, work: () -> Unit) {
        try {
            work()
        } catch (_: SecurityException) {
            reply.fail(DENIED, DENIED_MESSAGE)
        } catch (error: RuntimeException) {
            Log.w(TAG, "Location failed", error)
            reply.fail(FAILED, error.message ?: "Finding the location failed.")
        }
    }

    private fun emit(type: String, fill: JavaOnlyMap.() -> Unit) {
        if (destroyed) return
        val payload = JavaOnlyMap().apply {
            putString("type", type)
            fill()
        }
        mLynxContext.sendGlobalEvent(EVENT, JavaOnlyArray().apply { pushMap(payload) })
    }

    /** A method's callback, which answers once: a second answer is dropped. */
    private class Reply(private val callback: Callback) {
        private val answered = AtomicBoolean(false)

        fun ok(result: JavaOnlyMap = JavaOnlyMap()) {
            if (answered.compareAndSet(false, true)) callback.invoke(result)
        }

        fun fail(code: String, message: String) {
            if (answered.compareAndSet(false, true)) {
                callback.invoke(
                    JavaOnlyMap().apply {
                        putString("error", code)
                        putString("message", message)
                    },
                )
            }
        }
    }

    /** What a background watch wants its notification to say. */
    private class Notice(val title: String?, val text: String?)

    /** One of the contract's error codes, and a sentence for the person. */
    private class Failure(val code: String, val message: String)

    /** How a permission prompt ended. */
    private enum class Answer {
        /** The person chose (or Android chose for them). */
        ANSWERED,

        /** Another module's prompt is open. */
        BUSY,

        /** The module was destroyed first. */
        CLOSED,
    }

    companion object {
        const val NAME = "AngularLynxGeolocation"

        private const val TAG = "AngularLynxGeolocation"

        /** The one global event, whose payload's `type` says what happened. */
        private const val EVENT = "angularLynxGeolocation"

        private const val PREFERENCES = "angular_lynx_geolocation"
        private const val REFUSED = "refused"

        // Both, so Android 12 and later offer the person the choice.
        private val PERMISSIONS = arrayOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        )

        // The states and accuracies, as the runtime names them.
        private const val PRECISE = "precise"
        private const val APPROXIMATE = "approximate"

        // The contract's error codes.
        private const val DENIED = "denied"
        private const val OFF = "off"
        private const val TIMEOUT = "timeout"
        private const val BUSY = "busy"
        private const val FAILED = "failed"

        private const val DENIED_MESSAGE = "The app isn't allowed to find the phone."
        private const val UNAVAILABLE = "unavailable"
        private const val BACKGROUND_UNAVAILABLE =
            "A watch that goes on in the background needs angular.json's backgroundLocation, which gives the app its foreground service."
        private const val BACKGROUND_START =
            "A watch that goes on in the background starts while the app is on the screen: Android doesn't start its service from the background."

        /** The service that keeps a watch going in the background, which only `backgroundLocation` keeps. */
        private const val LOCATION_SERVICE = "dev.angularlynx.shell.LocationService"

        // What the service's notification shows, as its start's extras. Here
        // rather than in LocationService, which an app without
        // `backgroundLocation` doesn't have, though this module still names
        // them.
        const val SERVICE_TITLE = "title"
        const val SERVICE_TEXT = "text"

        // The modules alive, by their instance.
        private val modules = ConcurrentHashMap<String, GeolocationModule>()

        /**
         * Ends every module's background watches, from [LocationService] on
         * the main thread, when Android refuses it the foreground: Android
         * 14 does once the app has lost the location, and 12 for a start
         * from the background.
         */
        fun foregroundRefused(reason: String?) {
            val message = "Android didn't let the location service run, so the watch can't go on in the background" +
                (reason?.let { ": $it" } ?: ".")
            modules.values.forEach { module -> module.post { module.endBackgroundWatches(message) } }
        }

        // angular-lynx:location-always
        private const val REGION_DENIED =
            "Watching an area needs the location all the time and the precise location, which the app isn't allowed."

        /**
         * Hands area [id] of the module [instance] to it, from
         * [GeolocationRegionReceiver] on the main thread. False when no such
         * module is alive, and the area is no page's.
         */
        fun regionChanged(instance: String, id: Int, entering: Boolean): Boolean {
            val module = modules[instance] ?: return false
            module.post { module.regionEvent(id, entering) }
            return true
        }
        // /angular-lynx:location-always
        private const val OFF_MESSAGE = "Location is turned off for the phone."
        private const val PROMPT_OPEN = "Another permission prompt is open."
        private const val PAGE_CLOSED = "The page closed."

        /** For a getCurrentPosition() without a timeout, which the runtime always gives. */
        private const val DEFAULT_TIMEOUT_MS = 10_000L

        // How often a watch asks for a position: about once a second for a
        // precise one, as GPS gives them, and less for an approximate one,
        // which barely changes.
        private const val PRECISE_INTERVAL_MS = 1_000L
        private const val APPROXIMATE_INTERVAL_MS = 10_000L

        /**
         * A position as the runtime reads it. What Android doesn't know is
         * left out, and the runtime reads it as null.
         */
        private fun position(found: Location) = JavaOnlyMap().apply {
            putDouble("latitude", found.latitude)
            putDouble("longitude", found.longitude)
            putDouble("accuracy", if (found.hasAccuracy()) found.accuracy.toDouble() else 0.0)
            // Above the WGS 84 ellipsoid, as the web and the iOS module give
            // it, not the sea level Android 14's mslAltitudeMeters measures.
            if (found.hasAltitude()) putDouble("altitude", found.altitude)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && found.hasVerticalAccuracy()) {
                putDouble("altitudeAccuracy", found.verticalAccuracyMeters.toDouble())
            }
            if (found.hasBearing()) putDouble("heading", found.bearing.toDouble())
            if (found.hasSpeed()) putDouble("speed", found.speed.toDouble())
            putDouble("timestamp", found.time.toDouble())
        }
    }
}
