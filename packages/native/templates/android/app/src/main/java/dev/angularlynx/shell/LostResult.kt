package dev.angularlynx.shell

import android.os.SystemClock
import com.lynx.react.bridge.JavaOnlyMap
import java.util.concurrent.Executor

/**
 * The answer to a request whose runtime ended before it came back, kept for
 * the new runtime's `recover`: the file picker's and the calendar's. It works
 * as ImagePickerModule's own does for photos.
 *
 * Android may end the activity while another app's screen is in front (the
 * document picker, its save screen or the calendar app's editor), when it
 * needs the memory or with "Don't keep activities". The LynxView and the
 * JavaScript waiting for the answer end with it. The activity keeps what was
 * asked in its saved state, and the recreated one hands the result that
 * reaches it here. A module, like the LynxView, lasts only as long as its
 * activity, so each module keeps its [LostResult] in its companion.
 *
 * - **One owner.** What's kept, and which `recover`s wait for it, are read
 *   and changed only on [owner], which runs one task at a time in the order
 *   they came, so an answer being read can't be overtaken by a newer request
 *   or result: those wait until it's done.
 * - **The newest request or result replaces what was kept.** [expect] and
 *   [forget], as the module opens its screen again, drop what an older
 *   request left that no runtime asked for, and [settle] replaces anything
 *   kept before.
 * - **Only the recreated activity's runtime gets it.** [forget] also drops
 *   it when the activity it reached finishes and when an activity starts
 *   afresh, so a later launch in the same process can't recover it.
 * - **A waiting `recover` belongs to its runtime.** Each module asks through
 *   its own [Asker], which it ends when Lynx destroys it. The answer goes to
 *   the first runtime still running, checked and answered under its
 *   [Asker], so one that ended can't take it from the one that replaced it;
 *   when every one that asked has ended, it's kept for the next.
 * - **The answer is read when it's asked for.** What's kept is a [Lost], as
 *   little as it takes to read it, such as the documents' URIs, so an app
 *   that never calls `recover` doesn't read them. It's handed over only to a
 *   `recover` that asked within [LOST_FOR_MS] of its coming, however long
 *   that one then waited its turn on [owner].
 *
 * [none] is the module's answer when nothing was lost, such as
 * `{ canceled: true }`, the same as the lost call's when the person closed
 * the screen without choosing. A [Lost] is read on [owner].
 */
class LostResult(private val none: () -> JavaOnlyMap, private val owner: Executor) {
    /**
     * A result kept for `recover`: as little as it takes to read it, which
     * happens only when it's asked for.
     */
    abstract class Lost {
        /** When it was kept, for [LOST_FOR_MS]. */
        val at = SystemClock.elapsedRealtime()

        /** Reads it, as the lost call would have. On the owner. */
        abstract fun read(): JavaOnlyMap

        /** Lets it go, once it's been answered or replaced. On the owner. */
        open fun drop() {}
    }

    /**
     * How one module, and so one runtime, asks for what was lost. The module
     * calls [end] when Lynx destroys it.
     */
    inner class Asker {
        // Set, under the Asker, once the runtime has ended.
        @Volatile
        internal var ended = false
            private set

        /**
         * Calls [done] once with what [settle] kept, or `none` when there's
         * nothing, waiting while the recreated activity still expects its
         * result. Never, once [end] has been called.
         */
        fun take(done: (JavaOnlyMap) -> Unit) {
            // Made here, so it's timed when the runtime asked.
            val waiter = Waiter(this, done)
            owner.execute {
                waiting.addLast(waiter)
                handOver()
            }
        }

        /**
         * Stops this runtime's `recover` waiting: it has ended, and the
         * answer goes to the next runtime that asks instead.
         */
        fun end() {
            synchronized(this) { ended = true }
            owner.execute { waiting.removeAll { it.asker === this } }
        }
    }

    /** Whose `recover` is waiting: its [asker], the module of its runtime. */
    private class Waiter(val asker: LostResult.Asker, private val done: (JavaOnlyMap) -> Unit) {
        /** When the runtime asked, for [LOST_FOR_MS]. */
        val asked = SystemClock.elapsedRealtime()

        /**
         * Calls back with [answer] unless the runtime has ended, and returns
         * whether it did. Under the [asker], so its `end` can't come between
         * the check and the answer.
         */
        fun answer(answer: JavaOnlyMap): Boolean =
            synchronized(asker) {
                if (asker.ended) return false
                done(answer)
                true
            }
    }

    // All of these are read and changed only on the owner.
    /**
     * The recreated activity is waiting for its result, so `recover` waits
     * for it too, rather than answer that there's none.
     */
    private var expected = false
    private var kept: Lost? = null
    private val waiting = ArrayDeque<Waiter>()

    /**
     * Called by an activity that restored a request from its saved state,
     * before its LynxView starts: Android hands it the result when the
     * other app's screen closes, and `recover` waits for it until then. What an older request left, which
     * no runtime asked for, is dropped: the person has asked again since.
     */
    fun expect() =
        owner.execute {
            expected = true
            replace(null)
        }

    /**
     * Drops what an older request left, which no runtime asked for, so a
     * later `recover` can't get it. Called as the module opens its screen
     * for a new request, and for an activity that isn't the one Android
     * recreated for that request: one that starts afresh, or one that's
     * finishing, which nothing replaces.
     */
    fun forget() = owner.execute { replace(null) }

    /**
     * Keeps [found], or nothing when the screen closed without a result or
     * none came, in place of anything kept before, and hands it to a
     * `recover` waiting for it. Called on the main thread, as the result
     * reaches the activity, so a later result can't overtake it.
     */
    fun settle(found: Lost?) =
        owner.execute {
            expected = false
            replace(found)
            handOver()
        }

    /** Lets go of what was kept, for [found]. On the owner. */
    private fun replace(found: Lost?) {
        kept?.drop()
        kept = found
    }

    /**
     * Answers the waiting `recover`s once the result is in, on the owner:
     * the first that asked within [LOST_FOR_MS] of it and whose runtime is
     * still running gets it, read then, and only then the others `none`, as
     * the lost call's is answered once. When every runtime that asked in
     * time has ended by the time it's read, it's kept for the next
     * `recover`; when none asked in time, it's let go.
     */
    private fun handOver() {
        if (expected) return
        waiting.removeAll { it.asker.ended }
        val found = kept
        if (found != null && waiting.isNotEmpty()) {
            val inTime = waiting.filter { it.asked - found.at < LOST_FOR_MS }
            if (inTime.isEmpty()) {
                replace(null)
            } else {
                val answer = found.read()
                val taker = inTime.firstOrNull { it.answer(answer) }
                if (taker != null) {
                    waiting.remove(taker)
                    replace(null)
                }
            }
        }
        waiting.forEach { it.answer(none()) }
        waiting.clear()
    }

    companion object {
        /**
         * How long a result nobody has asked for can still be handed over,
         * as long as ImagePickerModule keeps a photo. The runtime that
         * started with the recreated activity asks for it as it starts, so a
         * later `recover` is for something else, and mustn't get an old
         * answer.
         */
        const val LOST_FOR_MS = 60_000L
    }
}
