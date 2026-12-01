import path from 'node:path';
import { defineConfig } from '@rspress/core';
import { pluginSass } from '@rsbuild/plugin-sass';
import {
  transformerNotationDiff,
  transformerNotationFocus,
  transformerNotationHighlight,
} from '@shikijs/transformers';
import mermaid from 'rspress-plugin-mermaid';

export default defineConfig({
  plugins: [
    mermaid({
      // Mermaid 12 draws flowcharts, sequence and state diagrams in its new
      // "neo" look, which also wraps flowchart labels at 120px and lays state
      // diagrams out with ELK. Keep the look the diagrams were drawn in, as
      // Mermaid 10 drew it.
      mermaidConfig: {
        flowchart: { look: 'classic', wrappingWidth: 200 },
        sequence: { look: 'classic' },
        state: { look: 'classic', layout: 'dagre' },
      },
    }),
  ],
  root: 'docs',
  title: 'AngularLynx',
  description:
    'Build native iOS and Android apps with Angular, rendered by Lynx',
  icon: '/logo.png',
  logo: {
    light: '/logo.png',
    dark: '/logo.png',
  },
  logoText: 'AngularLynx',
  lang: 'en',
  markdown: {
    globalComponents: [path.join(__dirname, 'src/components/go/go.tsx')],
    shiki: {
      transformers: [
        transformerNotationDiff(),
        transformerNotationFocus(),
        transformerNotationHighlight(),
      ],
    },
  },
  route: {
    cleanUrls: true,
  },
  themeConfig: {
    socialLinks: [
      {
        // Rspress renders this markup in place of its built-in GitHub SVG.
        icon: { svg: '<i class="fa-brands fa-github" aria-hidden="true"></i>' },
        content: 'https://github.com/Blotch-Smart-Frames/AngularLynx',
        mode: 'link',
      },
    ],
    // No `footer.message`: the home page's footer is the theme's own
    // HomeFooter component (src/components/home-footer).
    nav: [
      {
        text: 'Guide',
        link: '/guide/quick-start',
        // Highlight Guide on every guide page, as API is on every API page,
        // so readers can tell which half of the docs they're in.
        activeMatch: '^/guide/',
      },
      {
        text: 'API',
        link: '/api/',
      },
      {
        // The components come from @blotch/ui and the @blotch/dolan CLI copies
        // them in, so neither package name describes what readers find here.
        text: 'UI Components',
        link: '/dolan/',
      },
      {
        text: 'Examples',
        link: '/examples/',
      },
    ],
    sidebar: {
      // Same groups, in the same order, as the list on the overview page.
      '/dolan/': [
        { text: 'Overview', link: '/dolan/' },
        { text: 'Theming', link: '/dolan/theming' },
        { text: 'Dynamic Color', link: '/dolan/dynamic-color' },
        {
          text: 'CLI',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/dolan/cli/' },
            { text: 'Components', link: '/dolan/cli/components' },
            { text: 'Updates', link: '/dolan/cli/updates' },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'General' },
        { text: 'Button', link: '/dolan/button' },
        { text: 'Button Group', link: '/dolan/button-group' },
        { text: 'Copy Button', link: '/dolan/copy-button' },
        { text: 'Icon', link: '/dolan/icon' },
        { text: 'Typography', link: '/dolan/typography' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Layout' },
        { text: 'Card', link: '/dolan/card' },
        { text: 'Separator', link: '/dolan/separator' },
        { text: 'Accordion', link: '/dolan/accordion' },
        { text: 'Collapsible', link: '/dolan/collapsible' },
        { text: 'Tabs', link: '/dolan/tabs' },
        { text: 'Aspect Ratio', link: '/dolan/aspect-ratio' },
        { text: 'Scroll Area', link: '/dolan/scroll-area' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Liquid Glass' },
        { text: 'Glass', link: '/dolan/glass' },
        { text: 'Glass Buttons', link: '/dolan/button#glass' },
        { text: 'Dock', link: '/dolan/dock' },
        { text: 'Navigation Bar', link: '/dolan/navigation-bar' },
        { text: 'Toolbar', link: '/dolan/toolbar' },
        { text: 'Search Field', link: '/dolan/search-field' },
        { text: 'Menu', link: '/dolan/menu' },
        { text: 'Context Menu', link: '/dolan/context-menu' },
        { text: 'Glass Sheets', link: '/dolan/bottom-sheet#glass' },
        { text: 'Popover', link: '/dolan/popover' },
        { text: 'Glass Switch', link: '/dolan/switch#glass' },
        { text: 'Glass Slider', link: '/dolan/slider#glass' },
        { text: 'Glass Alert Dialog', link: '/dolan/alert-dialog#glass' },
        {
          text: 'Segmented Control',
          link: '/dolan/toggle#segmented-control',
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Navigation' },
        { text: 'Nav Drawer', link: '/dolan/nav-drawer' },
        { text: 'Tab Bar', link: '/dolan/tab-bar' },
        { text: 'Pagination', link: '/dolan/pagination' },
        { text: 'Wizard', link: '/dolan/wizard' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Data Display' },
        { text: 'Avatar', link: '/dolan/avatar' },
        { text: 'Badge', link: '/dolan/badge' },
        { text: 'List', link: '/dolan/list' },
        { text: 'Chart', link: '/dolan/chart' },
        { text: 'Chart Colors', link: '/dolan/chart-colors' },
        { text: 'Line Chart', link: '/dolan/line-chart' },
        { text: 'Area Chart', link: '/dolan/area-chart' },
        { text: 'Bar Chart', link: '/dolan/bar-chart' },
        { text: 'Scatter Chart', link: '/dolan/scatter-chart' },
        { text: 'Candlestick Chart', link: '/dolan/candlestick-chart' },
        { text: 'Progress', link: '/dolan/progress' },
        { text: 'Skeleton', link: '/dolan/skeleton' },
        { text: 'Spinner', link: '/dolan/spinner' },
        { text: 'Empty State', link: '/dolan/empty-state' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Forms' },
        { text: 'Input', link: '/dolan/input' },
        { text: 'Textarea', link: '/dolan/textarea' },
        { text: 'Label', link: '/dolan/label' },
        { text: 'Checkbox', link: '/dolan/checkbox' },
        { text: 'Radio Group', link: '/dolan/radio-group' },
        { text: 'Select', link: '/dolan/select' },
        { text: 'Multi Select', link: '/dolan/multi-select' },
        { text: 'Slider', link: '/dolan/slider' },
        { text: 'Switch', link: '/dolan/switch' },
        { text: 'Toggle', link: '/dolan/toggle' },
        { text: 'Calendar', link: '/dolan/calendar' },
        { text: 'Date Picker', link: '/dolan/date-picker' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Feedback' },
        { text: 'Alert', link: '/dolan/alert' },
        { text: 'Alert Dialog', link: '/dolan/alert-dialog' },
        { text: 'Dialog', link: '/dolan/dialog' },
        { text: 'Bottom Sheet', link: '/dolan/bottom-sheet' },
        { text: 'Sheet', link: '/dolan/sheet' },
        { text: 'Action Sheet', link: '/dolan/action-sheet' },
        { text: 'Toast', link: '/dolan/toast' },
      ],
      // The Guide reads in order: get an app running, understand how Lynx
      // runs it, build and style the UI, then debug, test and ship it.
      '/guide/': [
        { sectionHeaderText: 'Get Started' },
        { text: 'What is AngularLynx?', link: '/guide/introduction' },
        { text: 'Quick Start', link: '/guide/quick-start' },
        { text: 'Tutorial: Build a Todo App', link: '/guide/tutorial' },
        { text: 'Coming from Web Angular', link: '/guide/coming-from-web' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Core Concepts' },
        { text: 'How a Lynx App Runs', link: '/guide/concepts/how-it-runs' },
        { text: 'Threads', link: '/guide/concepts/threads' },
        { text: 'Signals', link: '/guide/concepts/signals' },
        {
          text: 'The JavaScript Environment',
          link: '/guide/concepts/javascript-environment',
        },
        { text: 'Glossary', link: '/guide/glossary' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Build the UI' },
        { text: 'Elements and Layout', link: '/guide/elements/' },
        { text: 'Taps and Events', link: '/guide/elements/event-handling' },
        { text: 'Gestures', link: '/guide/gestures/' },
        {
          text: 'Canvas',
          collapsed: true,
          items: [
            { text: 'Draw on a Canvas', link: '/guide/canvas/' },
            { text: 'Draw in 3D', link: '/guide/canvas/3d' },
            { text: 'Images, Videos and Saving', link: '/guide/canvas/media' },
          ],
        },
        { text: 'Content Projection', link: '/guide/content-projection' },
        { text: 'Dialogs and Overlays', link: '/guide/overlays' },
        { text: 'Forms', link: '/guide/forms' },
        { text: 'Accessibility', link: '/guide/accessibility' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Style' },
        {
          text: 'CSS on Lynx',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/styling/' },
            { text: 'Text Inheritance', link: '/guide/styling/inheritance' },
            {
              text: 'Component Styles',
              link: '/guide/styling/component-styles',
            },
          ],
        },
        { text: 'Tailwind CSS', link: '/guide/tailwindcss' },
        { text: 'CSS Modules', link: '/guide/css-modules' },
        { text: 'Dark Mode', link: '/guide/dark-mode' },
        { text: 'Custom Fonts', link: '/guide/custom-fonts/' },
        { text: 'Safe Area', link: '/guide/safe-area' },
        { text: 'Adaptive Layouts', link: '/guide/adaptive-layouts' },
        {
          text: 'Animations',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/animations/' },
            {
              text: 'Animate from Code',
              link: '/guide/animations/programmatic',
            },
            {
              text: 'Enter and Leave Transitions',
              link: '/guide/animations/enter-leave',
            },
            {
              text: 'Enter and Leave with LynxTransition',
              link: '/guide/animations/lynx-transition',
            },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'App Features' },
        {
          text: 'Routing',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/routing/' },
            { text: 'Slide Screens In and Out', link: '/guide/routing/stack' },
            { text: 'Keep Each Tab Alive', link: '/guide/routing/tabs' },
          ],
        },
        { text: 'HTTP Requests', link: '/guide/http' },
        { text: 'Share Code with a Web App', link: '/guide/sharing-code' },
        { text: 'Sign In with a Web Page', link: '/guide/web-sign-in' },
        { text: 'Open Links Outside the App', link: '/guide/open-links' },
        { text: 'Open the App from a Link', link: '/guide/deep-links' },
        {
          text: 'Shortcuts for Siri and the App Icon',
          link: '/guide/shortcuts',
        },
        {
          text: 'Keep Data After the App Closes',
          link: '/guide/persistent-storage',
        },
        { text: 'Pick a Photo', link: '/guide/image-picker' },
        { text: 'Share Files and Links', link: '/guide/share' },
        { text: '@defer', link: '/guide/defer' },
        { text: 'Visibility Detection', link: '/guide/exposure' },
        {
          text: 'Internationalization',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/i18n/' },
            { text: 'Read and Switch the Locale', link: '/guide/i18n/locale' },
            { text: 'Use Intl', link: '/guide/i18n/intl' },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Debug & Test' },
        { text: 'Debugging', link: '/guide/debugging' },
        { text: 'Handling Errors', link: '/guide/error-handling' },
        { text: 'Profiling', link: '/guide/profiling' },
        { text: 'Benchmarks', link: '/guide/benchmarks' },
        {
          text: 'Testing',
          collapsed: true,
          items: [
            { text: 'Getting Started', link: '/guide/testing/' },
            { text: 'Testing Patterns', link: '/guide/testing/patterns' },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Ship' },
        { text: 'Build Your App', link: '/guide/building-for-production' },
        {
          text: 'Run on iOS and Android',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/native-apps/' },
            {
              text: 'Simulators and Phones',
              link: '/guide/native-apps/devices',
            },
            { text: 'App Identity', link: '/guide/native-apps/app-identity' },
            {
              text: 'Turn On Device Features',
              link: '/guide/native-apps/device-features',
            },
            { text: 'Permissions', link: '/guide/native-apps/permissions' },
            { text: 'Eject', link: '/guide/native-apps/eject' },
          ],
        },
        {
          text: 'Add Native Code',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/native-plugins/' },
            {
              text: 'Write a Native Module',
              link: '/guide/native-plugins/modules',
            },
            {
              text: 'Write a Native Element',
              link: '/guide/native-plugins/elements',
            },
            {
              text: 'Show Children in a Sheet',
              link: '/guide/native-plugins/hosted-children',
            },
            {
              text: 'Publish a Plugin',
              link: '/guide/native-plugins/publish',
            },
          ],
        },
        { text: 'Publish to the App Stores', link: '/guide/publishing' },
        {
          text: 'Embed in a Native App',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/guide/embedding/' },
            {
              text: 'Back Button, Memory and Splash',
              link: '/guide/embedding/shell-module',
            },
            {
              text: 'Connect Native Features',
              link: '/guide/embedding/app-features',
            },
            {
              text: 'Pass Data from Native',
              link: '/guide/embedding/host-data',
            },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Advanced' },
        { text: 'Main-Thread Scripts', link: '/guide/main-thread/' },
        { text: 'Multi-Page Apps', link: '/guide/multi-page' },
        { text: 'Share State Between Pages', link: '/guide/session-storage' },
        { text: 'Measure Text', link: '/guide/text-measurement' },
        { text: 'Call Element Methods', link: '/guide/selector-query' },
        { text: 'Renderer Internals', link: '/guide/renderer-architecture' },
      ],
      // The API reference has its own sidebar, as on lynxjs.org, so the Guide
      // sidebar stays short enough to scan.
      '/api/': [
        { text: 'Overview', link: '/api/' },
        { dividerType: 'solid' },
        { sectionHeaderText: '@blotch/angular-lynx' },
        { text: 'Package Overview', link: '/api/angular-lynx/' },
        {
          text: 'App Setup',
          collapsed: false,
          items: [
            { text: 'Bootstrap', link: '/api/angular-lynx/bootstrap' },
            {
              text: 'Routing',
              collapsed: true,
              items: [
                { text: 'Overview', link: '/api/angular-lynx/routing/' },
                {
                  text: 'Stack Outlet',
                  link: '/api/angular-lynx/routing/stack-outlet',
                },
                {
                  text: 'Tab Outlet',
                  link: '/api/angular-lynx/routing/tab-outlet',
                },
                {
                  text: 'Location and Route Reuse',
                  link: '/api/angular-lynx/routing/location',
                },
              ],
            },
            {
              text: 'Elements',
              collapsed: true,
              items: [
                { text: 'Overview', link: '/api/angular-lynx/elements/' },
                {
                  text: 'Host and Native Elements',
                  link: '/api/angular-lynx/elements/host-and-native',
                },
                {
                  text: 'Form Accessors',
                  link: '/api/angular-lynx/elements/form-accessors',
                },
              ],
            },
            {
              text: 'Element Events',
              link: '/api/angular-lynx/element-events',
            },
            { text: 'Animation', link: '/api/angular-lynx/animation' },
          ],
        },
        {
          text: 'Device',
          collapsed: true,
          items: [
            { text: 'LynxTheme', link: '/api/angular-lynx/device/theme' },
            {
              text: 'LynxSafeArea',
              link: '/api/angular-lynx/device/safe-area',
            },
            { text: 'LynxViewport', link: '/api/angular-lynx/device/viewport' },
            { text: 'LynxLocale', link: '/api/angular-lynx/device/locale' },
            {
              text: 'LynxSystemInfo',
              link: '/api/angular-lynx/device/system-info',
            },
            {
              text: 'LynxAppState',
              link: '/api/angular-lynx/device/app-state',
            },
            { text: 'LynxNetwork', link: '/api/angular-lynx/device/network' },
            {
              text: 'LynxClipboard',
              link: '/api/angular-lynx/device/clipboard',
            },
            { text: 'LynxHaptics', link: '/api/angular-lynx/device/haptics' },
          ],
        },
        {
          text: 'Sensors and Hardware',
          collapsed: true,
          items: [
            {
              text: 'LynxBluetooth',
              link: '/api/angular-lynx/hardware/bluetooth',
            },
            { text: 'LynxNfc', link: '/api/angular-lynx/hardware/nfc' },
            {
              text: 'LynxGeolocation',
              link: '/api/angular-lynx/hardware/geolocation',
            },
            { text: 'LynxMotion', link: '/api/angular-lynx/hardware/motion' },
            {
              text: 'LynxBiometrics',
              link: '/api/angular-lynx/hardware/biometrics',
            },
            {
              text: 'LynxBarcodeScanner',
              link: '/api/angular-lynx/hardware/barcode-scanner',
            },
            {
              text: 'LynxAudioRecorder',
              link: '/api/angular-lynx/hardware/audio-recorder',
            },
            { text: 'LynxWifi', link: '/api/angular-lynx/hardware/wifi' },
          ],
        },
        {
          text: 'Photos, Files and People',
          collapsed: true,
          items: [
            {
              text: 'LynxImagePicker',
              link: '/api/angular-lynx/media/image-picker',
            },
            {
              text: 'LynxPhotoLibrary',
              link: '/api/angular-lynx/media/photo-library',
            },
            {
              text: 'LynxFilePicker',
              link: '/api/angular-lynx/media/file-picker',
            },
            { text: 'LynxContacts', link: '/api/angular-lynx/media/contacts' },
            { text: 'LynxCalendar', link: '/api/angular-lynx/media/calendar' },
          ],
        },
        {
          text: 'Sharing and Links',
          collapsed: true,
          items: [
            { text: 'LynxShare', link: '/api/angular-lynx/sharing/share' },
            {
              text: 'LynxShareTarget',
              link: '/api/angular-lynx/sharing/share-target',
            },
            { text: 'LynxLinking', link: '/api/angular-lynx/sharing/linking' },
            {
              text: 'LynxShortcuts',
              link: '/api/angular-lynx/sharing/shortcuts',
            },
          ],
        },
        {
          text: 'Sign-in, Reviews and Ads',
          collapsed: true,
          items: [
            {
              text: 'LynxWebAuthSession',
              link: '/api/angular-lynx/accounts/web-auth-session',
            },
            {
              text: 'LynxAppleSignIn',
              link: '/api/angular-lynx/accounts/apple-sign-in',
            },
            {
              text: 'LynxStoreReview',
              link: '/api/angular-lynx/accounts/store-review',
            },
            {
              text: 'LynxTracking',
              link: '/api/angular-lynx/accounts/tracking',
            },
          ],
        },
        {
          text: 'App and Host',
          collapsed: true,
          items: [
            { text: 'Host Data', link: '/api/angular-lynx/host/host-data' },
            {
              text: 'LynxNativeModule',
              link: '/api/angular-lynx/host/native-module',
            },
            {
              text: 'LynxBackButton',
              link: '/api/angular-lynx/host/back-button',
            },
            {
              text: 'LynxSplashScreen',
              link: '/api/angular-lynx/host/splash-screen',
            },
            {
              text: 'reportFullyDrawn',
              link: '/api/angular-lynx/host/fully-drawn',
            },
          ],
        },
        {
          text: 'UI Services',
          collapsed: true,
          items: [
            {
              text: 'LynxAccessibility',
              link: '/api/angular-lynx/accessibility',
            },
            { text: 'LynxPortal', link: '/api/angular-lynx/portal' },
            { text: 'Exposure', link: '/api/angular-lynx/exposure' },
            { text: 'LynxFont', link: '/api/angular-lynx/fonts' },
            { text: 'LynxTextMeasure', link: '/api/angular-lynx/text-measure' },
            {
              text: 'LynxSessionStorage',
              link: '/api/angular-lynx/session-storage',
            },
            {
              text: 'LynxLocalStorage, LynxSecureStorage',
              link: '/api/angular-lynx/persistent-storage',
            },
            {
              text: 'LynxResourcePrefetch',
              link: '/api/angular-lynx/resource-prefetch',
            },
          ],
        },
        {
          text: 'Debugging',
          collapsed: true,
          items: [
            {
              text: 'Errors and Logging',
              link: '/api/angular-lynx/errors-and-logging',
            },
            { text: 'DevTools', link: '/api/angular-lynx/devtools' },
          ],
        },
        {
          text: 'Gestures',
          collapsed: true,
          items: [
            { text: 'Overview', link: '/api/gestures/' },
            { text: 'Gesture Types', link: '/api/gestures/gesture-types' },
            { text: 'Lifecycle', link: '/api/gestures/lifecycle' },
          ],
        },
        {
          text: 'Main Thread',
          collapsed: true,
          items: [
            { text: 'mainThreadFn', link: '/api/main-thread/main-thread-fn' },
            {
              text: 'LynxMainThreadEvent',
              link: '/api/main-thread/main-thread-event',
            },
            { text: 'MainThreadRef', link: '/api/main-thread/main-thread-ref' },
            {
              text: 'LynxMainThread',
              link: '/api/main-thread/main-thread-service',
            },
            { text: 'backgroundFn', link: '/api/main-thread/background-fn' },
          ],
        },
        { text: 'Schematics', link: '/api/schematics' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Tooling' },
        { text: '@blotch/angular-lynx-build', link: '/api/build/' },
        {
          text: '@blotch/angular-lynx-testing-library',
          link: '/api/testing-library/',
          collapsed: true,
          items: [
            { text: 'render()', link: '/api/testing-library/render' },
            { text: 'Queries', link: '/api/testing-library/queries' },
            { text: 'fireEvent', link: '/api/testing-library/fire-event' },
            {
              text: 'Event Reference',
              link: '/api/testing-library/event-reference',
            },
            {
              text: 'Device Fakes',
              link: '/api/testing-library/fakes/',
              collapsed: true,
              items: [
                {
                  text: 'Device and Host',
                  link: '/api/testing-library/fakes/device',
                },
                {
                  text: 'Bluetooth, NFC and Wi-Fi',
                  link: '/api/testing-library/fakes/connectivity',
                },
                {
                  text: 'Sensors and Microphone',
                  link: '/api/testing-library/fakes/sensors',
                },
                {
                  text: 'Camera, Photos and Files',
                  link: '/api/testing-library/fakes/media',
                },
                {
                  text: 'Contacts and Calendar',
                  link: '/api/testing-library/fakes/people',
                },
                {
                  text: 'Sharing and Links',
                  link: '/api/testing-library/fakes/sharing',
                },
                {
                  text: 'Sign-in, Reviews and Tracking',
                  link: '/api/testing-library/fakes/accounts',
                },
              ],
            },
          ],
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Elements' },
        { text: '<view>', link: '/api/elements/view' },
        { text: '<text>', link: '/api/elements/text' },
        { text: '<image>', link: '/api/elements/image' },
        { text: '<scroll-view>', link: '/api/elements/scroll-view' },
        { text: '<list>', link: '/api/elements/list' },
        { text: '<input>', link: '/api/elements/input' },
        { text: '<textarea>', link: '/api/elements/textarea' },
        { text: '<overlay>', link: '/api/elements/overlay' },
        { text: '<refresh>', link: '/api/elements/refresh' },
        {
          text: '<scroll-coordinator>',
          link: '/api/elements/scroll-coordinator',
        },
        { text: '<viewpager>', link: '/api/elements/viewpager' },
        { text: '<frame>', link: '/api/elements/frame' },
        { text: '<block>', link: '/api/elements/block' },
        { text: '<svg>', link: '/api/elements/svg' },
        { text: '<canvas>', link: '/api/elements/canvas' },
        { text: '<blur-view>', link: '/api/elements/blur-view' },
        { text: '<video>', link: '/api/elements/video' },
        { text: '<webview>', link: '/api/elements/webview' },
        {
          text: '<apple-sign-in-button>',
          link: '/api/elements/apple-sign-in-button',
        },
        { text: '<title-bar-view>', link: '/api/elements/title-bar-view' },
        { text: '<cover-view>', link: '/api/elements/cover-view' },
      ],
      '/examples/': [
        { text: 'Overview', link: '/examples/' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Showcase' },
        { text: 'Facet: a gem atlas', link: '/examples/showcase' },
        {
          text: 'Orrery: the solar system',
          link: '/examples/solar-system',
        },
        { text: 'Darkroom: a film photo editor', link: '/examples/darkroom' },
        { text: 'Par Avion: a chat app', link: '/examples/chat' },
        { text: 'Vitrine: a museum collection', link: '/examples/museum' },
        {
          text: 'Furniture shop: the Lynx tutorial app',
          link: '/examples/furniture-shop',
        },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Getting Started' },
        { text: 'Hello World', link: '/examples/hello-world' },
        { text: 'Counter', link: '/examples/counter' },
        { text: 'Todo List', link: '/examples/todo-list' },
        { text: 'Form Input', link: '/examples/form-input' },
        { text: 'Signal Forms', link: '/examples/forms' },
        { text: 'Web Tags', link: '/examples/web-tags' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'App Patterns' },
        { text: 'Settings Page', link: '/examples/settings-page' },
        { text: 'User Profile', link: '/examples/user-profile' },
        { text: 'Notification Center', link: '/examples/notification-center' },
        { text: 'Checkout Form', link: '/examples/checkout-form' },
        { text: 'FAQ / Help Center', link: '/examples/faq-help-center' },
        { text: 'Loading States', link: '/examples/loading-states' },
        { text: 'Task Manager', link: '/examples/task-manager' },
        { text: 'Media Player', link: '/examples/media-player' },
        { text: 'Onboarding Wizard', link: '/examples/onboarding-wizard' },
        { text: 'Contact List', link: '/examples/contact-list' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Layout & Scrolling' },
        { text: 'Infinite Scroll', link: '/examples/infinite-scroll' },
        { text: 'Pull to Refresh', link: '/examples/pull-to-refresh' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Interaction' },
        { text: 'Gestures', link: '/examples/gestures' },
        { text: 'Modal Dialog', link: '/examples/modal-dialog' },
        { text: 'Main-Thread Scripts', link: '/examples/main-thread' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Animation' },
        { text: 'Animations', link: '/examples/animations' },
        { text: 'Enter and Leave Transitions', link: '/examples/transitions' },
        { text: 'Stack Navigation', link: '/examples/stack-navigation' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Styling' },
        { text: 'CSS Modules', link: '/examples/css-modules' },
        { text: 'Custom Fonts', link: '/examples/custom-fonts' },
        { text: 'Tailwind CSS 4', link: '/examples/tailwind-4' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Data & State' },
        { text: 'Host Data', link: '/examples/data-flow' },
        { text: 'Session Storage', link: '/examples/session-storage' },
        { text: 'Persistent Storage', link: '/examples/persistent-storage' },
        { dividerType: 'solid' },
        { sectionHeaderText: 'Platform' },
        { text: 'Defer Blocks', link: '/examples/defer' },
        { text: 'Deep Links', link: '/examples/deep-links' },
        { text: 'Linking', link: '/examples/linking' },
        { text: 'Shortcuts', link: '/examples/shortcuts' },
        { text: 'Native Plugin', link: '/examples/native-plugin' },
        { text: 'Splash Screen', link: '/examples/splash-screen' },
        { text: 'Error Boundary', link: '/examples/error-boundary' },
        { text: 'Error Handling', link: '/examples/error-handling' },
        { text: 'Internationalization', link: '/examples/i18n' },
        { text: 'SSR', link: '/examples/ssr' },
        { text: 'Multi-Page', link: '/examples/multi-page' },
      ],
    },
  },
  builderConfig: {
    plugins: [pluginSass()],
    html: {
      // Font Awesome Pro, from Blotch's CDN: the site's icons, including the
      // ones theme/icons.tsx swaps in for Rspress's. It goes in the HTML
      // template rather than Rspress's `head` option, which only reaches the
      // pages `rspress build` renders and so leaves `rspress dev` without it.
      tags: [
        {
          tag: 'link',
          attrs: {
            rel: 'stylesheet',
            href: 'https://cdn.blotch.app/fonts/font-awesome/css/all.min.css',
          },
        },
      ],
    },
    // `<Go>` imports Lynx for Web (`@lynx-js/web-core/client`, which brings its
    // own CSS) when a preview first mounts, and the bundler emits its workers
    // and WebAssembly like any other chunk.
    source: {
      include: [/[\\/]node_modules[\\/]@lynx-js[\\/]go-web[\\/]/],
    },
    server: {
      open: 'http://localhost:<port>/',
    },
    tools: {
      rspack: {
        module: {
          rules: [
            // The benchmark results the performance charts read
            // (src/components/benchmarks), as text.
            { test: /\.csv$/, type: 'asset/source' },
          ],
        },
      },
    },
  },
});
