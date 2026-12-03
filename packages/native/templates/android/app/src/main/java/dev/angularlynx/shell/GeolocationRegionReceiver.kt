package dev.angularlynx.shell

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.util.Log

/**
 * Hears Android's proximity alerts for `LynxGeolocation.watchRegion()`, which
 * [GeolocationModule] adds with [pendingIntent], and hands each to the module
 * whose area it is.
 *
 * Only an app whose angular.json sets `permissions.locationAlways` has this
 * file, and a manifest that declares it. Declared there rather than
 * registered by the module: Android 14 and later hold a broadcast back from
 * a receiver an app registered while the app is cached in the background,
 * which is when an area matters most, but start the app for a declared one.
 */
class GeolocationRegionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val data = intent.data ?: return
        val instance = data.host ?: return
        val id = data.lastPathSegment?.toIntOrNull() ?: return
        val entering = intent.getBooleanExtra(LocationManager.KEY_PROXIMITY_ENTERING, false)
        if (GeolocationModule.regionChanged(instance, id, entering)) return
        // No page watches the area: its page went without stopping it, such
        // as when Android ended the app's process. Android would otherwise
        // keep the alert, and start the app for it, until the phone
        // restarts.
        val alert = pendingIntent(context, instance, id, PendingIntent.FLAG_NO_CREATE) ?: return
        try {
            context.getSystemService(LocationManager::class.java)?.removeProximityAlert(alert)
        } catch (error: RuntimeException) {
            Log.w(TAG, "Removing an area no page watches failed", error)
        }
        alert.cancel()
    }

    companion object {
        private const val TAG = "AngularLynxGeolocation"

        /**
         * The intent Android sends as the phone enters or leaves area [id] of
         * the module [instance]. The two are in its data, which makes each
         * area's intent its own (Android tells pending intents apart by
         * their data, not their extras), and lets one be found again to
         * remove it.
         *
         * Mutable, since Android adds `KEY_PROXIMITY_ENTERING` to it, and so
         * explicit (its component is this receiver), as Android 14 requires
         * of a mutable one.
         */
        fun pendingIntent(context: Context, instance: String, id: Int, flags: Int): PendingIntent? {
            val intent = Intent(context, GeolocationRegionReceiver::class.java)
                .setData(Uri.parse("angularlynx-region://$instance/$id"))
            val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            return PendingIntent.getBroadcast(context, 0, intent, flags or mutable)
        }
    }
}
