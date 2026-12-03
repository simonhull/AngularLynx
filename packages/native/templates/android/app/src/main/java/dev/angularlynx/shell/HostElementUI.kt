package dev.angularlynx.shell

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Matrix
import android.graphics.PointF
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.behavior.TouchEventDispatcher
import com.lynx.tasm.behavior.event.EventTarget
import com.lynx.tasm.behavior.ui.LynxBaseUI
import com.lynx.tasm.behavior.ui.LynxUI
import com.lynx.tasm.behavior.ui.UIGroup
import com.lynx.tasm.behavior.ui.UIShadowProxy
import com.lynx.tasm.behavior.ui.utils.ViewHelper
import com.lynx.tasm.behavior.ui.view.UIView

/**
 * A native element that shows its Lynx children in a view outside the LynxView, such as a
 * BottomSheetDialog's, a popup's or another window's, and keeps them interactive there.
 *
 * Touches reach Lynx through the LynxView's `dispatchTouchEvent`, which hit-tests the elements
 * from the page's root, so a child whose view is moved out of the LynxView still draws but never
 * gets a tap, a touch or a gesture. [showChildren] moves the element's own view, with every view
 * Lynx put in it, into a frame that dispatches the touches in it from the element, with a
 * [TouchEventDispatcher] of its own, as Lynx's `<overlay>` does for its dialog. Touches in the
 * container then reach the element's children as they would in the LynxView: their `bindtap`,
 * `bindtouchmove` and the rest. The frame also lays the children out, which the LynxView's
 * layout pass no longer reaches.
 *
 * The element's own background and border are drawn by its view, so they go along. A `box-shadow`
 * or an `outline` is drawn by the view of the `UIShadowProxy` Lynx wraps the element in, around the
 * element's view, so with one the proxy's view goes into the frame instead, holding the element's.
 *
 * A plugin's element subclasses it rather than Lynx's `UIView`, lays itself out with CSS like any
 * element (the width and height it has there are the ones it keeps in the container), and calls
 * [showChildren] when its container appears and [returnChildren] once it has gone.
 */
open class HostElementUI(context: LynxContext) : UIView(context) {
    private var frame: HostedFrame? = null

    /**
     * From the page to the frame, while the frame dispatches a touch to Lynx, which then has the
     * touch at its place on the page: see [HostedFrame.dispatchOnPage].
     */
    private var pageToFrame: Matrix? = null

    /** Whether the element's view is in a container of the element's, rather than the LynxView. */
    val isShowingChildrenElsewhere: Boolean
        get() = frame != null

    /**
     * The proxy Lynx wraps the element in when it has a `box-shadow` or an `outline`, which draws
     * them in a view of its own that holds the element's.
     */
    private val shadowProxy: UIShadowProxy?
        get() = parent as? UIShadowProxy

    /** The view that holds the element's on the page: the shadow proxy's, or else its own. */
    private val outerView: View
        get() = shadowProxy?.view ?: mView

    /**
     * Moves the element's view, with its children, to the top left of [container], and dispatches
     * their touches from there. Returns the frame it put in [container], for a container that
     * needs layout params of its own.
     */
    fun showChildren(container: ViewGroup): ViewGroup {
        val hosted = frame ?: HostedFrame(mView.context, this).also { frame = it }
        val outer = outerView
        (outer.parent as? ViewGroup)?.removeView(outer)
        (hosted.parent as? ViewGroup)?.removeView(hosted)
        hosted.addView(outer, FrameLayout.LayoutParams(width, height))
        container.addView(hosted)
        return hosted
    }

    /** Puts the element's view back in the LynxView, where Lynx put it. */
    fun returnChildren() {
        val hosted = frame ?: return
        frame = null
        val outer = outerView
        // From wherever it is: an element given its first box-shadow or outline while it's in the
        // frame is wrapped then in a new proxy, whose view Lynx puts on the page with the
        // element's inside it, and adding that view again would throw.
        (outer.parent as? ViewGroup)?.removeView(outer)
        (hosted.parent as? ViewGroup)?.removeView(hosted)
        // With a shadow, the proxy is what Lynx put among the parent's children, in its place.
        val proxy = shadowProxy
        val placed: LynxBaseUI = proxy ?: this
        val parent = placed.parent as? LynxBaseUI
        // A flattened parent (a plain <view> Lynx draws without a view of its own) has no view
        // to hold the element's: Lynx put it in the draw parent's, its nearest ancestor with a
        // view (LynxUIOwner.insertIntoDrawList), so it goes back there.
        val drawParent = if (parent?.isFlatten == true) parent.drawParent else parent
        // Not the parent's insertView(), which counts the siblings shown elsewhere too.
        if (drawParent is UIGroup<*>) addAmongAttached(placed, outer, drawParent.view)
        // The proxy's view fills its parent's, with the element's at its place on the page: laid
        // out and scrolled as the frame left it, the shadow and the element would be off by that
        // place.
        proxy?.view?.scrollTo(0, 0)
        proxy?.layout()
        requestLayout()
    }

    /**
     * Puts [view], the view of [placed] (the element, or its shadow proxy), among [container]'s:
     * just after the nearest sibling before it in Lynx's drawing order whose view is there, or
     * else first. Lynx's own `UIGroup.insertView()` counts every sibling before it that has a
     * view, including one whose view is shown elsewhere, so with two siblings shown elsewhere the
     * index it gives can be past the views [container] holds, which Android rejects.
     *
     * The sibling's view can be in a view inside [container] rather than in it: a `<scroll-view>`'s
     * `addView()` hands its children to a layout of its own. The element's view then goes into that
     * same layout, beside the sibling's.
     */
    private fun addAmongAttached(placed: LynxBaseUI, view: View, container: ViewGroup) {
        var ui = placed.previousDrawUI
        while (ui != null) {
            val sibling = (ui as? LynxUI<*>)?.view
            val holder = sibling?.parent as? ViewGroup
            if (holder != null && holder.isIn(container)) {
                holder.addView(view, holder.indexOfChild(sibling) + 1)
                return
            }
            ui = ui.previousDrawUI
        }
        container.addView(view, 0)
    }

    /**
     * Whether this is [container] or a view inside it, and not, say, the frame of a sibling that's
     * shown elsewhere too.
     */
    private fun ViewGroup.isIn(container: ViewGroup): Boolean {
        var view: ViewGroup? = this
        while (view != null) {
            if (view === container) return true
            view = view.parent as? ViewGroup
        }
        return false
    }

    /**
     * The frame's dispatcher hit-tests from this element, and gets the touch at its place on the
     * page ([HostedFrame.dispatchOnPage]), where the element's children aren't: it hit-tests with
     * the touch's place in the frame, where the element's view is at the top left, as it did before
     * the touch was moved. Only while the frame dispatches,
     * since otherwise the page's dispatcher hit-tests the element from its parent, with the touch
     * already in the element's own coordinates.
     */
    override fun hitTest(x: Float, y: Float, ignoreUserInteraction: Boolean): EventTarget {
        val toFrame = pageToFrame ?: return super.hitTest(x, y, ignoreUserInteraction)
        val point = floatArrayOf(x, y)
        toFrame.mapPoints(point)
        return super.hitTest(point[0], point[1], ignoreUserInteraction)
    }

    override fun handleLayout() {
        if (!isShowingChildrenElsewhere) {
            super.handleLayout()
            return
        }
        layOutInFrame()
    }

    /**
     * Lays the element's view out at the frame's top left, keeping its size: Lynx lays it out at
     * the element's place on the page, which means nothing in the frame.
     *
     * The shadow proxy draws the shadow and outline around that place on the page, in a view that
     * holds the element's there. That view covers the element's frame, and is scrolled by that
     * place, so the element is at the frame's top left, with its shadow and outline around it.
     * Scrolled rather than moved up and to the left: with a negative place (an element pulled up
     * past its parent's top), a moved view would start inside the element, and Android sends no
     * touch to the part of a child outside its parent, such as a native control at the element's
     * top. Lynx lays the proxy's view out again to fill the frame whenever it lays the proxy out,
     * and then the element: this runs after it.
     */
    private fun layOutInFrame() {
        val proxy = shadowProxy
        if (proxy == null) {
            mView.layout(0, 0, width, height)
            return
        }
        proxy.view.layout(0, 0, width, height)
        proxy.view.scrollTo(left, top)
        mView.layout(left, top, left + width, top + height)
    }

    /**
     * The element's frame outside the LynxView: it measures and lays out the element's children
     * and dispatches the touches in it to Lynx, as a LynxView does for the page.
     */
    @SuppressLint("ViewConstructor")
    private class HostedFrame(context: Context, private val host: HostElementUI) :
        FrameLayout(context) {
        private val dispatcher =
            HostedTouchEventDispatcher(host.lynxContext) { block -> withWindowShift(block) }

        /** Whether an element took this touch's moves for itself (`consume-slide-event`). */
        private var slideConsumed = false

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            host.measureChildren()
            (host.outerView.layoutParams as? LayoutParams)?.let {
                it.width = host.width
                it.height = host.height
            }
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        }

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            host.layOutInFrame()
            host.layoutChildren()
        }

        override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
            if (dispatcher.onInterceptTouchEvent(ev)) {
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }
            return super.onInterceptTouchEvent(ev)
        }

        /**
         * Runs [block], a call to the dispatcher, with [ev] at the touch's place on the page, and
         * the element hit-testing from the frame's top left ([hitTest]).
         *
         * The event's coordinates are the frame's, which are the element's own, since its view is
         * at the frame's top left. Lynx takes them as the touch's place on the page: it sends them
         * as `pageX` and `pageY`, and gets a touch's `x` and `y` by taking away the target's
         * place on the page, which it measures through the views, from the target's in the frame's
         * window to the LynxView's in its own (`ViewHelper.convertRectFromViewToAnother`). So the
         * touch goes from the frame to the page the same way, and taking away a child's place
         * then leaves the touch's place in the child. From the frame, not the element: Lynx sets
         * an element's `transform` on its view, which moves the element inside the frame, and
         * going from the element would count that twice. The whole way, not just by the frame's
         * place: Lynx maps through each view's matrix, so in a container that scales the frame a
         * moved touch would be in the frame's units and the child's place in the page's.
         *
         * The touch is then where the finger is from the LynxView's top left, as on iOS, and moves
         * with the finger rather than the sheet while a sheet is dragged. Lynx goes from one
         * window's views to the other's without their places on the screen, so while this runs the
         * frame's matrix also carries its window's place ([windowShift]): Lynx measures the touch
         * and the target through it alike, which puts `pageX` and `pageY` right in a window that
         * starts elsewhere (a `PopupWindow`, a dialog in the middle of the screen), and leaves `x`
         * and `y` right. Moving the touch alone would put `x` and `y` off instead.
         *
         * Moved and moved back, as Lynx's `<overlay>` does, rather than copied and recycled: the
         * touch Lynx sends keeps the event it was given (`LynxTouchEvent.setMotionEvent`), and a
         * recycled one can come back as another touch's.
         */
        private inline fun <T> dispatchOnPage(ev: MotionEvent, block: () -> T): T =
            withWindowShift {
                val toPage = frameToPage()
                val toFrame = Matrix()
                // A frame scaled to nothing has no touches to move, and none land on it.
                if (!toPage.invert(toFrame)) return@withWindowShift block()
                host.pageToFrame = toFrame
                ev.transform(toPage)
                try {
                    block()
                } finally {
                    ev.transform(toFrame)
                    host.pageToFrame = null
                }
            }

        /**
         * Runs [block] with the frame's matrix carrying its window's place ([windowShift]), for
         * Lynx to measure a touch in the frame and its target through. Around the dispatch, and
         * around a long press, which Lynx fires later from a copy of the moved DOWN (see
         * [HostedTouchEventDispatcher.fireLongpress]). It puts back what it found, rather than
         * none, in case a long press ever fires inside a dispatch.
         */
        private inline fun <T> withWindowShift(block: () -> T): T {
            val outer = measuredMatrix
            measuredMatrix = windowShift()
            try {
                return block()
            } finally {
                measuredMatrix = outer
            }
        }

        /**
         * The frame's matrix with its window's place added, while Lynx measures a touch in a window
         * that isn't the LynxView's ([withWindowShift]): see [windowShift].
         */
        private var measuredMatrix: Matrix? = null

        /**
         * Lynx's `ViewHelper` reads each view's matrix on its way through the views, and nothing
         * else draws or dispatches with this one meanwhile: the views draw from their render
         * nodes, and Android's own touch dispatch reads `getInverseMatrix()`. So only Lynx's
         * measuring, for the touch and its target, sees the window's place.
         */
        override fun getMatrix(): Matrix = measuredMatrix ?: super.getMatrix()

        /**
         * The frame's matrix moved by how far its window is from the LynxView's on the screen, or
         * null in the LynxView's own window, where Lynx measures through views that share a root.
         *
         * Between windows, Lynx's `ViewHelper.convertPointFromViewToAnother` and
         * `convertRectFromViewToAnother` (Lynx 4.1.0, and master) go from a view up to its window's
         * root view, then take that place as one in the other window's root, without the windows'
         * places on the screen. That leaves the touch's `pageX` and `pageY` off by the frame
         * window's place in a `PopupWindow` or a dialog that doesn't fill the screen, while `x` and
         * `y`, the touch less its target, come out right (issue #1105). Every view Lynx measures
         * for a touch in the frame is the frame or inside it, so moving the frame's matrix by the
         * window's place puts it into the touch and the target alike. Once Lynx adds the places
         * itself, this would count them twice: drop it then.
         *
         * The windows' places come from the root views' places on the screen less their places in
         * their windows, which leaves out a root view's own transform, as Lynx's ancestor step
         * does. The matrix moves the frame in its parent's units, so the distance is taken back
         * through the views above, the root included, in case one scales the frame.
         */
        private fun windowShift(): Matrix? {
            val page = host.lynxContext.uiBody?.view ?: return null
            val root = rootView
            val pageRoot = page.rootView
            if (root === pageRoot) return null
            val here = windowOrigin(root)
            val there = windowOrigin(pageRoot)
            val shift = floatArrayOf(here.x - there.x, here.y - there.y)
            if (shift[0] == 0f && shift[1] == 0f) return null
            val parentView = parent as? View ?: return null
            val parentToRoot = Matrix()
            if (parentView === root) {
                // ViewHelper gives a point in the root back as it is, but Lynx's way up from the
                // frame still goes through the root's own matrix: take that.
                parentToRoot.set(root.matrix)
            } else {
                val origin =
                    ViewHelper.convertPointFromViewToAnother(parentView, root, PointF(0f, 0f))
                val right =
                    ViewHelper.convertPointFromViewToAnother(parentView, root, PointF(1f, 0f))
                val down =
                    ViewHelper.convertPointFromViewToAnother(parentView, root, PointF(0f, 1f))
                parentToRoot.setValues(
                    floatArrayOf(
                        right.x - origin.x, down.x - origin.x, 0f,
                        right.y - origin.y, down.y - origin.y, 0f,
                        0f, 0f, 1f,
                    ),
                )
            }
            val rootToParent = Matrix()
            if (!parentToRoot.invert(rootToParent)) return null
            rootToParent.mapVectors(shift)
            return Matrix(super.getMatrix()).apply { postTranslate(shift[0], shift[1]) }
        }

        /** Where [root]'s window starts on the screen. */
        private fun windowOrigin(root: View): PointF {
            val onScreen = IntArray(2)
            val inWindow = IntArray(2)
            root.getLocationOnScreen(onScreen)
            root.getLocationInWindow(inWindow)
            return PointF(
                (onScreen[0] - inWindow[0]).toFloat(),
                (onScreen[1] - inWindow[1]).toFloat(),
            )
        }

        /**
         * From the frame to the page, as Lynx measures it: through the views, from where Lynx's
         * `ViewHelper` puts the frame's top left and a step right and down from it. Without a page
         * there's nothing to measure from, and Lynx's own measuring gives back what it's given:
         * the frame's coordinates, as before.
         */
        private fun frameToPage(): Matrix {
            val toPage = Matrix()
            val page = host.lynxContext.uiBody?.view ?: return toPage
            val origin = ViewHelper.convertPointFromViewToAnother(this, page, PointF(0f, 0f))
            val right = ViewHelper.convertPointFromViewToAnother(this, page, PointF(1f, 0f))
            val down = ViewHelper.convertPointFromViewToAnother(this, page, PointF(0f, 1f))
            toPage.setValues(
                floatArrayOf(
                    right.x - origin.x, down.x - origin.x, origin.x,
                    right.y - origin.y, down.y - origin.y, origin.y,
                    0f, 0f, 1f,
                ),
            )
            return toPage
        }

        // As LynxView's: Lynx first, then the views inside (a native control, an input) unless an
        // element took the slide. The views get the event in the frame's coordinates, and Lynx at
        // the touch's place on the page.
        override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
            val action = ev.actionMasked
            if (action == MotionEvent.ACTION_DOWN) {
                slideConsumed = false
                dispatcher.beginTouch()
            }
            try {
                val consumed = dispatchOnPage(ev) { dispatcher.onTouchEvent(ev, host) }
                if (!consumed) {
                    val handled = super.dispatchTouchEvent(ev)
                    // A DOWN nothing takes makes this frame no touch target, and the touch's UP
                    // or CANCEL go elsewhere: the dispatcher leaves the context now instead.
                    if (!handled && action == MotionEvent.ACTION_DOWN) dispatcher.endTouch()
                    return handled
                }
                if (dispatchOnPage(ev) { dispatcher.blockNativeEvent(ev) }) {
                    parent?.requestDisallowInterceptTouchEvent(true)
                }
                // At the touch's place on the page too: it measures the slide from where the
                // touch went down, which the dispatcher kept from the DOWN it was given.
                if (!slideConsumed) {
                    slideConsumed = dispatchOnPage(ev) { dispatcher.consumeSlideEvent(ev) }
                }
                if (!slideConsumed) super.dispatchTouchEvent(ev)
                // Claimed either way, so the rest of the touch comes here too.
                return true
            } finally {
                // In a finally, so a throw on the way can't leave this dispatcher in the context.
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                    dispatcher.endTouch()
                }
            }
        }

        // A window that goes, such as a sheet dismissed with a finger still down, may never send
        // the frame its UP or CANCEL.
        override fun onDetachedFromWindow() {
            dispatcher.endTouch()
            super.onDetachedFromWindow()
        }
    }

    /**
     * The frame's [TouchEventDispatcher], which also hears what Lynx's elements tell the
     * LynxContext about the touch in the frame.
     *
     * A `<scroll-view>`, a `<list>` or a swiper that starts scrolling calls
     * `LynxContext.onGestureRecognized`, and an element that moves under the finger calls
     * `onPropsChanged`: that's what stops the touch's tap. The context passes them to the one
     * dispatcher it holds, the LynxView's, so a dispatcher of the frame's own never heard them,
     * and a short drag that scrolled a list in a sheet also tapped the row under the finger.
     *
     * While a touch in the frame lasts, from [beginTouch] to [endTouch], this dispatcher is the
     * context's, and it passes each of those calls on to the dispatcher it took the place of. Each
     * dispatcher is told then, whichever owns the element's touch: a frame's, the LynxView's under
     * it, or another frame's when two hosts have a touch at once. A dispatcher that has no touch
     * under the element is unaffected, since each starts its touch afresh, and Lynx checks the
     * gesture's element against the touched element's ancestors.
     */
    private class HostedTouchEventDispatcher(
        private val context: LynxContext,
        /** Runs Lynx's measuring of a touch in the frame as the frame dispatches it. */
        private val measureInFrame: (() -> Unit) -> Unit,
    ) : TouchEventDispatcher(context.lynxUIOwner) {
        /** The dispatcher the context held when this one took its place, until [endTouch]. */
        private var below: TouchEventDispatcher? = null

        /** Whether this dispatcher is the context's, or under another frame's that is. */
        private var inContext = false

        /** Makes this dispatcher the context's, with the one it held under it. */
        fun beginTouch() {
            if (inContext) return
            inContext = true
            below = context.touchEventDispatcher
            context.touchEventDispatcher = this
        }

        /**
         * Takes this dispatcher out of the context's, leaving the rest as they are. The touches of
         * two frames can end in either order, and Lynx may have given the context the LynxView's
         * dispatcher again meanwhile (`LynxUIRenderer` does when the page's config changes), so it
         * takes itself out of the chain wherever it is, rather than putting back what it found.
         */
        fun endTouch() {
            if (!inContext) return
            inContext = false
            val next = below
            below = null
            var above = context.touchEventDispatcher
            if (above === this) {
                context.touchEventDispatcher = next
                return
            }
            while (above is HostedTouchEventDispatcher) {
                if (above.below === this) {
                    above.below = next
                    return
                }
                above = above.below
            }
        }

        override fun onGestureRecognized() {
            super.onGestureRecognized()
            below?.onGestureRecognized()
        }

        override fun onGestureRecognized(ui: LynxBaseUI) {
            super.onGestureRecognized(ui)
            below?.onGestureRecognized(ui)
        }

        override fun onGestureRecognized(sign: Int) {
            super.onGestureRecognized(sign)
            below?.onGestureRecognized(sign)
        }

        override fun onPropsChanged(ui: LynxBaseUI) {
            super.onPropsChanged(ui)
            below?.onPropsChanged(ui)
        }

        override fun isTouchMoving(): Boolean =
            super.isTouchMoving() || below?.isTouchMoving() == true

        /**
         * Lynx's gesture recognizer keeps a copy of the DOWN it was given, at the touch's place on
         * the page, and fires the long press from it later, from a `Handler` message, after the
         * frame has finished dispatching. Lynx then measures the target for the event's `x` and
         * `y` again, so that runs with the frame's window place too, as the DOWN's measuring did:
         * without it, a long press in a `PopupWindow` would read `x` and `y` off by the window's
         * place. The copy is at its place on the page already, so it isn't moved again. Taps and
         * clicks fire from the UP, while the frame dispatches it.
         */
        override fun fireLongpress(e: MotionEvent) {
            measureInFrame { super.fireLongpress(e) }
        }

        // LynxContext.reset(), when the page is loaded again, is meant for the LynxView's.
        override fun reset() {
            super.reset()
            below?.reset()
        }
    }
}
