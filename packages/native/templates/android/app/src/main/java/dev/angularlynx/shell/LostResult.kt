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
 * - **The newest result replaces what was kept.** [expect] drops what an
 *   older request left that no runtime asked for, and [settle] replaces
 *   anything kept before.
 * - **A waiting `recover` belongs to its runtime.** Each module asks through
 *   its own [Asker], which it ends when Lynx destroys it, so a runtime that
 *   ended while it waited can't take the answer from the one that replaced
 *   it. A `recover` that asks while the answer is read waits for the read,
 *   and when the runtime it was read for has ended by then, the answer goes
 *   to that `recover`, or is kept for the next, unless a newer request or
 *   result has replaced it.
 * - **The answer is read when it's asked for.** What's kept is a [Lost], as
 *   little as it takes to read it, such as the documents' URIs, so an app
 *   that never calls `recover` doesn't read them. One nobody asks for within
 *   [LOST_FOR_MS] is dropped.
 *
 * [none] is the module's answer when nothing was lost, such as
 * `{ canceled: true }`, the same as the lost call's when the person closed
 * the screen without choosing. A [Lost] is read on [worker].
 */
class LostResult(private val none: () -> JavaOnlyMap, private val worker: Executor) {
    /**
     * A result kept for `recover`: as little as it takes to read it, which
     * happens only when it's asked for.
     */
    abstract class Lost {
        /** When it was kept, for [LOST_FOR_MS]. */
        val at = SystemClock.elapsedRealtime()

        /** Reads it, as the lost call would have. On the worker. */
        abstract fun read(): JavaOnlyMap

        /** Lets it go, once it's been answered or replaced. */
        open fun drop() {}
    }

    /**
     * How one module, and so one runtime, asks for what was lost. The module
     * calls [end] when Lynx destroys it.
     */
    inner class Asker {
        // Set, under the LostResult, once the runtime has ended.
        private var ended = false

        /**
         * Calls [done] once with what [settle] kept, or `none` when there's
         * nothing, waiting while the recreated activity still expects its
         * result. Never, once [end] has been called.
         */
        fun take(done: (JavaOnlyMap) -> Unit) {
            synchronized(this@LostResult) {
                // A runtime that has ended has nobody to answer.
                if (ended) return
                waiting.add(Waiter(this, done))
            }
            handOver()
        }

        /**
         * Stops this runtime's `recover` waiting: it has ended, and the
         * answer goes to the next runtime that asks instead.
         */
        fun end() {
            synchronized(this@LostResult) {
                ended = true
                waiting.removeAll { it.asker === this }
            }
        }

        /** Whether [end] has been called. Under the LostResult. */
        internal fun hasEnded() = ended
    }

    private class Waiter(val asker: LostResult.Asker, val done: (JavaOnlyMap) -> Unit)

    // All of these are guarded by this.
    /**
     * The recreated activity is waiting for its result, so `recover` waits
     * for it too, rather than answer that there's none.
     */
    private var expected = false
    private var kept: Lost? = null
    private val waiting = mutableListOf<Waiter>()

    /** An answer is being read, so a `recover` that asks meanwhile waits for it. */
    private var reading = false

    /**
     * Counts the requests and results [expect] and [settle] see, so an answer
     * whose runtime ended while it was read is handed on, or kept, only when
     * nothing has replaced it since.
     */
    private var generation = 0

    /**
     * Called by an activity that restored a request from its saved state,
     * before its LynxView starts: Android hands it the result soon, and
     * `recover` waits for it until then. What an older request left, which
     * no runtime asked for, is dropped: the person has asked again since.
     */
    fun expect() {
        synchronized(this) {
            expected = true
            generation++
            kept?.drop()
            kept = null
        }
    }

    /**
     * Keeps [found], or nothing when the screen closed without a result or
     * none came, in place of anything kept before, and hands it to a
     * `recover` waiting for it. Called on the main thread, as the result
     * reaches the activity, so a later result can't overtake it.
     */
    fun settle(found: Lost?) {
        synchronized(this) {
            expected = false
            generation++
            kept?.drop()
            kept = found
        }
        handOver()
    }

    /** [kept], unless it has been kept longer than [LOST_FOR_MS]. Under this. */
    private fun fresh(): Lost? {
        val lost = kept ?: return null
        if (SystemClock.elapsedRealtime() - lost.at < LOST_FOR_MS) return lost
        lost.drop()
        kept = null
        return null
    }

    /**
     * Answers the waiting `recover`s once the result is in: the first gets
     * it, read on the worker, and the others `none`, as the lost call's is
     * answered once. A `recover` that asks while it's read waits for the
     * read: when the first's runtime has ended by then, the answer goes to
     * the `recover` that asked next, or is kept for one, unless a newer
     * request or result has replaced it.
     */
    private fun handOver() {
        val (read, waiters) = synchronized(this) {
            if (expected || reading || waiting.isEmpty()) return
            val found = fresh()
            kept = null
            reading = found != null
            val waiters = waiting.toList()
            waiting.clear()
            found?.let { it to generation } to waiters
        }
        val first = waiters.first()
        waiters.drop(1).forEach { it.done(none()) }
        if (read == null) {
            first.done(none())
            return
        }
        val (found, asked) = read
        worker.execute {
            val answer = found.read()
            val to = synchronized(this) {
                reading = false
                val current = generation == asked
                when {
                    !first.asker.hasEnded() -> first
                    !current -> {
                        found.drop()
                        null
                    }
                    waiting.isNotEmpty() -> waiting.removeAt(0)
                    else -> {
                        kept = found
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

    companion object {
        /**
         * How long a result nobody has asked for is kept, as long as
         * ImagePickerModule keeps a photo. The runtime that started with the
         * recreated activity asks for it as it starts, so a later `recover`
         * is for something else, and mustn't get an old answer.
         */
        const val LOST_FOR_MS = 60_000L
    }
}
