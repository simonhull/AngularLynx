package dev.angularlynx.shell

// angular-lynx:image-picker-camera
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
// /angular-lynx:image-picker-camera
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.OpenableColumns
import android.util.Base64
import androidx.exifinterface.media.ExifInterface
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableMap
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The native module behind the runtime's `LynxImagePicker`, which calls it as
 * `NativeModules.AngularLynxImagePicker` (from the background thread, where
 * NativeModules lives).
 *
 * Lynx has no `<input type="file">`. The activity opens Android's Photo
 * Picker instead (`PickVisualMedia`), which needs no permission: the app reads
 * only the photo picked. Where a phone has no Photo Picker, Android opens its
 * document picker.
 *
 * The image goes back as base64, since the module's callback and the
 * runtime's relay to the main thread carry only what JSON can. Scaling it
 * down here first, with `maxDimension`, keeps that small: a 12-megapixel
 * photo is several megabytes, a 1024-pixel one a few hundred kilobytes.
 *
 * `takePhoto`, the camera, is only in an app whose angular.json sets
 * `permissions.camera`, as on iOS: the generator takes out the lines between
 * the `angular-lynx:image-picker-camera` markers in every other app, so the
 * runtime finds no `takePhoto` and rejects with `unavailable`.
 *
 * Android may end the activity while the picker or the camera is in front,
 * when it needs the memory or with "Don't keep activities", and the LynxView
 * and the JavaScript that called `pick` end with it. The activity keeps what
 * was asked for in its saved state ([Request]), and the result that reaches
 * the recreated activity waits here ([keepLost]) until the new runtime asks
 * for it with `recover`, which only Android's module has. It waits as the
 * picked image's URI or the camera's file, read only when it's asked for.
 */
class ImagePickerModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as Host
    private val main = Handler(Looper.getMainLooper())

    // Set, under `lost`, once Lynx lets the module go with its LynxView, so a
    // photo isn't handed to a runtime that has ended.
    private var destroyed = false

    override fun destroy() {
        forgetWaiters(this)
        super.destroy()
    }

    interface Host {
        /**
         * Opens the Photo Picker and calls [done] once with the picked image,
         * or with null when the person closes it. Returns false, without
         * opening it, when it's already open. The activity keeps [request]
         * while it's open, for a result that reaches it after it's recreated.
         */
        fun pickImage(request: Request, done: (Uri?) -> Unit): Boolean

        // angular-lynx:image-picker-camera
        /**
         * Opens the phone's camera app to take a photo into [output], the
         * content URI of [Request.photo], and calls [done] once with whether
         * it took one. Returns false, without opening it, when the camera or
         * the picker is already open. Throws ActivityNotFoundException on a
         * phone without a camera app.
         */
        fun takePicture(output: Uri, request: Request, done: (Boolean) -> Unit): Boolean

        /** Android's permission prompt, for the camera. */
        val permissions: PermissionHost
        // /angular-lynx:image-picker-camera
    }

    /**
     * Opens the picker and calls back once with `{ base64, name, type }`,
     * `{ canceled: true }` when the person closes it, or
     * `{ error: "failed", message }`, as the iOS module does.
     */
    @LynxMethod
    fun pick(options: ReadableMap, callback: Callback) {
        // JavaScript numbers can arrive as either, so both are read as doubles.
        val maxDimension = if (options.hasKey("maxDimension")) options.getDouble("maxDimension").toInt() else null
        val quality = if (options.hasKey("quality")) options.getDouble("quality") else null
        // Lynx calls modules off the main thread, and the activity launches
        // the picker.
        main.post {
            val opened = host.pickImage(Request(maxDimension, quality)) { uri ->
                if (uri == null) {
                    callback.invoke(canceled())
                } else {
                    // Decoding a 12-megapixel photo takes a moment: off the
                    // main thread.
                    worker.execute { callback.invoke(prepare(mContext, uri, maxDimension, quality)) }
                }
            }
            if (!opened) callback.invoke(failed("A picker is already open."))
        }
    }

    /**
     * Calls back once with the image picked or taken for a `pick` whose
     * runtime ended with the activity Android recreated ([keepLost]): the
     * same answers as `pick`, or `{ canceled: true }` when there's none.
     * When the recreated activity is still waiting for that result, it calls
     * back once the result has come and been prepared.
     */
    @LynxMethod
    fun recover(callback: Callback) {
        takeLost(Waiter(this) { callback.invoke(it) })
    }

    // angular-lynx:image-picker-camera
    /**
     * Opens the camera and calls back once with `{ base64, name, type }`, a
     * JPEG of the photo taken, `{ canceled: true }` when the person closes
     * it, or `{ error, message }`: `unavailable` on a phone without a camera,
     * `denied` when the person doesn't let the app use it, or `failed`, as
     * the iOS module does.
     */
    @LynxMethod
    fun takePhoto(options: ReadableMap, callback: Callback) {
        val maxDimension = if (options.hasKey("maxDimension")) options.getDouble("maxDimension").toInt() else null
        val quality = if (options.hasKey("quality")) options.getDouble("quality") else null
        main.post {
            if (!mContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                callback.invoke(error("unavailable", "This device has no camera."))
                return@post
            }
            // The manifest declares CAMERA (angular.json's
            // permissions.camera), and Android then refuses
            // ACTION_IMAGE_CAPTURE, with a SecurityException, to an app that
            // hasn't been granted it, though the camera app takes the photo.
            if (cameraGranted()) {
                capture(maxDimension, quality, callback)
                return@post
            }
            val asked = host.permissions.requestPermissions(arrayOf(Manifest.permission.CAMERA)) {
                if (cameraGranted()) {
                    capture(maxDimension, quality, callback)
                } else {
                    callback.invoke(error("denied", "The app isn't allowed to use the camera."))
                }
            }
            if (!asked) callback.invoke(failed("Another permission prompt is open."))
        }
    }

    private fun cameraGranted() =
        ContextCompat.checkSelfPermission(mContext, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    /** Opens the camera app, on the main thread, with the permission granted. */
    private fun capture(maxDimension: Int?, quality: Double?, callback: Callback) {
        // The camera app writes the photo into a file of ours, which it
        // reaches through the FileProvider LynxShare's files go through
        // (res/xml/share_paths.xml), with a grant for this one URI.
        val folder = cameraFolder(mContext)
        val file = File(folder, "${System.currentTimeMillis()}.jpg")
        val uri = try {
            folder.mkdirs()
            FileProvider.getUriForFile(mContext, "${mContext.packageName}$AUTHORITY_SUFFIX", file)
        } catch (_: IllegalArgumentException) {
            callback.invoke(failed("There's nowhere to keep the photo."))
            return
        }
        val opened = try {
            host.takePicture(uri, Request(maxDimension, quality, file.path)) { taken ->
                if (!taken || file.length() == 0L) {
                    file.delete()
                    callback.invoke(canceled())
                } else {
                    worker.execute {
                        try {
                            callback.invoke(prepareTaken(file, maxDimension, quality))
                        } finally {
                            file.delete()
                        }
                    }
                }
            }
        } catch (_: ActivityNotFoundException) {
            callback.invoke(error("unavailable", "This device has no camera app."))
            return
        }
        if (!opened) callback.invoke(failed("A picker is already open."))
    }

    // /angular-lynx:image-picker-camera

    /**
     * What the app asked an open picker or camera for: how to prepare the
     * image, and for the camera, the path of the file it writes the photo
     * to. MainActivity keeps it in its saved state while the picker or the
     * camera is open, so a result that reaches the activity after Android
     * recreated it is still prepared as the app asked, and the camera's
     * photo found.
     */
    class Request(val maxDimension: Int?, val quality: Double?, val photo: String? = null) {
        /** Puts it in the activity's saved [state], for [restore]. */
        fun save(state: Bundle) {
            state.putBundle(
                STATE_KEY,
                Bundle().apply {
                    maxDimension?.let { putInt(MAX_DIMENSION, it) }
                    quality?.let { putDouble(QUALITY, it) }
                    photo?.let { putString(PHOTO, it) }
                },
            )
        }

        companion object {
            private const val STATE_KEY = "angularLynxImagePicker"
            private const val MAX_DIMENSION = "maxDimension"
            private const val QUALITY = "quality"
            private const val PHOTO = "photo"

            /** The request [save] put in the activity's saved [state], if any. */
            fun restore(state: Bundle?): Request? {
                val saved = state?.getBundle(STATE_KEY) ?: return null
                return Request(
                    if (saved.containsKey(MAX_DIMENSION)) saved.getInt(MAX_DIMENSION) else null,
                    if (saved.containsKey(QUALITY)) saved.getDouble(QUALITY) else null,
                    saved.getString(PHOTO),
                )
            }
        }
    }

    companion object {
        const val NAME = "AngularLynxImagePicker"

        // What reached an activity Android recreated, for a request an
        // earlier activity opened, kept for the new runtime's `recover`. A
        // module, like the LynxView, lasts only as long as its activity, so
        // it's kept here. All of these are guarded by `lost`.
        private val lost = Any()

        /**
         * The recreated activity is waiting for its result, so `recover`
         * waits for it too, rather than answer that there's none.
         */
        private var lostExpected = false
        private var lostKept: Lost? = null

        /**
         * Being read for a `recover`, so its file isn't deleted meanwhile,
         * and a `recover` that asks meanwhile waits for it.
         */
        private var lostReading: Lost? = null

        /**
         * Counts the requests and results [expectLost] and [settleLost]
         * see, so a photo whose runtime ended while it was read is kept for
         * the next `recover` only when nothing has replaced it since.
         */
        private var lostGeneration = 0
        private val lostWaiting = mutableListOf<Waiter>()

        /**
         * How long a result nobody has asked for is kept. The runtime that
         * started with the recreated activity asks for it as it starts, so a
         * later `recover` is for something else, and mustn't get an old
         * photo.
         */
        private const val LOST_FOR_MS = 60_000L

        /**
         * Called by an activity that restored a [Request] from its saved
         * state, before its LynxView starts: Android hands it the result
         * soon, and `recover` waits for it until then. What an older
         * request left, which no runtime asked for, is dropped: the person
         * has picked again since.
         */
        fun expectLost() {
            synchronized(lost) {
                lostExpected = true
                lostGeneration++
                lostKept?.drop()
                lostKept = null
            }
        }

        /**
         * Keeps the image the Photo Picker gave for [request], which an
         * earlier activity opened, until the runtime asks for it with
         * `recover`. Only its URI is kept: it's read then, so an app that
         * never asks doesn't read it. The Photo Picker lets the app read it
         * until the app's process ends.
         */
        fun keepLost(context: Context, request: Request, picked: Uri?) {
            settleLost(picked?.let { Picked(context.applicationContext, it, request) })
        }

        /**
         * Called by a recreated activity that became the top activity
         * without the result of the [request] it restored: there's nothing
         * to recover, and the camera's file, if any, is no use to anyone.
         */
        fun nothingLost(request: Request) {
            request.photo?.let { path -> worker.execute { File(path).delete() } }
            settleLost(null)
        }

        /**
         * Keeps [found], or nothing when the picker or camera closed without
         * a photo, in place of anything kept before, and hands it to a
         * `recover` waiting for it. Called on the main thread, as the result
         * reaches the activity, so a later result can't overtake it.
         */
        private fun settleLost(found: Lost?) {
            synchronized(lost) {
                lostExpected = false
                lostGeneration++
                lostKept?.drop()
                lostKept = found
            }
            handOver()
        }

        /** Answers [waiter] with what [settleLost] kept, or once it has come. */
        private fun takeLost(waiter: Waiter) {
            synchronized(lost) {
                // A runtime that has ended has nobody to answer.
                if (waiter.owner.destroyed) return
                lostWaiting.add(waiter)
            }
            handOver()
        }

        /**
         * Stops [module]'s `recover` waiting: its runtime has ended, and the
         * photo goes to the next runtime that asks instead.
         */
        private fun forgetWaiters(module: ImagePickerModule) {
            synchronized(lost) {
                module.destroyed = true
                lostWaiting.removeAll { it.owner === module }
            }
        }

        /** [lostKept], unless it has been kept longer than [LOST_FOR_MS]. Under `lost`. */
        private fun fresh(): Lost? {
            val kept = lostKept ?: return null
            if (SystemClock.elapsedRealtime() - kept.at < LOST_FOR_MS) return kept
            kept.drop()
            lostKept = null
            return null
        }

        /**
         * Answers the waiting `recover`s once the result is in: the first
         * gets the photo, read and prepared on the worker, and the others
         * `{ canceled: true }`, as `pick`'s is answered once. A `recover`
         * that asks while the photo is read waits for the read: when the
         * first's runtime has ended by then, the photo goes to the
         * `recover` that asked next, or is kept for one, unless a newer
         * request or result has replaced it.
         */
        private fun handOver() {
            val (read, waiters) = synchronized(lost) {
                if (lostExpected || lostReading != null || lostWaiting.isEmpty()) return
                val found = fresh()
                lostKept = null
                lostReading = found
                val waiters = lostWaiting.toList()
                lostWaiting.clear()
                found?.let { it to lostGeneration } to waiters
            }
            val first = waiters.first()
            waiters.drop(1).forEach { it.done(canceled()) }
            if (read == null) {
                first.done(canceled())
                return
            }
            val (found, generation) = read
            worker.execute {
                val answer = found.read()
                val to = synchronized(lost) {
                    lostReading = null
                    val current = lostGeneration == generation
                    when {
                        !first.owner.destroyed -> first
                        !current -> {
                            found.drop()
                            null
                        }
                        lostWaiting.isNotEmpty() -> lostWaiting.removeAt(0)
                        else -> {
                            lostKept = found
                            null
                        }
                    }
                }
                to?.let {
                    it.done(answer)
                    found.drop()
                }
                // What came, or asked, while it was read.
                handOver()
            }
        }

        /** Whose `recover` is waiting: its [owner], the module of its runtime. */
        private class Waiter(val owner: ImagePickerModule, val done: (JavaOnlyMap) -> Unit)

        /**
         * A result kept for `recover`: as little as it takes to read it,
         * which happens only when it's asked for.
         */
        private abstract class Lost {
            /** When it was kept, for [LOST_FOR_MS]. */
            val at = SystemClock.elapsedRealtime()

            /** The camera's file it's in, which mustn't be deleted while it's kept. */
            open val photo: String? = null

            /** Reads and prepares it, as `pick` would have. On the worker. */
            abstract fun read(): JavaOnlyMap

            /** Lets it go, once it's been answered or replaced. */
            open fun drop() {}
        }

        /** The image the Photo Picker gave, read with the app's grant to its URI. */
        private class Picked(private val app: Context, private val uri: Uri, private val request: Request) : Lost() {
            override fun read() = prepare(app, uri, request.maxDimension, request.quality)
        }

        // angular-lynx:image-picker-camera
        /**
         * The cache folder the camera app writes the photo to, which
         * res/xml/share_paths.xml lets FileProvider share. The photo is
         * deleted once it's read.
         */
        private const val CAMERA_FOLDER = "angular-lynx-camera"

        /** The FileProvider's, in AndroidManifest.xml (as ShareModule's). */
        private const val AUTHORITY_SUFFIX = ".angularlynx.share"

        private fun cameraFolder(context: Context) = File(context.cacheDir, CAMERA_FOLDER)

        /**
         * Keeps the photo the camera took for [request], which an earlier
         * activity opened, until the runtime asks for it with `recover`.
         */
        fun keepLostPhoto(request: Request, taken: Boolean) {
            val path = request.photo ?: return settleLost(null)
            val file = File(path)
            // A camera app that closes without a photo leaves the file
            // empty, or doesn't make it.
            if (!taken || file.length() == 0L) {
                file.delete()
                settleLost(null)
                return
            }
            settleLost(Taken(file, request))
        }

        /**
         * Deletes the camera's photos that nothing will read, but [keep]'s
         * and the one kept for `recover`: a photo is deleted once it's read,
         * but one whose activity and process Android ended before the camera
         * closed, and the person never went back to, stays until Android
         * clears the cache. They're listed now, as the activity starts, so a
         * photo the camera takes later isn't one of them, and deleted on the
         * worker, after any photo still being read there.
         */
        fun deleteUnusedPhotos(context: Context, keep: String?) {
            val kept = synchronized(lost) { setOfNotNull(keep, fresh()?.photo, lostReading?.photo) }
            val unused = cameraFolder(context.applicationContext).listFiles()?.filter { it.path !in kept }.orEmpty()
            worker.execute { unused.forEach { it.delete() } }
        }

        /** The camera's photo in [file], which goes once it's read or replaced. */
        private class Taken(private val file: File, private val request: Request) : Lost() {
            override val photo: String = file.path

            override fun read() = prepareTaken(file, request.maxDimension, request.quality)

            override fun drop() {
                worker.execute { file.delete() }
            }
        }

        /**
         * The photo the camera app took, always re-encoded as a JPEG, as on iOS:
         * upright (camera apps store it turned, with an orientation tag), scaled
         * down to [maxDimension], and without the camera's metadata, such as
         * where it was taken.
         */
        private fun prepareTaken(file: File, maxDimension: Int?, quality: Double?): JavaOnlyMap {
            val bytes = try {
                file.readBytes()
            } catch (_: IOException) {
                return failed("The photo couldn't be read.")
            }
            val jpeg = try {
                toJpeg(bytes, maxDimension, quality ?: DEFAULT_QUALITY)
            } catch (_: OutOfMemoryError) {
                null
            } ?: return failed("The photo couldn't be decoded.")
            val name = "IMG_${SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date(file.lastModified()))}.jpg"
            return answer(jpeg, name, "image/jpeg")
        }

        private fun error(code: String, message: String) =
            JavaOnlyMap.from(mapOf("error" to code, "message" to message))
        // /angular-lynx:image-picker-camera

        /** What a re-encoded image gets when the app doesn't choose a quality. */
        private const val DEFAULT_QUALITY = 0.9

        /**
         * The formats other platforms can show, which go back as they were
         * picked unless the app asks for a smaller or re-compressed image.
         * Anything else, such as HEIC photos, is re-encoded as a JPEG.
         */
        private val PORTABLE_TYPES = setOf("image/jpeg", "image/png", "image/gif", "image/webp")

        /** One thread for decoding, so two picks can't hold two photos at once. */
        private val worker = Executors.newSingleThreadExecutor()

        /**
         * The callback's answer for the picked image: as it was picked, or
         * re-encoded as a JPEG.
         */
        private fun prepare(context: Context, uri: Uri, maxDimension: Int?, quality: Double?): JavaOnlyMap {
            val resolver = context.contentResolver
            val bytes = try {
                resolver.openInputStream(uri)?.use { it.readBytes() }
            } catch (_: IOException) {
                null
            } catch (_: SecurityException) {
                null
            } ?: return failed("The picked image couldn't be read.")
            val type = resolver.getType(uri) ?: "application/octet-stream"
            val name = displayName(context, uri) ?: "image"
            if (maxDimension == null && quality == null && type in PORTABLE_TYPES) {
                return answer(bytes, name, type)
            }
            val jpeg = try {
                toJpeg(bytes, maxDimension, quality ?: DEFAULT_QUALITY)
            } catch (_: OutOfMemoryError) {
                null
            } ?: return failed("The picked image couldn't be decoded.")
            return answer(jpeg, withExtension(name, "jpg"), "image/jpeg")
        }

        /** The file name the picker gives the image, such as `PXL_20261106.jpg`. */
        private fun displayName(context: Context, uri: Uri): String? =
            try {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
            } catch (_: RuntimeException) {
                null
            }

        private fun answer(bytes: ByteArray, name: String, type: String) =
            JavaOnlyMap.from(
                mapOf("base64" to Base64.encodeToString(bytes, Base64.NO_WRAP), "name" to name, "type" to type),
            )

        private fun failed(message: String) =
            JavaOnlyMap.from(mapOf("error" to "failed", "message" to message))

        private fun canceled() = JavaOnlyMap.from(mapOf("canceled" to true))

        /** `photo.heic` → `photo.jpg`. */
        private fun withExtension(name: String, extension: String): String {
            val dot = name.lastIndexOf('.')
            return "${if (dot > 0) name.substring(0, dot) else name}.$extension"
        }

        /**
         * The image as a JPEG: upright, whichever way the camera stored it
         * (BitmapFactory ignores it), no larger than [maxDimension] on its
         * longest side, and without the original's metadata, such as where it
         * was taken. It's decoded at the smallest power-of-two reduction that
         * still covers the target, so a 12-megapixel photo is never held in
         * memory at full size when it's scaled down.
         */
        private fun toJpeg(bytes: ByteArray, maxDimension: Int?, quality: Double): ByteArray? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            val longest = max(bounds.outWidth, bounds.outHeight)
            // Never larger than the image.
            val target = min(maxDimension ?: longest, longest)
            var sampleSize = 1
            while (longest / (sampleSize * 2) >= target) sampleSize *= 2
            val decoded = BitmapFactory.decodeByteArray(
                bytes,
                0,
                bytes.size,
                BitmapFactory.Options().apply { inSampleSize = sampleSize },
            ) ?: return null
            val scale = target.toFloat() / max(decoded.width, decoded.height)
            val matrix = Matrix().apply {
                postScale(scale, scale)
                orient(this, orientation(bytes))
            }
            val upright = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
            // A JPEG has no transparency, and would show it black.
            val opaque = if (upright.hasAlpha()) {
                Bitmap.createBitmap(upright.width, upright.height, Bitmap.Config.ARGB_8888).also {
                    Canvas(it).apply {
                        drawColor(Color.WHITE)
                        drawBitmap(upright, 0f, 0f, null)
                    }
                }
            } else {
                upright
            }
            return ByteArrayOutputStream().use { output ->
                opaque.compress(Bitmap.CompressFormat.JPEG, (quality * 100).roundToInt(), output)
                output.toByteArray()
            }
        }

        private fun orientation(bytes: ByteArray): Int =
            try {
                ExifInterface(bytes.inputStream())
                    .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            } catch (_: IOException) {
                ExifInterface.ORIENTATION_NORMAL
            }

        /** Turns [matrix] the way the camera's [orientation] tag says the image is stored. */
        private fun orient(matrix: Matrix, orientation: Int) {
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
                ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> {
                    matrix.postRotate(90f)
                    matrix.postScale(-1f, 1f)
                }
                ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
                ExifInterface.ORIENTATION_TRANSVERSE -> {
                    matrix.postRotate(-90f)
                    matrix.postScale(-1f, 1f)
                }
                ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            }
        }
    }
}
