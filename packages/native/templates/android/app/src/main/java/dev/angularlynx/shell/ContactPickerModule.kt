package dev.angularlynx.shell

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredPostal
import androidx.core.content.ContextCompat
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableMap
import com.lynx.react.bridge.ReadableType
import java.util.concurrent.Executors

/**
 * The native module behind the runtime's `LynxContacts.pick()`, which calls
 * it as `NativeModules.AngularLynxContactPicker` (from the background
 * thread, where NativeModules lives). MainActivity registers it with its
 * [Host] as the param, which opens the contacts app's picker. Every app has
 * it: picking needs no permission.
 *
 * `pick` takes `{ select }` and starts `ACTION_PICK`, which calls back once
 * with `{ contact }` (`{ id, name, phones, emails, postalAddresses }`),
 * `{ canceled: true }`, or `{ error, message }` (`busy` while a picker is
 * open, `unavailable` without a contacts app, `failed`):
 *
 * - `phone` and `email` pick from `Phone.CONTENT_URI` or `Email.CONTENT_URI`,
 *   where the person picks one number or address. The contacts app grants
 *   the app that one row, so the contact comes with its name and that value.
 * - `contact` picks from `Contacts.CONTENT_URI`. The contacts app grants
 *   only the contact's own row (its name and lookup key), not the rows of
 *   its numbers and addresses: those need `READ_CONTACTS`. So the lists are
 *   filled only when the app holds it, which only an app whose angular.json
 *   sets `permissions.contacts` can declare, and are empty otherwise.
 *
 * The id is the contact's lookup key, which survives the person editing the
 * contact, as `ContactsModule.getAll` gives it.
 */
class ContactPickerModule(context: Context, param: Any?) : LynxModule(context, param) {
    /** Opens the contacts app's picker from the activity. */
    interface Host {
        /**
         * Starts [intent] for a result and calls [done] once, on the main
         * thread, with the picked row's URI, or null when the person closed
         * the picker. Returns false, without starting it, while a picker is
         * already open. Throws `ActivityNotFoundException` when no app takes
         * the intent. Must be called on the main thread.
         */
        fun pickContact(intent: Intent, done: (Uri?) -> Unit): Boolean
    }

    private val host = param as Host
    private val appContext: Context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())

    @LynxMethod
    fun pick(options: ReadableMap?, callback: Callback) {
        val select = options?.takeIf { it.hasKey("select") && it.getType("select") == ReadableType.String }
            ?.getString("select") ?: "contact"
        val from = when (select) {
            "phone" -> Phone.CONTENT_URI
            "email" -> Email.CONTENT_URI
            else -> ContactsContract.Contacts.CONTENT_URI
        }
        val intent = Intent(Intent.ACTION_PICK, from)
        // Lynx calls modules off the main thread, and activities start from it.
        main.post {
            try {
                val opened = host.pickContact(intent) { uri ->
                    if (uri == null) {
                        callback.invoke(JavaOnlyMap().apply { putBoolean("canceled", true) })
                        return@pickContact
                    }
                    // A query is disk work: off the main thread.
                    reads.execute {
                        val answer = try {
                            describePicked(uri, select)?.let { JavaOnlyMap().apply { putMap("contact", it) } }
                                ?: failure("failed", "The picked contact couldn't be read.")
                        } catch (error: RuntimeException) {
                            // A SecurityException from a contacts app that
                            // granted nothing, or a provider that went away.
                            failure("failed", error.message ?: "The picked contact couldn't be read.")
                        }
                        callback.invoke(answer)
                    }
                }
                if (!opened) callback.invoke(failure("busy", "The contact picker is already open."))
            } catch (_: ActivityNotFoundException) {
                callback.invoke(failure("unavailable", "There's no contacts app on this phone to pick from."))
            } catch (_: IllegalStateException) {
                // The activity's launcher throws once the activity is going.
                callback.invoke(failure("failed", "The page closed before the picker opened."))
            }
        }
    }

    /** The row [uri] the picker granted, as the runtime takes a contact. */
    private fun describePicked(uri: Uri, select: String): JavaOnlyMap? {
        // Another app can answer ACTION_PICK. Only a row of the contacts
        // provider is a picked contact: anything else isn't queried, so an
        // app holding READ_CONTACTS doesn't read another provider for it.
        if (uri.authority != ContactsContract.AUTHORITY) return null
        val resolver = appContext.contentResolver
        if (select == "phone" || select == "email") {
            val column = if (select == "phone") Phone.NUMBER else Email.ADDRESS
            return resolver.query(
                uri,
                arrayOf(column, ContactsContract.Data.LOOKUP_KEY, ContactsContract.Data.DISPLAY_NAME_PRIMARY),
                null,
                null,
                null,
            )?.use { cursor ->
                if (!cursor.moveToFirst()) return null
                val value = cursor.getString(0).orEmpty()
                contact(
                    id = cursor.getString(1).orEmpty(),
                    name = cursor.getString(2).orEmpty(),
                    phones = if (select == "phone" && value.isNotEmpty()) listOf(value) else emptyList(),
                    emails = if (select == "email" && value.isNotEmpty()) listOf(value) else emptyList(),
                )
            }
        }
        val (contactId, key, name) = resolver.query(
            uri,
            arrayOf(
                ContactsContract.Contacts._ID,
                ContactsContract.Contacts.LOOKUP_KEY,
                ContactsContract.Contacts.DISPLAY_NAME_PRIMARY,
            ),
            null,
            null,
            null,
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return null
            Triple(cursor.getLong(0), cursor.getString(1).orEmpty(), cursor.getString(2).orEmpty())
        } ?: return null
        val details = if (canReadContacts(appContext)) {
            readDetails(resolver, setOf("phones", "emails", "postalAddresses"), contactId)[contactId]
        } else {
            null
        }
        return contact(
            id = key,
            name = name,
            phones = details?.phones.orEmpty(),
            emails = details?.emails.orEmpty(),
            postalAddresses = details?.postalAddresses.orEmpty(),
        )
    }

    private fun failure(code: String, message: String) = JavaOnlyMap().apply {
        putString("error", code)
        putString("message", message)
    }

    /** A contact's numbers and addresses, as [readDetails] finds them. */
    class Details {
        val phones = mutableListOf<String>()
        val emails = mutableListOf<String>()
        val postalAddresses = mutableListOf<String>()
    }

    companion object {
        /** The name the runtime calls it by, and MainActivity registers it with. */
        const val NAME = "AngularLynxContactPicker"

        /** Runs the queries, one at a time, off Lynx's and the UI's threads. */
        private val reads = Executors.newSingleThreadExecutor()

        /** Whether the app holds READ_CONTACTS, which reads a contact's rows. */
        fun canReadContacts(context: Context): Boolean =
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) ==
                PackageManager.PERMISSION_GRANTED

        /**
         * The numbers and addresses [fields] ask for, by contact id: of
         * [contactId] alone, or of every contact when it's null. Needs
         * `READ_CONTACTS`. Reads each kind in one query of the Data table.
         */
        fun readDetails(resolver: ContentResolver, fields: Set<String>, contactId: Long? = null): Map<Long, Details> {
            val details = HashMap<Long, Details>()
            fun read(uri: Uri, column: String, into: (Details) -> MutableList<String>) {
                resolver.query(
                    uri,
                    arrayOf(ContactsContract.Data.CONTACT_ID, column),
                    contactId?.let { "${ContactsContract.Data.CONTACT_ID} = ?" },
                    contactId?.let { arrayOf(it.toString()) },
                    // The primary one first, as the contacts app lists them.
                    "${ContactsContract.Data.IS_SUPER_PRIMARY} DESC, ${ContactsContract.Data.IS_PRIMARY} DESC",
                )?.use { cursor ->
                    while (cursor.moveToNext()) {
                        val value = cursor.getString(1)
                        if (value.isNullOrEmpty()) continue
                        into(details.getOrPut(cursor.getLong(0)) { Details() }) += value
                    }
                }
            }
            if ("phones" in fields) read(Phone.CONTENT_URI, Phone.NUMBER) { it.phones }
            if ("emails" in fields) read(Email.CONTENT_URI, Email.ADDRESS) { it.emails }
            if ("postalAddresses" in fields) {
                read(StructuredPostal.CONTENT_URI, StructuredPostal.FORMATTED_ADDRESS) { it.postalAddresses }
            }
            return details
        }

        /** A contact as the runtime takes it. */
        fun contact(
            id: String,
            name: String,
            phones: List<String> = emptyList(),
            emails: List<String> = emptyList(),
            postalAddresses: List<String> = emptyList(),
        ) = JavaOnlyMap().apply {
            putString("id", id)
            putString("name", name)
            putArray("phones", JavaOnlyArray().apply { phones.forEach { pushString(it) } })
            putArray("emails", JavaOnlyArray().apply { emails.forEach { pushString(it) } })
            putArray("postalAddresses", JavaOnlyArray().apply { postalAddresses.forEach { pushString(it) } })
        }
    }
}
