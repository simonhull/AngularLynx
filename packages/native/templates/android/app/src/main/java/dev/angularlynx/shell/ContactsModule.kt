package dev.angularlynx.shell

import android.Manifest
import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.ContactsContract
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableMap

/**
 * The native module behind the runtime's `LynxContacts` reading the address
 * book, which calls it as `NativeModules.AngularLynxContacts` (from the
 * background thread, where NativeModules lives). MainActivity registers it
 * with its [PermissionHost] as the param. Picking is [ContactPickerModule]'s,
 * which needs no permission.
 *
 * - `permission` answers `{ permission }`: `granted`, `denied` (the person
 *   refused when this module asked) or `undetermined`, without asking.
 *   Android can't tell an app whether a permission it doesn't hold was ever
 *   asked for, so until this module has asked, it's `undetermined`. Android
 *   has no limited access to contacts.
 * - `requestPermission` asks for `READ_CONTACTS` through MainActivity's
 *   prompt, and answers `{ permission }` once the person has chosen.
 * - `getAll` takes `{ fields }` (`phones`, `emails`, `postalAddresses`),
 *   asks first if it needs to, and answers `{ permission, contacts }`, each
 *   `{ id, name, phones, emails, postalAddresses }` with its lookup key as
 *   the id and only the lists of `fields` filled, sorted by name as the
 *   contacts app sorts them; or `{ error, message }`: `permission-denied`,
 *   `busy` while another module's prompt is open, `failed`.
 *
 * Only an app whose angular.json sets `permissions.contacts` declares
 * `READ_CONTACTS` and has this module: the generator deletes it, and the
 * lines between `MainActivity.kt`'s `// angular-lynx:contacts` markers, from
 * the others.
 */
class ContactsModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val appContext: Context = context.applicationContext

    // Every field below is read and written on this one thread, which the
    // methods (called from Lynx's JavaScript thread) and the prompt's answer
    // post to, so nothing needs a lock. The reads run here too, off the UI.
    private val thread = HandlerThread(TAG).apply { start() }
    private val handler = Handler(thread.looper)

    // The activity's permission prompt runs on the UI thread.
    private val main = Handler(Looper.getMainLooper())

    // Whether the person refused when this module asked.
    private var refused = false

    private enum class Answer { GRANTED, DENIED, BUSY, CLOSED }

    // Who's waiting for the prompt this module has open, so a second call
    // joins it instead of opening another.
    private val askers = mutableListOf<(Answer) -> Unit>()

    // Set once Lynx lets the module go (a reload), so a prompt posted to the
    // UI thread before then isn't opened after: its answer would reach a
    // thread that has quit, and the prompt would hold the activity's one
    // prompt until the person answered it, keeping the next page's module
    // `busy`. Its askers are answered CLOSED by destroy().
    @Volatile private var closed = false

    override fun destroy() {
        closed = true
        handler.post {
            answerAll(Answer.CLOSED)
            thread.quitSafely()
        }
        super.destroy()
    }

    @LynxMethod
    fun permission(callback: Callback) {
        handler.post { callback.invoke(permissionAnswer()) }
    }

    @LynxMethod
    fun requestPermission(callback: Callback) {
        handler.post {
            whenAnswered { answer ->
                when (answer) {
                    Answer.CLOSED -> callback.invoke(failure(FAILED, PAGE_CLOSED))
                    Answer.BUSY -> callback.invoke(failure(BUSY, PROMPT_OPEN))
                    else -> callback.invoke(permissionAnswer())
                }
            }
        }
    }

    @LynxMethod
    fun getAll(options: ReadableMap?, callback: Callback) {
        val fields = options?.getArray("fields", null)
            ?.let { list -> (0 until list.size()).map { list.getString(it) }.toSet() }
            ?: setOf("phones", "emails")
        handler.post {
            whenAnswered { answer ->
                when (answer) {
                    Answer.CLOSED -> callback.invoke(failure(FAILED, PAGE_CLOSED))
                    Answer.BUSY -> callback.invoke(failure(BUSY, PROMPT_OPEN))
                    Answer.DENIED -> callback.invoke(
                        failure("permission-denied", "The person didn't allow the app to read their contacts."),
                    )
                    Answer.GRANTED -> callback.invoke(
                        try {
                            JavaOnlyMap().apply {
                                putString("permission", "granted")
                                putArray("contacts", readAll(fields))
                            }
                        } catch (error: RuntimeException) {
                            // A SecurityException for a permission taken back
                            // meanwhile, or the provider going away.
                            failure(FAILED, error.message ?: "The contacts couldn't be read.")
                        },
                    )
                }
            }
        }
    }

    /** Every contact, with the lists [fields] ask for. */
    private fun readAll(fields: Set<String>): JavaOnlyArray {
        val resolver = appContext.contentResolver
        val details = ContactPickerModule.readDetails(resolver, fields)
        val contacts = JavaOnlyArray()
        resolver.query(
            ContactsContract.Contacts.CONTENT_URI,
            arrayOf(
                ContactsContract.Contacts._ID,
                ContactsContract.Contacts.LOOKUP_KEY,
                ContactsContract.Contacts.DISPLAY_NAME_PRIMARY,
            ),
            null,
            null,
            // The contacts app's own order.
            "${ContactsContract.Contacts.SORT_KEY_PRIMARY} COLLATE LOCALIZED ASC",
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val found = details[cursor.getLong(0)]
                contacts.pushMap(
                    ContactPickerModule.contact(
                        id = cursor.getString(1).orEmpty(),
                        name = cursor.getString(2).orEmpty(),
                        phones = found?.phones.orEmpty(),
                        emails = found?.emails.orEmpty(),
                        postalAddresses = found?.postalAddresses.orEmpty(),
                    ),
                )
            }
        }
        return contacts
    }

    private fun granted(): Boolean = ContactPickerModule.canReadContacts(appContext)

    private fun permissionAnswer() = JavaOnlyMap().apply {
        putString(
            "permission",
            when {
                granted() -> "granted"
                refused -> "denied"
                else -> "undetermined"
            },
        )
    }

    /**
     * Calls [done] with whether the app may read the contacts, asking the
     * person first when it doesn't know: [Answer.BUSY] while another
     * module's prompt is open, which says nothing about the contacts, and
     * [Answer.CLOSED] once the page has closed.
     */
    private fun whenAnswered(done: (Answer) -> Unit) {
        if (granted()) return done(Answer.GRANTED)
        askers += done
        if (askers.size > 1) return
        val host = mParam as? PermissionHost
        main.post {
            if (closed) return@post
            val asked = try {
                host?.requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS)) {
                    handler.post { answered() }
                } ?: false
            } catch (_: IllegalStateException) {
                // The activity's launcher throws once the activity is going.
                handler.post { answerAll(Answer.CLOSED) }
                return@post
            }
            if (asked) return@post
            // No host can't ask, which is as good as refused. Another
            // module's prompt being open is only for now: the person refused
            // nothing.
            handler.post { if (host == null) answered() else answerAll(Answer.BUSY) }
        }
    }

    private fun answered() {
        val allowed = granted()
        refused = !allowed
        answerAll(if (allowed) Answer.GRANTED else Answer.DENIED)
    }

    private fun answerAll(answer: Answer) {
        val waiting = askers.toList()
        askers.clear()
        waiting.forEach { it(answer) }
    }

    private fun failure(code: String, message: String) = JavaOnlyMap().apply {
        putString("error", code)
        putString("message", message)
    }

    companion object {
        /** The name the runtime calls it by, and MainActivity registers it with. */
        const val NAME = "AngularLynxContacts"
        private const val TAG = "AngularLynxContacts"
        private const val BUSY = "busy"
        private const val FAILED = "failed"
        private const val PAGE_CLOSED = "The page closed before the person answered."
        private const val PROMPT_OPEN = "Another permission prompt is open: try again once it's answered."
    }
}
