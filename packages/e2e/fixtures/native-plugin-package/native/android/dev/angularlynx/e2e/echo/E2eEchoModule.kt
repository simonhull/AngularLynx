package dev.angularlynx.e2e.echo

import android.content.Context
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule

/**
 * `E2eEcho`, the module of the E2E tests' plugin package: it answers with
 * what it's given, so a test sees a package's module registered and called.
 * The shell passes its activity as the param, which this module doesn't
 * need.
 */
class E2eEchoModule(context: Context, param: Any?) : LynxModule(context, param) {
    /** Answers at once: the return value is the call's result. */
    @LynxMethod
    fun echo(text: String): String = "e2e-native-plugin echoes $text"
}
