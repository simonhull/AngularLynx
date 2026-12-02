package dev.angularlynx.shell

import android.app.Activity
import android.app.UiModeManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.database.ContentObserver
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.Size
import android.view.MotionEvent
import android.view.View.MeasureSpec
import android.view.accessibility.AccessibilityManager
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.graphics.Insets
import androidx.core.os.ConfigurationCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.FragmentActivity
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.tasm.LynxBooleanOption
import com.lynx.tasm.LynxColorScheme
import com.lynx.tasm.LynxError
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.tasm.LynxViewClient
import com.lynx.tasm.ThreadStrategyForRendering
import com.lynx.xelement.XElementBehaviors

/**
 * The whole app: one full-screen LynxView running the Angular app. Angular
 * Router navigates inside it, so there is no native navigation stack.
 *
 * A FragmentActivity, which is a ComponentActivity, because AndroidX's
 * BiometricPrompt (BiometricsModule) shows as a fragment over one. AppCompat,
 * which XElement needs, brings the fragment library to every app anyway.
 */
class MainActivity : FragmentActivity(), ShellModule.Host, WebAuthModule.Host {
    private lateinit var lynxView: LynxView

    // Android's hint that Lynx's engine thread has work coming, given at
    // every touch (EngineThreadHint.kt). Android 12 and later.
    private var engineThreadHint: EngineThreadHint? = null

    // Whether the page draws under the system bars and the cutout:
    // angular.json's edgeToEdge, which app/build.gradle.kts writes as a
    // resource.
    private val edgeToEdge by lazy { resources.getBoolean(R.bool.edge_to_edge) }

    // Whether the app's text follows the system's font size, and the largest
    // scale it takes (0 for no cap): angular.json's textScaling, which
    // app/build.gradle.kts writes as resources.
    private val textScaling by lazy { resources.getBoolean(R.bool.text_scaling) }
    private val maxTextScale by lazy {
        resources.getString(R.string.max_text_scale).toFloatOrNull() ?: 0f
    }

    // The font scale the LynxView was built with, which Lynx gives each engine
    // it sets up (see onLoadSuccess below).
    private var builtFontScale = 1f

    // The color scheme Lynx answers `prefers-color-scheme` with, in the media
    // queries it evaluates itself: the phone's, unless the app chose light or
    // dark (ShellModule.setColorScheme). The one the LynxView was built with,
    // which Lynx gives each engine it sets up, as it does the font scale, and
    // the one last given to it.
    private var colorSchemeOverride: LynxColorScheme? = null
    private var builtColorScheme = LynxColorScheme.LIGHT
    private var appliedColorScheme = LynxColorScheme.LIGHT

    // The safe-area insets, and whether the screen has a cutout, as the
    // window last reported them. Sent in the global props.
    private var safeArea = Insets.NONE
    private var hasCutout = false

    // The window's size and the LynxView's, in px, as the container was last
    // measured (see updateSizes). Null until the first measure.
    private var windowSize: Size? = null
    private var viewportSize: Size? = null

    // Where the app is, for LynxAppState, sent in the global props and again
    // as the activity's lifecycle moves: "active" from onResume, "inactive"
    // from onPause and onStart, and "background" from onStop. It starts
    // "inactive": the first props go out from onCreate, on the way onto the
    // screen. From Android 10, both apps in split screen stay resumed, so
    // onPause doesn't run when the other one takes the focus: a resumed
    // activity is "inactive" too while it isn't the top resumed one
    // (onTopResumedActivityChanged, which older Androids never call).
    private var appState = "inactive"
    private var resumed = false

    // Whether this is the top resumed activity. Android 10 and later call
    // onTopResumedActivityChanged(true) after onResume once it is, but never
    // say false first, so it starts false there: an activity started without
    // the focus in split screen stays "inactive". Older Androids never call
    // it, so a resumed activity is the one with the focus.
    private var topResumed = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

    // Whether the phone is online, for LynxNetwork: sent in the global props,
    // and again each time it changes. Closed in onDestroy.
    private var networkStatus: NetworkStatus? = null

    // Sends the accessibility settings again when the user changes one while
    // the app is open: Remove animations (the animator duration scale), the
    // contrast level (Android 14) and high contrast text (Android 16). The
    // contrast listeners are kept as Any so the class loads on older Androids.
    private val animationScaleObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = sendGlobalProps()
    }
    private var contrastListener: Any? = null
    private var highContrastTextListener: Any? = null

    // Whether the splash screen stays up: until the runtime says the app's
    // first screen is drawn (ShellModule.hideSplashScreen), or
    // SPLASH_TIMEOUT_MS have passed, so a host the runtime can't reach, or a
    // first screen that never settles, doesn't leave the app behind its logo.
    private var keepSplashScreen = true
    private val splashTimeout = Handler(Looper.getMainLooper())

    // Disabled until the Angular app enables it (see ShellModule), so by
    // default back leaves the app like any other root screen.
    //
    // While it's enabled, Android's predictive back gesture reaches the app
    // as it goes, not only once it's done: a stack in the app moves its top
    // page with the finger, as Android's own screens do, and brings it back
    // if the gesture is canceled. Android sends these only for the gesture,
    // on Android 14 and later; a press of the 3-button bar's back, or of a
    // key, calls handleOnBackPressed() alone.
    private val backHandler = object : OnBackPressedCallback(false) {
        override fun handleOnBackStarted(backEvent: BackEventCompat) {
            sendBackGesture("started", backEvent)
        }

        override fun handleOnBackProgressed(backEvent: BackEventCompat) {
            sendBackGesture("progressed", backEvent)
        }

        override fun handleOnBackCancelled() {
            sendBackGesture("canceled", null)
        }

        override fun handleOnBackPressed() {
            lynxView.sendGlobalEvent(ShellModule.BACK_EVENT, JavaOnlyArray())
        }
    }

    /**
     * Sends a step of the back gesture as an `angularLynxBackGesture` global
     * event: its phase, how far it's gone (0 to 1, eased by Android as its
     * own screens use it) and the edge it came from.
     */
    private fun sendBackGesture(phase: String, backEvent: BackEventCompat?) {
        val event = JavaOnlyMap()
        event.putString("phase", phase)
        if (backEvent != null) {
            event.putDouble("progress", backEvent.progress.toDouble())
            event.putString(
                "edge",
                if (backEvent.swipeEdge == BackEventCompat.EDGE_RIGHT) "right" else "left",
            )
        }
        lynxView.sendGlobalEvent(
            ShellModule.BACK_GESTURE_EVENT,
            JavaOnlyArray().apply { pushMap(event) },
        )
    }

    // The open sign-in (see WebAuthModule): the scheme its page returns to,
    // who to tell, and whether the app has gone behind the Custom Tab yet.
    private class WebAuthSession(val scheme: String, val done: (WebAuthModule.Result) -> Unit) {
        var opened = false
    }
    private var webAuthSession: WebAuthSession? = null

    // The link that started the app, with one of angular.json's
    // deepLinkSchemes or an App Link to one of its appLinkDomains, sent as
    // the initialURL global prop (see LinkingModule).
    private var initialURL: String? = null

    // The Photo Picker (see ImagePickerModule), and who to tell what was
    // picked. An activity registers for results as it's created, before it
    // starts, so a result that arrives after Android recreated it still
    // finds the launcher; the property initializer runs then.
    private var imagePicked: ((Uri?) -> Unit)? = null
    private val imagePicker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        imageRequest = null
        val done = imagePicked
        imagePicked = null
        if (done != null) {
            done(uri)
            return@registerForActivityResult
        }
        val lost = lostImageRequest ?: return@registerForActivityResult
        lostImageRequest = null
        ImagePickerModule.keepLost(this, lost, uri)
    }
    // angular-lynx:image-picker-camera
    // The camera app behind LynxImagePicker's source: 'camera', registered as
    // the Photo Picker is. Only an app with permissions.camera keeps these
    // lines (@blotch/angular-lynx-native's android/project.ts).
    private var photoTaken: ((Boolean) -> Unit)? = null
    private val camera = registerForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        imageRequest = null
        val done = photoTaken
        photoTaken = null
        if (done != null) {
            done(taken)
            return@registerForActivityResult
        }
        val lost = lostImageRequest ?: return@registerForActivityResult
        lostImageRequest = null
        ImagePickerModule.keepLostPhoto(lost, taken)
    }
    // /angular-lynx:image-picker-camera
    // What the open picker or camera was asked for, kept in the saved state
    // (onSaveInstanceState). Android may end this activity while either is
    // in front, and the LynxView and the pick() waiting for it end too; the
    // activity it recreates restores the request as lostImageRequest, and
    // the result that reaches it waits in ImagePickerModule for the new
    // runtime's LynxImagePicker.recover().
    private var imageRequest: ImagePickerModule.Request? = null
    private var lostImageRequest: ImagePickerModule.Request? = null
    private val imagePickerHost = object : ImagePickerModule.Host {
        override fun pickImage(request: ImagePickerModule.Request, done: (Uri?) -> Unit): Boolean {
            // One at a time, including one an earlier activity opened, whose
            // result would come to this launcher's callback.
            if (imageRequest != null || lostImageRequest != null) return false
            imagePicked = done
            imageRequest = request
            imagePicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            return true
        }

        // angular-lynx:image-picker-camera
        override fun takePicture(output: Uri, request: ImagePickerModule.Request, done: (Boolean) -> Unit): Boolean {
            if (imageRequest != null || lostImageRequest != null) return false
            // Throws ActivityNotFoundException before anything is kept, so a
            // phone without a camera app can try again.
            camera.launch(output)
            photoTaken = done
            imageRequest = request
            return true
        }

        override val permissions: PermissionHost get() = permissionHost
        // /angular-lynx:image-picker-camera
    }

    // The contacts app's picker (see ContactPickerModule), and who to tell
    // what was picked. Registered as the activity is created, as the Photo
    // Picker's launcher is, and for the same reason. Every app keeps it:
    // picking needs no permission.
    private var contactPicked: ((Uri?) -> Unit)? = null
    private val contactPicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val done = contactPicked ?: return@registerForActivityResult
        contactPicked = null
        done(if (result.resultCode == Activity.RESULT_OK) result.data?.data else null)
    }
    private val contactPickerHost = object : ContactPickerModule.Host {
        override fun pickContact(intent: Intent, done: (Uri?) -> Unit): Boolean {
            if (contactPicked != null) return false
            // Throws ActivityNotFoundException before anything is kept, so a
            // phone without a contacts app can try again.
            contactPicker.launch(intent)
            contactPicked = done
            return true
        }
    }

    // Android's permission prompt, which the modules that need a runtime
    // permission show through PermissionHost (PermissionRequests.kt), and who
    // to tell what the person chose. Registered as the activity is created,
    // as the Photo Picker's launcher is, and for the same reason.
    private var permissionsAnswered: ((Map<String, Boolean>) -> Unit)? = null
    private val permissionPrompt =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val done = permissionsAnswered ?: return@registerForActivityResult
            permissionsAnswered = null
            done(results)
        }
    private val permissionHost = object : PermissionHost {
        override fun requestPermissions(names: Array<String>, done: (Map<String, Boolean>) -> Unit): Boolean {
            if (permissionsAnswered != null) return false
            permissionsAnswered = done
            permissionPrompt.launch(names)
            return true
        }

        override fun canAskAgain(name: String): Boolean = shouldShowRequestPermissionRationale(name)
    }

    // The document picker and save screen behind LynxFilePicker (see
    // FilePickerModule), and who to tell what came back. Registered as the
    // activity is created, as the Photo Picker is above. Only an app with
    // angular.json's filePicker keeps these lines (@blotch/angular-lynx-native's
    // android/project.ts).
    // angular-lynx:file-picker
    private var documentDone: ((Int, Intent?) -> Unit)? = null
    private val documentLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        documentRequest = null
        val done = documentDone
        documentDone = null
        if (done != null) {
            done(result.resultCode, result.data)
            return@registerForActivityResult
        }
        val lost = lostDocumentRequest ?: return@registerForActivityResult
        lostDocumentRequest = null
        FilePickerModule.keepLost(this, lost, result.resultCode, result.data)
    }
    // What the open picker or save screen was asked for, kept in the saved
    // state as imageRequest is, for LynxFilePicker.recover() and for a save
    // whose runtime ended to still write its file.
    private var documentRequest: FilePickerModule.Request? = null
    private var lostDocumentRequest: FilePickerModule.Request? = null
    private val filePickerHost = object : FilePickerModule.Host {
        override fun startDocumentActivity(
            intent: Intent,
            request: FilePickerModule.Request,
            done: (Int, Intent?) -> Unit,
        ): Boolean {
            // One at a time, including one an earlier activity opened, whose
            // result would come to this launcher's callback.
            if (documentRequest != null || lostDocumentRequest != null) return false
            // Throws ActivityNotFoundException before anything is kept, so a
            // phone without a document picker can try again.
            documentLauncher.launch(intent)
            documentDone = done
            documentRequest = request
            return true
        }
    }
    // /angular-lynx:file-picker

    // angular-lynx:calendar
    // The calendar app's editor (see CalendarModule), and who to tell how it
    // closed. Registered as the activity is created, as the image picker's
    // launcher is. Only an app whose angular.json sets calendar keeps these
    // lines and the module (@blotch/angular-lynx-native's android/project.ts).
    private var calendarEditorClosed: ((Int) -> Unit)? = null
    private val calendarEditor = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        calendarEditorOpen = false
        val done = calendarEditorClosed
        calendarEditorClosed = null
        if (done != null) {
            done(result.resultCode)
            return@registerForActivityResult
        }
        if (!lostCalendarEditor) return@registerForActivityResult
        lostCalendarEditor = false
        CalendarModule.keepLost(result.resultCode)
    }
    // Whether the editor is open, kept in the saved state as imageRequest
    // is, for LynxCalendar.recover().
    private var calendarEditorOpen = false
    private var lostCalendarEditor = false
    private val calendarHost = object : CalendarModule.Host {
        override fun openCalendarEditor(intent: Intent, done: (Int) -> Unit): Boolean {
            if (calendarEditorOpen || lostCalendarEditor) return false
            // Throws ActivityNotFoundException before anything is kept, so a
            // phone without a calendar app can try again.
            calendarEditor.launch(intent)
            calendarEditorClosed = done
            calendarEditorOpen = true
            return true
        }
    }
    // /angular-lynx:calendar

    // angular-lynx:share-target
    // Tells the runtime's LynxShareTarget a share is waiting (see onCreate).
    private val shareArrived: () -> Unit = {
        lynxView.sendGlobalEvent(ShareTargetModule.EVENT, JavaOnlyArray())
    }
    // /angular-lynx:share-target

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // Before the touch reaches Lynx, so the engine thread is on its way
        // to a faster core by the time the page's handler runs.
        engineThreadHint?.touched(event)
        return super.dispatchTouchEvent(event)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The splash screen (themes.xml's Theme.AngularLynxShell.Starting),
        // before anything else: it switches the activity to the app's own
        // theme. Android takes a splash screen down at the app's first frame,
        // which would be the empty LynxView: the bundle hasn't run yet, and
        // the first screen may have work to finish first, such as a lazy
        // route or a guard. So it stays up until the runtime says the screen
        // is drawn, and then fades out.
        val splashScreen = installSplashScreen()
        // Android 15+ always draws apps edge to edge; opting in on older
        // versions too keeps the layout the same everywhere.
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Checked before each frame while the splash screen is up. The
        // development build's message, such as that the dev server can't be
        // reached, shows at once.
        splashScreen.setKeepOnScreenCondition { keepSplashScreen && !DevServer.isShowingMessage() }
        splashScreen.setOnExitAnimationListener { splash ->
            splash.view.animate()
                .alpha(0f)
                .setDuration(SPLASH_FADE_MS)
                .withEndAction { splash.remove() }
                .start()
        }
        splashTimeout.postDelayed({ hideSplashScreen() }, SPLASH_TIMEOUT_MS)

        // A picker, camera or editor the activity before this one opened,
        // whose result Android hands this one (see imageRequest). Before the
        // LynxView starts, so the runtime's recover() waits for it.
        lostImageRequest = ImagePickerModule.Request.restore(savedInstanceState)?.also {
            ImagePickerModule.expectLost()
        }
        // A result an earlier activity kept, which no runtime has taken, is
        // only for the activity Android recreates in that one's place. An
        // app started afresh, with no saved state, isn't that one, so it
        // can't recover() the earlier photo, nor, below, the earlier files
        // or editor's answer.
        if (savedInstanceState == null) ImagePickerModule.forgetLost()
        // angular-lynx:image-picker-camera
        ImagePickerModule.deleteUnusedPhotos(this, lostImageRequest?.photo)
        // /angular-lynx:image-picker-camera
        // angular-lynx:file-picker
        lostDocumentRequest = FilePickerModule.Request.restore(savedInstanceState)?.also {
            FilePickerModule.expectLost()
        }
        if (savedInstanceState == null) FilePickerModule.forgetLost()
        FilePickerModule.deleteUnusedSaves(this, (lostDocumentRequest as? FilePickerModule.Request.Save)?.path)
        // /angular-lynx:file-picker
        // angular-lynx:calendar
        lostCalendarEditor = CalendarModule.restore(savedInstanceState)
        if (lostCalendarEditor) CalendarModule.expectLost()
        if (savedInstanceState == null) CalendarModule.forgetLost()
        // /angular-lynx:calendar

        // A shortcut that started the app waits for the runtime to take it.
        // Android hands a recreated activity the intent it started with
        // again, and so does reopening the app from Recents, neither of
        // which is the person running the shortcut again.
        if (savedInstanceState == null &&
            intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        ) {
            ShortcutsModule.run(intent)
            // angular-lynx:share-target
            // A share that started the app, from another app's share sheet,
            // waits for the runtime's LynxShareTarget to take it.
            ShareTargetModule.receive(this, intent)
            // /angular-lynx:share-target
        }
        // angular-lynx:share-target
        // Reading a share's files takes a moment, and Android may recreate
        // the activity meanwhile, so the event goes through whichever
        // activity is current once they're read (ShareTargetModule.arrived).
        ShareTargetModule.arrived = shareArrived
        // /angular-lynx:share-target
        // A link that started the app, which the router starts at. Unlike a
        // shortcut it's read again when Android recreates the activity: the
        // app starts again then, and a link tapped after Android ended the
        // app in the background starts it that way too. Reopening the app
        // from Recents hands over the link it last started with, which isn't
        // the person following it again.
        if (intent.action == Intent.ACTION_VIEW &&
            intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        ) {
            initialURL = intent.dataString
        }

        // The bundle in the app's assets, or in the debug build `ng serve
        // --platform android` runs, the dev server's (DevServer.kt).
        val bundleUrl = DevServer.bundleUrl(this) ?: BundleAssets.MAIN_BUNDLE
        builtFontScale = textScale(resources.configuration)
        builtColorScheme = colorScheme(resources.configuration)
        appliedColorScheme = builtColorScheme
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            engineThreadHint = EngineThreadHint(this)
        }
        lynxView = LynxViewBuilder().apply {
            // Lynx's engine thread, which runs the main thread's JavaScript
            // (the whole Angular app), layout and Lynx's animator, gets a
            // thread of its own. Lynx's default, ALL_ON_UI, runs it on the UI
            // thread, where change detection, a screen being built or a long
            // event handler took frames from what Android runs itself: a
            // scroll view's fling, typing, a web view. Off it, the element
            // tree reaches the screen a step later, once the flush crosses to
            // the UI thread: the build plugin turns on Lynx's pending invokes
            // so UI methods follow it, and the runtime sets enable-async-list
            // on every <list>, which this strategy requires. The iOS shell
            // does the same.
            setThreadStrategyForRendering(ThreadStrategyForRendering.MOST_ON_TASM)
            // The user's font size (see textScale()). The build tells Lynx to
            // scale only `sp` lengths by it, which the page's root font size
            // is written in, so every rem grows with it and a px size doesn't.
            setFontScale(builtFontScale)
            // The phone's light or dark, from the first frame, for the media
            // queries Lynx evaluates itself (see colorScheme()).
            setColorScheme(builtColorScheme)
            setTemplateProvider(AssetTemplateProvider(this@MainActivity))
            setTemplateResourceFetcher(AssetTemplateResourceFetcher(this@MainActivity))
            setMediaResourceFetcher(AssetMediaResourceFetcher())
            setEnableGenericResourceFetcher(LynxBooleanOption.TRUE)
            setGenericResourceFetcher(AssetGenericResourceFetcher(this@MainActivity))
            registerModule(ShellModule.NAME, ShellModule::class.java, this@MainActivity)
            registerModule(WebAuthModule.NAME, WebAuthModule::class.java, this@MainActivity)
            registerModule(LocalStorageModule.NAME, LocalStorageModule::class.java, null)
            registerModule(SecureStorageModule.NAME, SecureStorageModule::class.java, null)
            // LynxClipboard's text (ClipboardModule.kt).
            registerModule(ClipboardModule.NAME, ClipboardModule::class.java, null)
            // LynxHaptics' taps (HapticsModule.kt), which play on this
            // activity's window.
            registerModule(HapticsModule.NAME, HapticsModule::class.java, this@MainActivity)
            // Links out of the app (LinkingModule.kt), which it opens from this
            // activity.
            registerModule(LinkingModule.NAME, LinkingModule::class.java, this@MainActivity)
            // The photo picker behind LynxImagePicker (ImagePickerModule.kt), which
            // this activity launches.
            registerModule(ImagePickerModule.NAME, ImagePickerModule::class.java, imagePickerHost)
            // The contacts app's picker behind LynxContacts.pick()
            // (ContactPickerModule.kt), which this activity opens. It needs no
            // permission, so every app has it.
            registerModule(ContactPickerModule.NAME, ContactPickerModule::class.java, contactPickerHost)
            // The document picker behind LynxFilePicker (FilePickerModule.kt),
            // which this activity launches. Only an app with filePicker keeps
            // these lines and the module.
            // angular-lynx:file-picker
            registerModule(FilePickerModule.NAME, FilePickerModule::class.java, filePickerHost)
            // /angular-lynx:file-picker
            // The share sheet behind LynxShare (ShareModule.kt), which it opens
            // from this activity.
            registerModule(ShareModule.NAME, ShareModule::class.java, this@MainActivity)
            // Biometrics behind LynxBiometrics and LynxSecureStorage's
            // requireBiometrics (BiometricsModule.kt), whose prompt shows over
            // this activity. Only an app with permissions.biometrics keeps
            // these lines and the module (@blotch/angular-lynx-native's
            // android/project.ts).
            // angular-lynx:biometrics
            registerModule(BiometricsModule.NAME, BiometricsModule::class.java, this@MainActivity)
            // /angular-lynx:biometrics
            // Saving to the photo library behind LynxPhotoLibrary
            // (PhotoLibraryModule.kt), which asks for the storage permission
            // through this activity on Android 7 to 9. Only an app with
            // permissions.savePhotos keeps these lines and the module
            // (@blotch/angular-lynx-native's android/project.ts).
            // angular-lynx:photo-library
            registerModule(PhotoLibraryModule.NAME, PhotoLibraryModule::class.java, permissionHost)
            // /angular-lynx:photo-library
            // The code scanner behind LynxBarcodeScanner
            // (BarcodeScannerModule.kt), which opens over this activity. Only
            // an app whose angular.json sets permissions.camera has it: the
            // generator deletes the file, and the Play services library it
            // needs, from every other app (as the iOS shell leaves its module
            // out, since App Store Connect flags an app whose code uses the
            // camera without saying why). So it's looked up by name, which
            // compiles either way, and nothing else may name the class.
            // Lynx's own R8 rules keep every LynxModule's name, so a release
            // build finds it too.
            optionalModule(BARCODE_SCANNER_MODULE_CLASS)?.let {
                registerModule(BARCODE_SCANNER_MODULE, it, this@MainActivity)
            }
            // Google Play's rating prompt behind LynxStoreReview
            // (StoreReviewModule.kt), which it shows over this activity. An
            // app whose angular.json doesn't set storeReview is built without
            // the module, these lines and Play's review library
            // (@blotch/angular-lynx-native's android/project.ts).
            // angular-lynx:store-review
            registerModule(StoreReviewModule.NAME, StoreReviewModule::class.java, this@MainActivity)
            // /angular-lynx:store-review
            // angular-lynx:calendar
            // The calendar app's editor behind LynxCalendar (CalendarModule.kt),
            // which this activity opens. An app whose angular.json doesn't set
            // calendar is built without the module and these lines.
            registerModule(CalendarModule.NAME, CalendarModule::class.java, calendarHost)
            // /angular-lynx:calendar
            // angular-lynx:tracking
            // The advertising ID's opt-out behind LynxTracking
            // (TrackingModule.kt). An app whose angular.json doesn't set
            // permissions.tracking is built without the module, these lines
            // and Play's advertising ID library.
            registerModule(TrackingModule.NAME, TrackingModule::class.java, null)
            // /angular-lynx:tracking
            // angular-lynx:audio-recorder
            // The microphone's recorder behind LynxAudioRecorder
            // (AudioRecorderModule.kt), which asks for RECORD_AUDIO through
            // this activity's prompt. An app whose angular.json doesn't set
            // permissions.microphone is built without the module and these
            // lines.
            registerModule(AudioRecorderModule.NAME, AudioRecorderModule::class.java, permissionHost)
            // /angular-lynx:audio-recorder
            // angular-lynx:nfc
            // NFC reader mode behind LynxNfc (NfcModule.kt), in this activity.
            // An app whose angular.json doesn't set permissions.nfc is built
            // without the module and these lines.
            registerModule(NfcModule.NAME, NfcModule::class.java, this@MainActivity)
            // /angular-lynx:nfc
            // angular-lynx:wifi
            // The Wi-Fi network reads and joins behind LynxWifi
            // (WifiModule.kt), which asks for the location a read needs
            // through this activity's prompt. An app whose angular.json
            // doesn't set wifi is built without the module and these lines.
            registerModule(WifiModule.NAME, WifiModule::class.java, permissionHost)
            // /angular-lynx:wifi
            // The motion sensors, the compass and shakes behind LynxMotion
            // (MotionModule.kt), which stop while this activity is paused. An
            // app whose angular.json doesn't set motion is built without the
            // module and these lines (@blotch/angular-lynx-native's
            // android/project.ts).
            // angular-lynx:motion
            registerModule(MotionModule.NAME, MotionModule::class.java, this@MainActivity)
            // /angular-lynx:motion
            // The shortcuts the person runs from the app icon's menu, which
            // LynxShortcuts takes (ShortcutsModule.kt).
            registerModule(ShortcutsModule.NAME, ShortcutsModule::class.java, null)
            // angular-lynx:share-target
            // What other apps share to this one, which LynxShareTarget takes
            // (ShareTargetModule.kt). An app whose angular.json has no
            // shareTarget is built without the module, its intent filters and
            // these lines.
            registerModule(ShareTargetModule.NAME, ShareTargetModule::class.java, null)
            // /angular-lynx:share-target
            // Bluetooth LE behind LynxBluetooth (BluetoothModule.kt), which
            // asks for its permissions through this activity. Only an app
            // whose angular.json sets permissions.bluetooth has it: the
            // generator deletes the file from every other app, which then
            // ships no Bluetooth code and its manifest declares no Bluetooth
            // permission (the iOS shell does the same, since App Store Connect
            // flags an app whose code uses CoreBluetooth without saying why).
            // So it's looked up by name, which compiles either way, and
            // nothing else may name the class. Lynx's own R8 rules keep every
            // LynxModule's name, so a release build finds it too.
            optionalModule(BLUETOOTH_MODULE_CLASS)?.let {
                registerModule(BLUETOOTH_MODULE, it, permissionHost)
            }
            // angular-lynx:geolocation
            // Where the phone is, behind LynxGeolocation
            // (GeolocationModule.kt), which asks for the location
            // permissions through this activity. An app whose angular.json
            // doesn't set permissions.location is built without the module
            // and these lines.
            registerModule(GeolocationModule.NAME, GeolocationModule::class.java, permissionHost)
            // /angular-lynx:geolocation
            // angular-lynx:contacts
            // The address book behind LynxContacts.getAll() (ContactsModule.kt),
            // which asks for READ_CONTACTS through this activity's prompt. An
            // app whose angular.json doesn't set permissions.contacts is built
            // without the module and these lines.
            registerModule(ContactsModule.NAME, ContactsModule::class.java, permissionHost)
            // /angular-lynx:contacts
            // <canvas>'s WebGL (WebGLModule.kt), which the runtime calls from
            // the main thread, where Angular runs: main-thread modules let
            // it get its answers synchronously, with lynx.module(name). Lynx
            // calls them on its engine thread, not the UI thread. An app
            // that never draws on a canvas is built without the canvas code
            // and these lines (@blotch/angular-lynx-native's features.ts).
            // angular-lynx:canvas
            registerModule(WebGLModule.NAME, WebGLModule::class.java, null)
            // /angular-lynx:canvas
            // Bundled files for the main thread's fetch and Image (AssetsModule.kt).
            registerModule(AssetsModule.NAME, AssetsModule::class.java, null)
            // angular-lynx:secure-random
            // The secure random bytes behind the main thread's
            // crypto.getRandomValues() (CryptoModule.kt), which an app whose
            // code never calls it is built without.
            registerModule(CryptoModule.NAME, CryptoModule::class.java, null)
            // /angular-lynx:secure-random
            setEnableMTSModule(true)
            // Lynx's core has no <input>, <overlay>, <svg>, <blur-view> etc.;
            // these come from XElement (see app/build.gradle.kts). Lynx
            // Explorer registers them the same way.
            addBehaviors(XElementBehaviors().create())
            // In an edge-to-edge app an <overlay>'s window fills the screen as
            // the page does, under the navigation bar too (EdgeToEdgeOverlay.kt).
            if (edgeToEdge) addBehavior(EdgeToEdgeOverlay.behavior())
            // angular-lynx:canvas
            // The shell's own <canvas> (CanvasUI.kt): Lynx has none.
            addBehavior(CanvasUI.behavior())
            // XElement's <video>, with frames a canvas can read (VideoUI.kt).
            // Without the canvas, XElementBehaviors' own <video> plays.
            addBehavior(VideoUI.behavior())
            // /angular-lynx:canvas
            // Live reload, in the debug build: it renders the bundle again
            // after every edit.
            // A new app starts from the phone's color scheme, as the runtime
            // does, until it chooses one itself.
            DevServer.register(this) {
                colorSchemeOverride = null
                lynxView.renderTemplateUrl(bundleUrl, "")
            }
            // The app's native plugins' modules and elements (angular.json's
            // `nativePlugins`), after the shell's own and the dev server's,
            // as on iOS. A module gets this activity as its param, as the
            // shell's own modules that need one do.
            AngularLynxPlugins.register(this, this@MainActivity)
        }.build(this)
        // The LynxView is focusable, so it takes focus whenever the window
        // isn't in touch mode: after any key press, from a hardware keyboard,
        // a D-pad, the keyboard's Enter, or a key sent with adb.
        // Android 14 keeps touch mode for the whole display, so an app opened
        // afterwards starts out of it too. Android 8 and later then draw
        // their default focus highlight over the focused view, here the whole
        // page: a 12% black (`#1F000000`, a 12% white in dark mode), which
        // made every color about 12% darker (issue #362). The page is the
        // document, not a control, and a browser doesn't outline the document
        // either; the elements in it draw their own focus.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            lynxView.defaultFocusHighlightEnabled = false
        }
        lynxView.addLynxViewClient(object : LynxViewClient() {
            override fun onReceivedError(error: LynxError?) {
                Log.e(TAG, "Lynx error: ${error?.msg}")
            }

            // A load sets up a new engine, as the debug build's reload does,
            // and Lynx gives it the font scale the LynxView was built with:
            // updateFontScale doesn't change that. So a size chosen since then
            // would be lost on reload while textScale kept it; give the new
            // page the current scale.
            // The same goes for the color scheme.
            override fun onLoadSuccess() {
                val scale = textScale(resources.configuration)
                if (scale != builtFontScale) lynxView.updateFontScale(scale)
                appliedColorScheme = builtColorScheme
                applyColorScheme(resources.configuration)
            }
        })

        // Draw the page under the status bar, the navigation bar and the
        // camera cutout, as Safari does for a page with viewport-fit=cover,
        // and let it pad itself with CSS env(safe-area-inset-*). Lynx never
        // sets env() on Android, so the runtime gives every
        // env(safe-area-inset-*) the safeArea* global props instead, as CSS
        // variables on the page. With "edgeToEdge": false in angular.json
        // the page sits inside the safe area, and the runtime keeps env() at
        // 0. The iOS shell matches.
        // The container fills the window, edge to edge, so each measure brings
        // the window's size, and the LynxView's, before the LynxView is
        // measured: a phone folding or unfolding, a rotation, or split screen
        // resizing the window (see updateSizes).
        val container = object : FrameLayout(this) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.EXACTLY &&
                    MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY
                ) {
                    val width = MeasureSpec.getSize(widthMeasureSpec)
                    val height = MeasureSpec.getSize(heightMeasureSpec)
                    updateSizes(
                        Size(width, height),
                        Size(width - paddingLeft - paddingRight, height - paddingTop - paddingBottom),
                    )
                }
                super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            }
        }
        container.addView(lynxView, FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            val safe = if (edgeToEdge) {
                // The keyboard still pushes the page up, so the input being
                // typed into stays above it.
                view.setPadding(0, 0, 0, keyboard.bottom)
                // The part of the page the bars cover. While the keyboard is
                // open the page ends at its top edge, above the navigation
                // bar, so nothing covers the bottom.
                Insets.of(bars.left, bars.top, bars.right, maxOf(0, bars.bottom - keyboard.bottom))
            } else {
                val padding = Insets.max(bars, keyboard)
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
                // The window's insets, as before the option existed. The
                // keyboard isn't part of the safe area, as on iOS.
                bars
            }
            val cutout = insets.displayCutout != null
            if (safe != safeArea || cutout != hasCutout) {
                safeArea = safe
                hasCutout = cutout
                lynxView.updateGlobalProps(globalProps(resources.configuration))
            }
            WindowInsetsCompat.CONSUMED
        }
        DevServer.attach(container)
        setContentView(container)

        contentResolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
            false,
            animationScaleObserver,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val listener = UiModeManager.ContrastChangeListener { sendGlobalProps() }
            getSystemService(UiModeManager::class.java).addContrastChangeListener(mainExecutor, listener)
            contrastListener = listener
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            val listener = AccessibilityManager.HighContrastTextStateChangeListener { sendGlobalProps() }
            getSystemService(AccessibilityManager::class.java)
                .addHighContrastTextStateChangeListener(mainExecutor, listener)
            highContrastTextListener = listener
        }

        // Before the first props, which it reads synchronously.
        networkStatus = NetworkStatus(this) { sendGlobalProps() }

        onBackPressedDispatcher.addCallback(this, backHandler)
        // Sent before the bundle loads, so the app starts with the theme and
        // the language. The insets follow once the window reports them.
        lynxView.updateGlobalProps(globalProps(resources.configuration))
        lynxView.renderTemplateUrl(bundleUrl, "")
    }

    override fun setBackHandlerEnabled(enabled: Boolean) {
        backHandler.isEnabled = enabled
    }

    // The splash screen goes at the next frame (see onCreate). Once gone,
    // nothing: the development build loads the app again on every edit, and
    // each load asks.
    override fun setColorScheme(scheme: String) {
        colorSchemeOverride = when (scheme) {
            "light" -> LynxColorScheme.LIGHT
            "dark" -> LynxColorScheme.DARK
            else -> null
        }
        applyColorScheme(resources.configuration)
    }

    override fun hideSplashScreen() {
        keepSplashScreen = false
        splashTimeout.removeCallbacksAndMessages(null)
    }

    // Activity.reportFullyDrawn() counts once per launch itself.
    override fun markFullyDrawn() {
        reportFullyDrawn()
    }

    override fun startWebAuthSession(url: Uri, callbackScheme: String, done: (WebAuthModule.Result) -> Unit) {
        if (webAuthSession != null) {
            done(WebAuthModule.Result.Failed("A sign-in is already open."))
            return
        }
        val session = WebAuthSession(callbackScheme.lowercase(), done)
        webAuthSession = session
        try {
            CustomTabsIntent.Builder().build().launchUrl(this, url)
        } catch (_: ActivityNotFoundException) {
            webAuthSession = null
            done(WebAuthModule.Result.Failed("No browser can open the sign-in page."))
        }
    }

    // The activity is singleTask, so an intent for it while it's open comes
    // here rather than starting another.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A shortcut run while the app is open (ShortcutActivity): the
        // runtime takes it when it hears the event.
        if (ShortcutsModule.run(intent)) {
            lynxView.sendGlobalEvent(ShortcutsModule.EVENT, JavaOnlyArray())
            return
        }
        // angular-lynx:share-target
        // A share from another app's share sheet while the app is open.
        if (ShareTargetModule.receive(this, intent)) return
        // /angular-lynx:share-target
        if (intent.action != Intent.ACTION_VIEW) return
        val url = intent.data ?: return
        // The sign-in page's redirect to the callback scheme: the deep link
        // comes back to this activity, which closes the Custom Tab above it.
        // It arrives before onResume, which then finds no session open.
        val session = webAuthSession
        if (session != null && url.scheme?.lowercase() == session.scheme) {
            webAuthSession = null
            session.done(WebAuthModule.Result.Returned(url.toString()))
            return
        }
        // Any other link with one of the app's schemes, or an App Link: the
        // runtime's LynxLinking takes it when it hears the event, and the
        // router navigates to it.
        LinkingModule.open(url.toString())
        lynxView.sendGlobalEvent(LinkingModule.EVENT, JavaOnlyArray())
    }

    // The manifest's configChanges keeps the activity, and the running app,
    // through a dark mode switch, so the new theme is sent from here. A
    // language change still restarts the activity, which sends the new
    // appLocale: Angular reads LOCALE_ID only once. A new wallpaper arrives
    // here too, without a restart, and globalProps() reads its colors again.
    //
    // A new font size arrives here too (the manifest lists fontScale), and the
    // page's root font size, with every rem, takes the new scale at once.
    //
    // So does a phone folding or unfolding, or rotating, but the new size is
    // sent from the container's measure instead (updateSizes), which follows
    // every change in the window's size, including split screen's, and comes
    // before the LynxView is measured at it.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        updateWindowAppearance()
        lynxView.updateFontScale(textScale(newConfig))
        applyColorScheme(newConfig)
        lynxView.updateGlobalProps(globalProps(newConfig))
    }

    // Lynx has no `prefers-color-scheme` of its own to read: it answers the
    // media queries it evaluates itself, those that combine the color scheme
    // with another condition (the build turns one on the color scheme alone
    // into `page.dark` rules), from the scheme the host gives it, which is
    // light unless the host says otherwise. The app's own choice wins over
    // the phone's, as it does for the `dark` class.
    private fun colorScheme(config: Configuration): LynxColorScheme {
        colorSchemeOverride?.let { return it }
        val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        return if (night) LynxColorScheme.DARK else LynxColorScheme.LIGHT
    }

    // On the UI thread, which Lynx requires. Only a change: Lynx resolves the
    // page's styles again for each.
    private fun applyColorScheme(config: Configuration) {
        val scheme = colorScheme(config)
        if (scheme == appliedColorScheme) return
        appliedColorScheme = scheme
        lynxView.updateColorScheme(scheme)
    }

    // Lynx 4 lays the page out again at a new size by itself, once the host
    // tells it, in Lynx's foldable guide's order: the window's size, which
    // rpx lengths are a 750th of, then the LynxView's, which %, vw, vh and
    // @media measure against, then the global props LynxViewport reads. The
    // window's is in px: LynxView.updateScreenMetrics divides it by the
    // density itself. It's the window's rather than the display's, as on iOS,
    // so a window sharing the screen in split screen is the one measured.
    //
    // Measuring gives a new size before the LynxView's onMeasure, which
    // updates the viewport by itself, so the page is laid out once at its new
    // size. A new window size alone doesn't lay the page out again (Lynx
    // only takes note of it), so the viewport is updated here too: with the
    // size it already has, that's what applies the new rpx.
    private fun updateSizes(window: Size, viewport: Size) {
        if (window == windowSize && viewport == viewportSize) return
        if (window != windowSize) lynxView.updateScreenMetrics(window.width, window.height)
        windowSize = window
        viewportSize = viewport
        lynxView.updateViewport(
            MeasureSpec.makeMeasureSpec(viewport.width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(viewport.height, MeasureSpec.EXACTLY),
        )
        sendGlobalProps()
    }

    // How much larger than the default the user's font size is (Settings >
    // Display > Font size): 1 at the default, up to 2 on Android 14 and
    // later. Capped at angular.json's textScaling.max, and 1 with
    // "textScaling": false. Android 14 scales large sp text less than small
    // (nonlinear font scaling); Lynx applies the one factor to everything.
    private fun textScale(config: Configuration): Float {
        if (!textScaling) return 1f
        val scale = config.fontScale.takeIf { it > 0f } ?: 1f
        return if (maxTextScale > 0f) minOf(scale, maxTextScale) else scale
    }

    // Kept through a dark mode switch, the window keeps the theme it started
    // with: its background, which shows behind the system bars, and the
    // bars' icons, which enableEdgeToEdge() picked for the old mode. Both are
    // set again for the new one, from the same resources.
    private fun updateWindowAppearance() {
        window.setBackgroundDrawable(ColorDrawable(getColor(R.color.window_background)))
        enableEdgeToEdge()
    }

    private fun sendGlobalProps() {
        lynxView.updateGlobalProps(globalProps(resources.configuration))
    }

    /**
     * The global props the runtime reads: `theme` (LynxTheme), `isNotchScreen`
     * (LynxSafeArea), `appLocale` (LynxLocale), `appTimeZone` (the `intl`
     * build option's Intl.DateTimeFormat), the accessibility settings and
     * text scale (LynxAccessibilitySettings), `appState` (LynxAppState),
     * `online` (LynxNetwork), `osVersion` (LynxSystemInfo), `initialURL`
     * (LynxLinking and the router) and the window's and the LynxView's sizes in dp (LynxViewport),
     * plus the safe-area insets in dp and `edgeToEdge`, which
     * env(safe-area-inset-*) reads. The iOS shell sends the same keys, and Lynx Explorer sends theme
     * and isNotchScreen too. Android 12 and later also send the wallpaper's
     * colors, `dynamicColors` (LynxTheme.dynamicColors), which iOS has no
     * equivalent of.
     */
    private fun globalProps(config: Configuration): Map<String, Any> {
        val density = resources.displayMetrics.density
        val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val props = mutableMapOf<String, Any>(
            "platform" to "android",
            // Whether the page fills the screen. The runtime gives env() the
            // insets below only then; otherwise the page is already inside them.
            "edgeToEdge" to edgeToEdge,
            "theme" to if (night) "Dark" else "Light",
            "isNotchScreen" to hasCutout,
            "safeAreaTop" to safeArea.top / density,
            "safeAreaBottom" to safeArea.bottom / density,
            "safeAreaLeft" to safeArea.left / density,
            "safeAreaRight" to safeArea.right / density,
            // Lynx builds the main thread's SystemInfo, where Angular runs,
            // without the OS version, so LynxSystemInfo reads it from here.
            "osVersion" to Build.VERSION.RELEASE,
            // Lynx has no API for these. Android has no Reduce Transparency.
            "reduceMotion" to reduceMotion(),
            "increaseContrast" to increaseContrast(),
            // The font size, as the LynxView's font scale has it
            // (LynxAccessibilitySettings.textScale).
            "textScale" to textScale(config),
            "appState" to appState,
            // Whether the phone has a connection to the internet.
            "online" to (networkStatus?.online ?: true),
        )
        // The user's language as a BCP 47 tag, such as "fr-FR".
        ConfigurationCompat.getLocales(config)[0]?.let { props["appLocale"] = it.toLanguageTag() }
        // The time zone's IANA name, such as "Europe/London". The `intl` build
        // option's Intl.DateTimeFormat formats in the device's zone by default,
        // which it reads from the engine's local time, and names it with this.
        props["appTimeZone"] = java.util.TimeZone.getDefault().id
        // The sizes Lynx's foldable guide names, in dp, once the container has
        // been measured: the window's, and the LynxView's, which is smaller
        // with "edgeToEdge": false and while the keyboard is open.
        windowSize?.let {
            props["screenWidth"] = it.width / density
            props["screenHeight"] = it.height / density
        }
        viewportSize?.let {
            props["viewportWidth"] = it.width / density
            props["viewportHeight"] = it.height / density
        }
        DynamicColors.read(this)?.let { props["dynamicColors"] = it }
        // The link that started the app, which the router starts at. In
        // every update, since each sends the whole set.
        initialURL?.let { props["initialURL"] = it }
        return props
    }

    // Settings > Accessibility > Remove animations sets the animator
    // duration scale to 0, as does turning animations off in the developer
    // options.
    private fun reduceMotion(): Boolean =
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

    // Medium or high contrast (Android 14), or high contrast text (Android 16):
    // the closest Android has to iOS's Increase Contrast.
    private fun increaseContrast(): Boolean =
        (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            getSystemService(UiModeManager::class.java).contrast > 0f) ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA &&
                getSystemService(AccessibilityManager::class.java).isHighContrastTextEnabled)

    // Tells the app where it is now (LynxAppState). Lynx itself tells the
    // app's code nothing when it leaves the screen or comes back.
    private fun sendAppState(state: String) {
        if (appState == state) return
        appState = state
        sendGlobalProps()
    }

    override fun onStart() {
        super.onStart()
        sendAppState("inactive")
    }

    // Lynx pauses timers and animations in the background and fires the
    // page's visibility events from these.
    override fun onResume() {
        super.onResume()
        lynxView.onEnterForeground()
        resumed = true
        // After the timers resume, so what the app starts on its return runs.
        sendAppState(if (topResumed) "active" else "inactive")
        // Back from a Custom Tab without its redirect: the person closed it.
        // Android says nothing else when a Custom Tab closes.
        webAuthSession?.takeIf { it.opened }?.let {
            webAuthSession = null
            it.done(WebAuthModule.Result.Canceled)
        }
    }

    // Android 10 and later: whether this is the resumed activity that has the
    // focus, which changes without a pause in split screen. Called after
    // onResume and before onPause, so it only moves a resumed activity
    // between "active" and "inactive".
    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        topResumed = isTopResumedActivity
        if (resumed) sendAppState(if (isTopResumedActivity) "active" else "inactive")
    }

    override fun onPause() {
        resumed = false
        // Before Lynx pauses the timers, so the app hears it on its way out.
        sendAppState("inactive")
        lynxView.onEnterBackground()
        webAuthSession?.opened = true
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        (imageRequest ?: lostImageRequest)?.save(outState)
        // angular-lynx:file-picker
        (documentRequest ?: lostDocumentRequest)?.save(outState)
        // /angular-lynx:file-picker
        // angular-lynx:calendar
        if (calendarEditorOpen || lostCalendarEditor) CalendarModule.saveOpen(outState)
        // /angular-lynx:calendar
    }

    override fun onStop() {
        sendAppState("background")
        super.onStop()
    }

    override fun onDestroy() {
        // A recreated activity that ends before the result it restored came
        // stops the runtime's recover() waiting for it. Until then it waits:
        // Android hands an activity the result of what it opened whenever
        // that closes or ends, a canceled one included, whether the activity
        // is resumed behind the translucent Photo Picker or on top beside
        // the camera, document picker or calendar editor in multi-window.
        lostImageRequest?.let { ImagePickerModule.lostLeft(it, isFinishing) }
        // angular-lynx:file-picker
        lostDocumentRequest?.let { FilePickerModule.lostLeft(it, isFinishing) }
        // /angular-lynx:file-picker
        // angular-lynx:calendar
        if (lostCalendarEditor) CalendarModule.lostLeft()
        // /angular-lynx:calendar
        // A result that came, and that no runtime has taken yet, waits only
        // for the activity Android recreates in this one's place. When this
        // one is finishing, none will be, so each is let go, and a later
        // launch in the same process can't recover() it.
        if (isFinishing) ImagePickerModule.forgetLost()
        // angular-lynx:file-picker
        if (isFinishing) FilePickerModule.forgetLost()
        // /angular-lynx:file-picker
        // angular-lynx:calendar
        if (isFinishing) CalendarModule.forgetLost()
        // /angular-lynx:calendar
        // angular-lynx:share-target
        // Only this activity's own: a recreated one has set its own already.
        if (ShareTargetModule.arrived === shareArrived) ShareTargetModule.arrived = null
        // /angular-lynx:share-target
        engineThreadHint?.close()
        networkStatus?.close()
        contentResolver.unregisterContentObserver(animationScaleObserver)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            (contrastListener as UiModeManager.ContrastChangeListener?)?.let {
                getSystemService(UiModeManager::class.java).removeContrastChangeListener(it)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            (highContrastTextListener as AccessibilityManager.HighContrastTextStateChangeListener?)?.let {
                getSystemService(AccessibilityManager::class.java).removeHighContrastTextStateChangeListener(it)
            }
        }
        splashTimeout.removeCallbacksAndMessages(null)
        lynxView.destroy()
        super.onDestroy()
    }

    private companion object {
        const val TAG = "AngularLynxShell"

        // BarcodeScannerModule and BluetoothModule, and their NAMEs, which
        // this file can't refer to (see onCreate). The classes are in the
        // shell's own package, which is fixed whatever the app's
        // applicationId.
        const val BARCODE_SCANNER_MODULE_CLASS = "dev.angularlynx.shell.BarcodeScannerModule"
        const val BARCODE_SCANNER_MODULE = "AngularLynxBarcodeScanner"
        const val BLUETOOTH_MODULE_CLASS = "dev.angularlynx.shell.BluetoothModule"
        const val BLUETOOTH_MODULE = "AngularLynxBluetooth"

        /**
         * The module class named [className], or null when the generator
         * left it out of this app.
         */
        fun optionalModule(className: String): Class<out LynxModule>? =
            try {
                Class.forName(className).asSubclass(LynxModule::class.java)
            } catch (_: ClassNotFoundException) {
                null
            }

        // The longest the splash screen waits for the app (see onCreate),
        // and its fade, as long as the iOS shell's.
        const val SPLASH_TIMEOUT_MS = 5_000L
        const val SPLASH_FADE_MS = 250L
    }
}
