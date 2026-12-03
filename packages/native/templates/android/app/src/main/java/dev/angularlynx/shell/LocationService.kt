package dev.angularlynx.shell

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat

/**
 * Keeps `LynxGeolocation`'s background watches (`watchPosition({ background:
 * true })`) going with the app in the background and the phone locked: a
 * foreground service of the `location` type, whose notification shows while
 * it runs. Android gives a foreground service the app starts while it's on
 * the screen the "while using the app" location, so the watch needs no
 * ACCESS_BACKGROUND_LOCATION, which Google Play reviews.
 *
 * Only an app whose angular.json sets `backgroundLocation` has this file,
 * and a manifest that declares it with `FOREGROUND_SERVICE` and
 * `FOREGROUND_SERVICE_LOCATION`: the generator deletes it from every other
 * app, whose Play Console listing then has no foreground service to explain.
 * So [GeolocationModule] finds it by name.
 *
 * The module keeps the watches and the location updates; this only holds
 * the app in the foreground. The module starts it as a background watch
 * starts (again for each, which shows the newest one's notification, and
 * again for the newest left when the one showing ends), and stops it as the
 * last one ends or the page closes. When Android refuses it the foreground,
 * it tells the module, which ends the background watches.
 */
class LocationService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notifications = NotificationManagerCompat.from(this)
        // Low importance: shown in the shade without a sound or a heads-up,
        // as a run tracker's is. The channel's name shows in the app's
        // notification settings.
        notifications.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(CHANNEL_NAME)
                .build(),
        )
        val title = intent?.getStringExtra(GeolocationModule.SERVICE_TITLE)
            ?: applicationInfo.loadLabel(packageManager).toString()
        // Tapping it brings the app back.
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
        }
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_location_notification)
            .setContentTitle(title)
            .setContentText(intent?.getStringExtra(GeolocationModule.SERVICE_TEXT))
            .setContentIntent(open)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            // Android 12 and later hold a foreground service's notification
            // back for 10 seconds; the person should see at once that the
            // app finds them.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
        try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                } else {
                    0
                },
            )
        } catch (error: RuntimeException) {
            // Android 14 refuses a location service to an app that has lost
            // the location meanwhile, and 12 one started from the background.
            // The background watches then end with `failed`, rather than
            // stopping unnoticed as the app leaves the screen, or the
            // exception ending the app.
            Log.w(TAG, "The location service couldn't go to the foreground", error)
            GeolocationModule.foregroundRefused(error.message)
            stopSelf()
        }
        // Not restarted on its own: the page that ran the watches has gone
        // with the process.
        return START_NOT_STICKY
    }

    companion object {
        private const val TAG = "AngularLynxGeolocation"
        private const val CHANNEL = "angular_lynx_location"

        // Android shows a channel's name only in the app's notification
        // settings, and a service can't know the app's language there
        // before the app says, so it's the plain word.
        private const val CHANNEL_NAME = "Location"

        private const val NOTIFICATION_ID = 0x10CA
    }
}
