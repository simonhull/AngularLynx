package dev.angularlynx.shell

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableMap
import com.lynx.react.bridge.ReadableType
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Executors

/**
 * The native module behind the runtime's `LynxFilePicker`, which calls it as
 * `NativeModules.AngularLynxFilePicker` (from the background thread, where
 * NativeModules lives).
 *
 * Lynx has no `<input type="file">` and no downloads. The activity opens the
 * system's document picker (`ACTION_OPEN_DOCUMENT`) and its save screen
 * (`ACTION_CREATE_DOCUMENT`) instead: Downloads, Drive and the other apps'
 * document providers. Neither needs a permission, since the app reads or
 * writes only the document the person chose.
 *
 * The bytes go back and forth as base64, since the module's callback and the
 * runtime's relay to the main thread carry only what JSON can.
 *
 * Android may end the activity while the picker or the save screen is in
 * front, when it needs the memory or with "Don't keep activities", and the
 * LynxView and the JavaScript that called `pick` or `save` end with it. The
 * activity keeps what was asked in its saved state ([Request]). The
 * documents picked for a lost `pick` wait here ([keepLost]) until the new
 * runtime asks for them with `recover`, which only Android's module has, and
 * are only read then. A lost `save`
 * still writes its file: its bytes wait on disk while the save screen is
 * open, since the runtime that held them may be gone when it closes.
 *
 * The generator leaves this file, and the lines in MainActivity that launch
 * the pickers and register it, out of an app whose angular.json doesn't set
 * `filePicker`.
 */
class FilePickerModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as Host
    private val main = Handler(Looper.getMainLooper())

    // How this module's runtime asks for what was lost ([recover]).
    private val asker = lost.Asker()

    interface Host {
        /**
         * Starts [intent] for its result, and calls [done] once with the
         * result code and data. Returns false, without starting it, while
         * another is open. The activity keeps [request] while it's open,
         * for a result that reaches it after it's recreated.
         */
        fun startDocumentActivity(intent: Intent, request: Request, done: (Int, Intent?) -> Unit): Boolean
    }

    /**
     * Opens the document picker and calls back once with `{ files: [{ base64,
     * name, type }] }`, `{ canceled: true }` when the person closes it, or
     * `{ error: "too-large" | "failed", message }`, as the iOS module does.
     */
    @LynxMethod
    fun pick(options: ReadableMap, callback: Callback) {
        val mimeTypes = mimeTypes(options)
        val multiple = options.hasKey("multiple") && options.getBoolean("multiple")
        // JavaScript numbers can arrive as either, so it's read as a double.
        val maxBytes = if (options.hasKey("maxBytes")) options.getDouble("maxBytes").toLong() else Long.MAX_VALUE
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            // Only documents the app can open as a stream of bytes.
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeTypes.singleOrNull() ?: "*/*"
            if (mimeTypes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        }
        start(intent, Request.Pick(maxBytes), callback) { resultCode, data ->
            finishPick(mContext, resultCode, data, maxBytes) { callback.invoke(it) }
        }
    }

    /**
     * Calls back once with the files picked for a `pick` whose runtime ended
     * with the activity Android recreated ([keepLost]): the same answers as
     * `pick`, or `{ canceled: true }` when there are none. When the
     * recreated activity is still waiting for that result, it calls back
     * once the result has come. The documents are read then.
     */
    @LynxMethod
    fun recover(callback: Callback) {
        asker.take { callback.invoke(it) }
    }

    // The runtime that called recover has ended: an answer still on its way
    // goes to the next one's.
    override fun destroy() {
        asker.end()
        super.destroy()
    }

    /**
     * Lets the person choose where to save `{ base64, name, type }`, writes it
     * there, and calls back once with `{ saved: true }`, `{ saved: false }`
     * when they close the screen, or `{ error: "failed", message }`.
     */
    @LynxMethod
    fun save(file: ReadableMap, callback: Callback) {
        val base64 = file.optString("base64")
        val bytes = try {
            base64?.let { Base64.decode(it, Base64.DEFAULT) }
        } catch (_: IllegalArgumentException) {
            null
        }
        if (bytes == null) {
            callback.invoke(failed("The file to save had no bytes."))
            return
        }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = file.optString("type") ?: "application/octet-stream"
            putExtra(Intent.EXTRA_TITLE, file.optString("name") ?: "file")
        }
        val app = mContext.applicationContext
        // The bytes wait on disk while the save screen is open: Android may
        // end the activity meanwhile, and this runtime with it, and the
        // recreated activity writes them from there. Off the main thread,
        // as a file can be large.
        worker.execute {
            val notKept = { callback.invoke(failed("The file couldn't be kept while the save screen is open.")) }
            val pending = try {
                val folder = saveFolder(app).apply { mkdirs() }
                // A name of its own, so a second save can't write over the
                // first's bytes while its screen is open.
                File.createTempFile("save", null, folder)
            } catch (_: IOException) {
                notKept()
                return@execute
            }
            try {
                pending.writeBytes(bytes)
            } catch (_: IOException) {
                pending.delete()
                notKept()
                return@execute
            }
            start(intent, Request.Save(pending.path), callback, notOpened = { worker.execute { pending.delete() } }) { resultCode, data ->
                finishSave(app, pending, resultCode, data) { callback.invoke(it) }
            }
        }
    }

    /**
     * Starts [intent] from the activity, on the main thread: Lynx calls
     * modules off it. Calls [notOpened] when it couldn't start.
     */
    private fun start(
        intent: Intent,
        request: Request,
        callback: Callback,
        notOpened: () -> Unit = {},
        done: (Int, Intent?) -> Unit,
    ) {
        main.post {
            val opened = try {
                host.startDocumentActivity(intent, request, done)
            } catch (_: android.content.ActivityNotFoundException) {
                notOpened()
                callback.invoke(failed("This phone has no document picker."))
                return@post
            }
            if (opened) {
                // The person is choosing again, so what an older request
                // left goes.
                lost.forget()
            } else {
                notOpened()
                callback.invoke(failed("A picker is already open."))
            }
        }
    }

    /**
     * The MIME types for `LynxFilePicker`'s `types`, which are given as an
     * `<input type="file">`'s `accept`: MIME types, a family such as
     * image's (`image/` and a star: written out, it would open a comment
     * inside this one, since Kotlin nests them), or extensions such as
     * `.docx`, which Android's picker
     * doesn't take, so they're looked up. Any document when none is given or
     * known.
     */
    private fun mimeTypes(options: ReadableMap): List<String> {
        if (!options.hasKey("types") || options.getType("types") != ReadableType.Array) return emptyList()
        val types = options.getArray("types")
        return (0 until types.size()).mapNotNull { index ->
            val type = types.getString(index)
            if (type.startsWith(".")) {
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1).lowercase())
            } else {
                type
            }
        }.distinct()
    }

    private fun ReadableMap.optString(key: String): String? =
        if (hasKey(key) && getType(key) == ReadableType.String) getString(key) else null

    /**
     * What the app asked an open document picker or save screen for:
     * MainActivity keeps it in its saved state while either is open, so a
     * result that reaches the activity after Android recreated it is still
     * read as the app asked, or the file still written.
     */
    sealed class Request {
        /** A `pick`, with the most bytes the runtime can carry. */
        class Pick(val maxBytes: Long) : Request()

        /** A `save`, whose bytes wait in the file at [path]. */
        class Save(val path: String) : Request()

        /** Puts it in the activity's saved [state], for [restore]. */
        fun save(state: Bundle) {
            state.putBundle(
                STATE_KEY,
                Bundle().apply {
                    when (this@Request) {
                        is Pick -> putLong(MAX_BYTES, maxBytes)
                        is Save -> putString(PATH, path)
                    }
                },
            )
        }

        companion object {
            private const val STATE_KEY = "angularLynxFilePicker"
            private const val MAX_BYTES = "maxBytes"
            private const val PATH = "path"

            /** The request [save] put in the activity's saved [state], if any. */
            fun restore(state: Bundle?): Request? {
                val saved = state?.getBundle(STATE_KEY) ?: return null
                saved.getString(PATH)?.let { return Save(it) }
                return Pick(saved.getLong(MAX_BYTES, Long.MAX_VALUE))
            }
        }
    }

    companion object {
        const val NAME = "AngularLynxFilePicker"

        /** One thread for reading and writing, so two documents aren't held at once. */
        private val worker = Executors.newSingleThreadExecutor()

        /** Where a `save`'s bytes wait while the save screen is open. */
        private const val SAVE_FOLDER = "angular-lynx-save"

        /**
         * The documents picked for a request an activity Android has since
         * recreated opened, kept for the new runtime's `recover`.
         */
        private val lost = LostResult(::canceled, worker)

        // In files, not the cache: Android may clear the cache while the
        // save screen is open, and the bytes are the only copy.
        private fun saveFolder(context: Context) = File(context.noBackupFilesDir, SAVE_FOLDER)

        /**
         * Called by an activity that restored a [Request] from its saved
         * state, before its LynxView starts: Android hands it the result
         * soon, and `recover` waits for it until then.
         */
        fun expectLost() = lost.expect()

        /**
         * Drops what an older request left, which no runtime asked for, so a
         * later `recover` can't get it. Called by an activity that isn't the
         * one Android recreated for that request: one that starts afresh, or
         * one that's finishing, which nothing replaces.
         */
        fun forgetLost() = lost.forget()

        /**
         * Finishes [request], which an earlier activity opened, with the
         * result that reached this one. Only the URIs of the documents
         * picked are kept until the runtime asks for them with `recover`,
         * and they're read then: this activity holds the grant to read them
         * while it lives, as the runtime does. A save's file is written now,
         * since the person chose where; it leaves nothing to recover.
         */
        fun keepLost(context: Context, request: Request, resultCode: Int, data: Intent?) {
            val app = context.applicationContext
            when (request) {
                is Request.Pick -> {
                    val uris = if (resultCode == Activity.RESULT_OK) picked(data) else emptyList()
                    lost.settle(if (uris.isEmpty()) null else Picked(app, uris, request.maxBytes))
                }
                is Request.Save -> {
                    lost.settle(null)
                    finishSave(app, File(request.path), resultCode, data) {}
                }
            }
        }

        /** The documents picked for a lost `pick`, read with this activity's grant. */
        private class Picked(
            private val app: Context,
            private val uris: List<Uri>,
            private val maxBytes: Long,
        ) : LostResult.Lost() {
            override fun read() = readDocuments(app, uris, maxBytes)
        }

        /**
         * Called by a recreated activity that ends before the result of the
         * [request] it restored came, so `recover` stops waiting for it.
         * Until then it waits as the lost call would have: Android hands the
         * result to the activity that opened the picker or the save screen
         * whenever it closes or ends. When it's [finishing], nothing will
         * hand it the result, and a save's bytes are no use to anyone;
         * otherwise the activity Android recreates in its place restores
         * the request, and expects the result and keeps a save's bytes,
         * itself.
         */
        fun lostLeft(request: Request, finishing: Boolean) {
            if (finishing && request is Request.Save) worker.execute { File(request.path).delete() }
            lost.settle(null)
        }

        /**
         * Deletes the saves' files that nothing will write, but [keep]'s: one
         * is deleted once it's written, but one whose activity and process
         * Android ended before the save screen closed, and the person never
         * went back to, would stay. The files are listed now, before this
         * activity's runtime can start a save, and deleted on the worker,
         * after any still being written there.
         */
        fun deleteUnusedSaves(context: Context, keep: String?) {
            val unused = saveFolder(context.applicationContext).listFiles()?.filter { it.path != keep }.orEmpty()
            if (unused.isNotEmpty()) worker.execute { unused.forEach { it.delete() } }
        }

        /**
         * Answers [done] for the document picker's result: the files picked,
         * or `{ canceled: true }` when the person closed it.
         */
        private fun finishPick(
            context: Context,
            resultCode: Int,
            data: Intent?,
            maxBytes: Long,
            done: (JavaOnlyMap) -> Unit,
        ) {
            val uris = if (resultCode == Activity.RESULT_OK) picked(data) else emptyList()
            if (uris.isEmpty()) {
                done(canceled())
            } else {
                // Reading a large document takes a moment: off the main thread.
                worker.execute { done(readDocuments(context, uris, maxBytes)) }
            }
        }

        /**
         * Writes the bytes waiting in [pending] to the document the save
         * screen created, and answers [done] with `{ saved }`. The file
         * goes once it's written, or when the person closed the screen.
         */
        private fun finishSave(
            context: Context,
            pending: File,
            resultCode: Int,
            data: Intent?,
            done: (JavaOnlyMap) -> Unit,
        ) {
            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                worker.execute { pending.delete() }
                done(JavaOnlyMap.from(mapOf("saved" to false)))
                return
            }
            worker.execute {
                try {
                    done(write(context, uri, pending))
                } finally {
                    pending.delete()
                }
            }
        }

        /** The documents picked: one in the data, or several in its ClipData. */
        private fun picked(data: Intent?): List<Uri> {
            val clip = data?.clipData
            if (clip != null) return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
            return listOfNotNull(data?.data)
        }

        /**
         * The callback's answer for the picked documents: their bytes, names and
         * types, or too-large when they hold more than the runtime can carry,
         * checked from the sizes their providers give before anything is read,
         * and again as each is read.
         */
        private fun readDocuments(context: Context, uris: List<Uri>, maxBytes: Long): JavaOnlyMap {
            val resolver = context.contentResolver
            val documents = uris.map { uri -> Triple(uri, displayName(context, uri) ?: "file", size(context, uri)) }
            if (documents.sumOf { it.third ?: 0L } > maxBytes) return tooLarge()
            val files = JavaOnlyArray()
            var remaining = maxBytes
            for ((uri, name, _) in documents) {
                val bytes = try {
                    resolver.openInputStream(uri)?.use { readAtMost(it, remaining) }
                } catch (_: IOException) {
                    null
                } catch (_: SecurityException) {
                    null
                } ?: return failed("$name couldn't be read.")
                // A provider needn't say a document's size, so the check above
                // can pass one of any size: the read stops past what's left of
                // the limit instead of holding the whole document first.
                if (bytes.size > remaining) return tooLarge()
                remaining -= bytes.size
                files.pushMap(
                    JavaOnlyMap.from(
                        mapOf(
                            "base64" to Base64.encodeToString(bytes, Base64.NO_WRAP),
                            "name" to name,
                            "type" to (resolver.getType(uri) ?: "application/octet-stream"),
                        ),
                    ),
                )
            }
            return JavaOnlyMap.from(mapOf("files" to files))
        }

        /**
         * The stream's bytes, up to [limit] and one more: a result longer than
         * [limit] says the document is over it, without reading the rest.
         */
        private fun readAtMost(input: InputStream, limit: Long): ByteArray {
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (output.size() <= limit) {
                // Written so a limit of Long.MAX_VALUE can't overflow.
                val left = limit - output.size()
                val wanted = if (left >= buffer.size) buffer.size else (left + 1).toInt()
                val read = input.read(buffer, 0, wanted)
                if (read < 0) break
                output.write(buffer, 0, read)
            }
            return output.toByteArray()
        }

        private fun tooLarge() =
            JavaOnlyMap.from(mapOf("error" to "too-large", "message" to "The files picked are too large."))

        /** Copies the bytes waiting in [pending] into the document at [uri]. */
        private fun write(context: Context, uri: Uri, pending: File): JavaOnlyMap =
            try {
                // "wt" truncates a document the person chose to replace. A
                // provider that can't open it gives no stream.
                val stream = context.contentResolver.openOutputStream(uri, "wt")
                if (stream == null) {
                    failed("The file couldn't be written.")
                } else {
                    stream.use { output -> pending.inputStream().use { it.copyTo(output) } }
                    JavaOnlyMap.from(mapOf("saved" to true))
                }
            } catch (error: IOException) {
                failed(error.message ?: "The file couldn't be written.")
            } catch (error: SecurityException) {
                failed(error.message ?: "The file couldn't be written.")
            }

        /** The document's name, such as `receipt.pdf`. */
        private fun displayName(context: Context, uri: Uri): String? =
            column(context, uri, OpenableColumns.DISPLAY_NAME) { getString(it) }

        /** The document's size, or null when its provider doesn't say. */
        private fun size(context: Context, uri: Uri): Long? =
            column(context, uri, OpenableColumns.SIZE) { if (isNull(it)) null else getLong(it) }

        private fun <T> column(context: Context, uri: Uri, name: String, value: android.database.Cursor.(Int) -> T?): T? =
            try {
                context.contentResolver.query(uri, arrayOf(name), null, null, null)
                    ?.use { cursor -> if (cursor.moveToFirst()) cursor.value(0) else null }
            } catch (_: RuntimeException) {
                null
            }

        private fun failed(message: String) =
            JavaOnlyMap.from(mapOf("error" to "failed", "message" to message))

        private fun canceled() = JavaOnlyMap.from(mapOf("canceled" to true))
    }
}
