package dev.angularlynx.shell

import android.os.SystemClock
import com.lynx.react.bridge.JavaOnlyMap

/**
 * The answer to a request whose runtime ended before it came back, kept for
 * the new runtime's `recover`: the file picker's and the calendar's.
 *
 * Android may end the activity while another app's screen is in front (the
 * document picker, its save screen or the calendar app's editor), when it
 * needs the memory or with "Don't keep activities". The LynxView and the
 * JavaScript waiting for the answer end with it. The activity keeps what was
 * asked in its saved state, with an id of its own, and the recreated one
 * hands the result that reaches it here. A module, like the LynxView, lasts
 * only as long as its activity, so each module keeps its [LostResult] in its
 * companion.
 *
 * - **Only the newest request counts.** [expect] names the request whose
 *   result is on its way, and drops an answer kept for an older one; a
 *   result for any other request is ignored.
 * - **A waiting `recover` belongs to its module.** The module calls [forget]
 *   when Lynx destroys it, so a runtime that ended while it waited can't
 *   take the answer from the one that replaced it.
 * - **The answer is made when it's asked for.** What's kept is how to make
 *   it, such as the documents' URIs, so an app that never calls `recover`
 *   doesn't pay for reading them. A kept answer nobody asks for within
 *   [KEPT_FOR_MS] is dropped.
 *
 * [none] is the module's answer when nothing was lost, such as
 * `{ canceled: true }`, the same as the lost call's when the person closed
 * the screen without choosing.
 */
class LostResult(private val none: () -> JavaOnlyMap) {
    /** Makes the answer and calls back with it, once. */
    fun interface Answer {
        fun make(done: (JavaOnlyMap) -> Unit)
    }

    private class Waiter(val owner: Any, val done: (JavaOnlyMap) -> Unit)

    private class Kept(val answer: Answer, val at: Long)

    // All three are guarded by this.
    /** The id of the request whose result is on its way, if any. */
    private var pending: String? = null
    private var kept: Kept? = null
    private val waiting = mutableListOf<Waiter>()

    /**
     * Called by an activity that restored [request] from its saved state,
     * before its LynxView starts: Android hands it the result soon, and
     * [take] waits for it until then. An answer kept for an earlier request
     * is dropped: this one is newer.
     */
    fun expect(request: String) {
        synchronized(this) {
            pending = request
            kept = null
        }
    }

    /**
     * Hands [answer], the result of [request], to the `recover` waiting for
     * it, or keeps it for the next one. Only one gets it: as the lost call's,
     * it's answered once. Ignored unless [request] is the one [expect] named.
     */
    fun settle(request: String, answer: Answer) {
        val callbacks = synchronized(this) {
            if (request != pending) return
            pending = null
            val callbacks = waiting.toList()
            waiting.clear()
            if (callbacks.isEmpty()) kept = Kept(answer, SystemClock.elapsedRealtime())
            callbacks
        }
        callbacks.firstOrNull()?.let { answer.make(it.done) }
        callbacks.drop(1).forEach { it.done(none()) }
    }

    /**
     * Called by a recreated activity that became the top activity without
     * the result of [request]: none is coming.
     */
    fun settleNone(request: String) = settle(request) { it(none()) }

    /**
     * Calls [done] with what [settle] kept, or once it has come. [owner] is
     * the module asking, which calls [forget] when Lynx destroys it.
     */
    fun take(owner: Any, done: (JavaOnlyMap) -> Unit) {
        val answer = synchronized(this) {
            val answer = kept?.takeIf { SystemClock.elapsedRealtime() - it.at < KEPT_FOR_MS }?.answer
            kept = null
            if (answer == null && pending != null) {
                waiting.add(Waiter(owner, done))
                return
            }
            answer
        }
        if (answer != null) answer.make(done) else done(none())
    }

    /** Drops the `recover`s [owner] is waiting with: its runtime has ended. */
    fun forget(owner: Any) {
        synchronized(this) { waiting.removeAll { it.owner === owner } }
    }

    companion object {
        /**
         * How long an answer nobody has asked for is kept: long enough for
         * the app to start again and call `recover`.
         */
        const val KEPT_FOR_MS = 5 * 60 * 1000L
    }
}
