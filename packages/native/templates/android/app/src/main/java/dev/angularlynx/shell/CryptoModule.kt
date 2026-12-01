package dev.angularlynx.shell

import android.content.Context
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.JavaOnlyArray
import java.nio.ByteBuffer
import java.security.SecureRandom

/**
 * The native module behind the runtime's `crypto.getRandomValues()`, which
 * Lynx's main thread calls as `lynx.module("AngularLynxCrypto")`,
 * synchronously, through main-thread modules: Lynx has no secure random
 * source on either thread, and `getRandomValues()` returns its bytes at
 * once, so neither the background thread's `NativeModules` nor a relay to
 * it can answer (random-values.ts in the runtime).
 *
 * `getRandomValues(byteLength)` returns that many bytes, at most 65,536 (the
 * most `getRandomValues()` fills at once), from the system's secure random
 * generator (`SecureRandom`), as 32-bit words with the byte count last
 * (wordsFromBytes in ModuleBytes.kt): Lynx's bridge carries no binary.
 *
 * Only an app whose code calls `getRandomValues()` has it: the generator
 * deletes this file, and the lines between MainActivity's
 * `// angular-lynx:secure-random` markers, from the others (`secureRandom`
 * in @blotch/angular-lynx-native's features.ts).
 */
class CryptoModule(context: Context, param: Any?) : LynxModule(context, param) {
    // On the calling thread, Lynx's engine thread: SecureRandom is
    // thread-safe, and the runtime waits for the answer.
    @LynxMethod
    fun getRandomValues(byteLength: Int): JavaOnlyArray {
        val bytes = ByteArray(byteLength.coerceIn(0, MAX_BYTES))
        secureRandom.nextBytes(bytes)
        return wordsFromBytes(ByteBuffer.wrap(bytes), bytes.size)
    }

    companion object {
        const val NAME = "AngularLynxCrypto"

        // The most bytes one call returns.
        const val MAX_BYTES = 65536

        // One generator for every call, seeded by the system.
        private val secureRandom = SecureRandom()
    }
}
