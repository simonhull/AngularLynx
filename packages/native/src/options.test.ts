import { describe, expect, it } from 'vitest';

import {
  NativeConfigError,
  type NativePluginOptions,
  compact,
  resolveAppOptions,
} from './options.ts';
import { PERMISSION_MAP } from './permissions.ts';

const defaults = { projectName: 'my-app', packageVersion: '0.0.0' };

describe('resolveAppOptions', () => {
  it('derives every value from the project when nothing is set', () => {
    expect(resolveAppOptions({}, defaults)).toEqual({
      name: 'my-app',
      id: 'com.example.myapp',
      version: '1.0.0',
      buildNumber: 1,
      orientation: 'portrait',
      edgeToEdge: true,
      textScaling: { enabled: true },
      permissions: {},
      filePicker: false,
      fileSharing: false,
      storeReview: false,
      calendar: false,
      signInWithApple: false,
      shareTarget: undefined,
      wifi: { join: false, readCurrentNetwork: false },
      motion: false,
      backgroundAudio: false,
      backgroundLocation: false,
      deepLinkSchemes: [],
      appLinkDomains: [],
      canOpenURLSchemes: ['http', 'https', 'mailto', 'tel', 'sms'],
      shortcuts: [],
      icon: undefined,
      splash: { light: {}, dark: {} },
      productName: 'myapp',
      nativePlugins: [],
      artifactName: 'my-app',
      ios: {},
      android: {},
    });
  });

  it('keeps the native plugins as listed, and rejects anything but entries with a path', () => {
    const greeter = { path: 'native/greeter', ios: {} };
    // As listed: compact() would drop ios: {}, which takes ios/ as the
    // sources, where no ios adds nothing.
    expect(
      resolveAppOptions({ nativePlugins: [greeter] }, defaults).nativePlugins,
    ).toEqual([greeter]);
    const list = (nativePlugins: unknown) => () =>
      resolveAppOptions(
        { nativePlugins: nativePlugins as NativePluginOptions[] },
        defaults,
      );
    expect(list('native/greeter')).toThrow(
      new NativeConfigError(
        'nativePlugins must list the app\'s plugins, e.g. [{ "path": "native/greeter", "ios": { "modules": { "Greeter": "GreeterModule" } } }].',
      ),
    );
    // Read as given: compact() drops an empty object, which would then pass
    // as no plugins rather than be rejected.
    expect(list({})).toThrow("nativePlugins must list the app's plugins");
    // The folder alone, as the list was while each plugin had a file
    // describing it.
    expect(list(['native/greeter'])).toThrow(
      'nativePlugins entry "native/greeter" is a folder alone. Give each plugin as an object with its folder as path',
    );
    for (const entry of [null, [], {}, { path: '' }, { path: 1 }]) {
      expect(list([entry])).toThrow(
        'nativePlugins must give each plugin as an object with its folder, relative to the project root, as path',
      );
    }
  });

  it('uses package.json version unless it is the 0.0.0 from ng new', () => {
    expect(
      resolveAppOptions({}, { ...defaults, packageVersion: '2.3.1' }).version,
    ).toBe('2.3.1');
    expect(
      resolveAppOptions({}, { ...defaults, packageVersion: '2.0.0-beta.1' })
        .version,
    ).toBe('1.0.0');
  });

  it('turns the app name into a product name and an artifact name', () => {
    const app = resolveAppOptions({ appName: '  My Cool App!  ' }, defaults);
    expect(app.name).toBe('My Cool App!');
    expect(app.productName).toBe('MyCoolApp');
    expect(app.artifactName).toBe('my-cool-app');
  });

  it('falls back to App/app when the name has no letters or digits', () => {
    const app = resolveAppOptions({ appName: '日記' }, defaults);
    expect(app.productName).toBe('App');
    expect(app.artifactName).toBe('app');
  });

  it('starts a default ID segment with a letter', () => {
    expect(resolveAppOptions({}, { projectName: '2048' }).id).toBe(
      'com.example.app2048',
    );
  });

  it.each([
    ['com.example.my_app', 'underscores'],
    ['com.example.my-app', 'hyphens'],
    ['myapp', 'a single segment'],
    ['com.1example.app', 'a segment starting with a digit'],
  ])('rejects the app ID %s (%s)', (appId) => {
    expect(() => resolveAppOptions({ appId }, defaults)).toThrow(
      NativeConfigError,
    );
  });

  it.each(['1.2.3.4', 'v1', '1.0-beta'])(
    'rejects the version %s',
    (version) => {
      expect(() => resolveAppOptions({ version }, defaults)).toThrow(/version/);
    },
  );

  it.each([0, 1.5, 2_100_000_001])(
    'rejects the build number %s',
    (buildNumber) => {
      expect(() => resolveAppOptions({ buildNumber }, defaults)).toThrow(
        /buildNumber/,
      );
    },
  );

  it('rejects an empty app name', () => {
    expect(() => resolveAppOptions({ appName: ' ' }, defaults)).toThrow(
      /appName/,
    );
  });

  it('takes each permission the generators know, with its reason', () => {
    const permissions = Object.fromEntries(
      Object.keys(PERMISSION_MAP).map((permission) => [permission, 'Why']),
    );
    expect(resolveAppOptions({ permissions }, defaults).permissions).toEqual(
      permissions,
    );
  });

  it('rejects unknown permissions and permissions without a reason', () => {
    expect(() =>
      resolveAppOptions({ permissions: { telepathy: 'x' } as never }, defaults),
    ).toThrow(/Unknown permission "telepathy"/);
    expect(() =>
      resolveAppOptions({ permissions: { camera: ' ' } }, defaults),
    ).toThrow(/permissions.camera/);
  });

  it('adds the schemes canOpenURL asks about after the ones always there, each once', () => {
    expect(
      resolveAppOptions(
        { canOpenURLSchemes: ['WhatsApp', 'whatsapp', 'HTTPS', 'instagram'] },
        defaults,
      ).canOpenURLSchemes,
    ).toEqual([
      'http',
      'https',
      'mailto',
      'tel',
      'sms',
      'whatsapp',
      'instagram',
    ]);
  });

  it('rejects a canOpenURL scheme that is not a scheme', () => {
    expect(() =>
      resolveAppOptions({ canOpenURLSchemes: ['whatsapp://'] }, defaults),
    ).toThrow(
      'canOpenURLSchemes entry "whatsapp://" is not a valid URL scheme. Give the scheme alone, without "://", e.g. "whatsapp".',
    );
  });

  it('rejects more canOpenURL schemes than iOS reads', () => {
    const schemes = (count: number) =>
      Array.from({ length: count }, (_, index) => `app${index}`);
    expect(
      resolveAppOptions({ canOpenURLSchemes: schemes(45) }, defaults)
        .canOpenURLSchemes,
    ).toHaveLength(50);
    expect(() =>
      resolveAppOptions({ canOpenURLSchemes: schemes(46) }, defaults),
    ).toThrow(
      'canOpenURLSchemes lists 51 schemes with the 5 always there (http, https, mailto, tel, sms). iOS reads no more than 50.',
    );
  });

  it('rejects invalid URL schemes', () => {
    expect(() =>
      resolveAppOptions({ deepLinkSchemes: ['my app'] }, defaults),
    ).toThrow(/deepLinkSchemes/);
    expect(
      resolveAppOptions({ deepLinkSchemes: ['my-app+x.y'] }, defaults)
        .deepLinkSchemes,
    ).toEqual(['my-app+x.y']);
  });

  it('keeps each app link domain once, in lowercase', () => {
    expect(
      resolveAppOptions(
        {
          appLinkDomains: [
            'Example.com',
            'example.com',
            '*.example.com',
            'shop.example.co.uk',
          ],
        },
        defaults,
      ).appLinkDomains,
    ).toEqual(['example.com', '*.example.com', 'shop.example.co.uk']);
  });

  it.each([
    'https://example.com',
    'example.com/orders',
    'example.com:8443',
    'localhost',
    'example.*.com',
    '-example.com',
    'example..com',
  ])('rejects the app link domain %s', (domain) => {
    expect(() =>
      resolveAppOptions({ appLinkDomains: [domain] }, defaults),
    ).toThrow(
      `appLinkDomains entry "${domain}" is not a domain. Give the host name alone, without https:// or a path, e.g. "example.com", or "*.example.com" for its subdomains.`,
    );
  });

  it('gives a shortcut a phrase from its title, and keeps the ones it has', () => {
    expect(
      resolveAppOptions(
        {
          shortcuts: [
            { id: 'refresh', title: '  Refresh  ' },
            {
              id: 'show-photos',
              title: 'Show photos',
              phrases: [' Show photos in {appName} ', 'Open {appName} photos'],
              route: '/photos',
              symbol: 'photo.on.rectangle',
            },
          ],
        },
        defaults,
      ).shortcuts,
    ).toEqual([
      { id: 'refresh', title: 'Refresh', phrases: ['Refresh in {appName}'] },
      {
        id: 'show-photos',
        title: 'Show photos',
        phrases: ['Show photos in {appName}', 'Open {appName} photos'],
        route: '/photos',
        symbol: 'photo.on.rectangle',
      },
    ]);
  });

  it('rejects more shortcuts than iOS takes', () => {
    const shortcuts = Array.from({ length: 11 }, (_, index) => ({
      id: `shortcut${index}`,
      title: `Shortcut ${index}`,
    }));
    expect(() => resolveAppOptions({ shortcuts }, defaults)).toThrow(
      'shortcuts lists 11. iOS takes no more than 10 from an app.',
    );
    expect(
      resolveAppOptions({ shortcuts: shortcuts.slice(1) }, defaults).shortcuts,
    ).toHaveLength(10);
  });

  it.each([
    ['show photos', 'a space'],
    ['1st', 'a digit first'],
    ['', 'nothing'],
    [undefined, 'no ID at all'],
  ])('rejects the shortcut ID %j: %s', (id) => {
    expect(() =>
      resolveAppOptions(
        { shortcuts: [{ id, title: 'Show photos' }] } as never,
        defaults,
      ),
    ).toThrow(/shortcuts\[0\]\.id .* is not valid/);
  });

  it('rejects two shortcuts whose IDs name the same Swift type and Android resource', () => {
    for (const ids of [
      ['refresh', 'refresh'],
      ['show-photos', 'show_photos'],
      ['refresh', 'Refresh'],
    ]) {
      expect(() =>
        resolveAppOptions(
          { shortcuts: ids.map((id) => ({ id, title: id })) },
          defaults,
        ),
      ).toThrow(/two entries with the id/);
    }
  });

  it('rejects a shortcut without a title on one line', () => {
    for (const title of ['', '   ', 'Show\nphotos', undefined]) {
      expect(() =>
        resolveAppOptions(
          { shortcuts: [{ id: 'photos', title }] } as never,
          defaults,
        ),
      ).toThrow('shortcuts "photos" needs a title on one line');
    }
  });

  it("rejects a phrase that doesn't name the app, which Siri wouldn't listen for", () => {
    for (const phrase of ['Show my photos', 'Show\n{appName}', 42]) {
      expect(() =>
        resolveAppOptions(
          {
            shortcuts: [
              { id: 'photos', title: 'Show photos', phrases: [phrase] },
            ],
          } as never,
          defaults,
        ),
      ).toThrow(/doesn't name the app/);
    }
  });

  it('rejects an empty list of phrases, and a phrase two shortcuts share', () => {
    expect(() =>
      resolveAppOptions(
        { shortcuts: [{ id: 'photos', title: 'Show photos', phrases: [] }] },
        defaults,
      ),
    ).toThrow('shortcuts "photos" has no phrases');
    expect(() =>
      resolveAppOptions(
        {
          shortcuts: [
            { id: 'photos', title: 'Photos', phrases: ['Open {appName}'] },
            { id: 'albums', title: 'Albums', phrases: ['open {appName}'] },
          ],
        },
        defaults,
      ),
    ).toThrow('shortcuts has the phrase "open {appName}" twice');
  });

  it('rejects a route that is not a path, and a symbol that is not an SF Symbol name', () => {
    for (const route of ['photos', 'https://example.com', 7]) {
      expect(() =>
        resolveAppOptions(
          { shortcuts: [{ id: 'photos', title: 'Photos', route }] } as never,
          defaults,
        ),
      ).toThrow(/has the route .* starting with "\/"/);
    }
    for (const symbol of ['photo on rectangle', 'photo..fill', 7]) {
      expect(() =>
        resolveAppOptions(
          { shortcuts: [{ id: 'photos', title: 'Photos', symbol }] } as never,
          defaults,
        ),
      ).toThrow(/is not an SF Symbol's name/);
    }
  });

  it("names an empty shortcut entry, which Angular CLI's undefined keys leave", () => {
    expect(() =>
      resolveAppOptions(
        { shortcuts: [{ id: undefined, title: undefined }] } as never,
        defaults,
      ),
    ).toThrow(/shortcuts\[0\]\.id/);
  });

  it('accepts an adaptive icon with a color or a PNG background', () => {
    for (const background of ['#111111', '#fff', 'bg.PNG']) {
      expect(
        resolveAppOptions(
          {
            icon: 'icon.png',
            android: { adaptiveIcon: { foreground: 'fg.png', background } },
          },
          defaults,
        ).android.adaptiveIcon,
      ).toEqual({ foreground: 'fg.png', background });
    }
  });

  it.each([
    [{ foreground: 'fg.png' }, /needs both a foreground/],
    [{ background: '#111111' }, /needs both a foreground/],
    [{ foreground: 'fg.png', background: '#1111' }, /neither a color/],
    [{ foreground: 'fg.png', background: 'navy' }, /neither a color/],
    [{ foreground: 'fg.png', background: 'bg.jpg' }, /neither a color/],
  ])('rejects the adaptive icon %j', (adaptiveIcon, message) => {
    expect(() =>
      resolveAppOptions(
        { icon: 'icon.png', android: { adaptiveIcon } },
        defaults,
      ),
    ).toThrow(message);
  });

  it('needs icon for the flat icon when the adaptive icon is set', () => {
    expect(() =>
      resolveAppOptions(
        {
          android: {
            adaptiveIcon: { foreground: 'fg.png', background: '#111111' },
          },
        },
        defaults,
      ),
    ).toThrow(
      new NativeConfigError(
        'android.adaptiveIcon needs icon too: Android 7 shows the flat icon made from it.',
      ),
    );
  });

  describe('splash', () => {
    const splash = (options: object) =>
      resolveAppOptions({ splash: options }, defaults).splash;

    it('gives dark mode the light image and color it leaves out', () => {
      expect(
        splash({
          image: 'splash.png',
          imageWidth: 200,
          backgroundColor: '#FFFFFF',
        }),
      ).toEqual({
        imageWidth: 200,
        light: { image: 'splash.png', backgroundColor: '#FFFFFF' },
        dark: { image: 'splash.png', backgroundColor: '#FFFFFF' },
      });
      expect(
        splash({
          image: 'splash.png',
          imageWidth: 200,
          backgroundColor: '#fff',
          dark: { image: 'splash-dark.png', backgroundColor: '#09090B' },
        }),
      ).toEqual({
        imageWidth: 200,
        light: { image: 'splash.png', backgroundColor: '#fff' },
        dark: { image: 'splash-dark.png', backgroundColor: '#09090B' },
      });
    });

    it('takes a color alone, for either mode', () => {
      expect(splash({ dark: { backgroundColor: '#000' } })).toEqual({
        light: { image: undefined, backgroundColor: undefined },
        dark: { image: undefined, backgroundColor: '#000' },
      });
    });

    it.each([
      [
        { image: 'splash.jpg', imageWidth: 100 },
        'splash.image "splash.jpg" is not a PNG file',
      ],
      [
        { image: 'a.png', imageWidth: 100, dark: { image: 'a.svg' } },
        'splash.dark.image "a.svg" is not a PNG file',
      ],
      [
        { backgroundColor: 'white' },
        'splash.backgroundColor "white" is not a color',
      ],
      [
        { dark: { backgroundColor: '#12345' } },
        'splash.dark.backgroundColor "#12345" is not a color',
      ],
      [
        { dark: { image: 'dark.png' } },
        'splash.dark.image needs splash.image too',
      ],
      [{ image: 'a.png' }, 'splash.imageWidth is missing'],
      [{ image: 'a.png', imageWidth: 0 }, 'splash.imageWidth 0 is not valid'],
      [
        { image: 'a.png', imageWidth: '200' },
        'splash.imageWidth 200 is not valid',
      ],
      [{ imageWidth: 200 }, 'splash.imageWidth needs splash.image'],
    ])('rejects %j', (options, message) => {
      expect(() => splash(options)).toThrow(message);
    });
  });

  it('turns text scaling off, or caps it', () => {
    const textScaling = (value: unknown) =>
      resolveAppOptions({ textScaling: value } as never, defaults).textScaling;
    expect(textScaling(true)).toEqual({ enabled: true });
    expect(textScaling(false)).toEqual({ enabled: false });
    expect(textScaling({})).toEqual({ enabled: true });
    expect(textScaling({ max: 1.6 })).toEqual({ enabled: true, max: 1.6 });
    expect(textScaling({ max: 1 })).toEqual({ enabled: true, max: 1 });
  });

  // Below 1 the default text would shrink.
  it.each([0.9, 0, -1, Number.POSITIVE_INFINITY, '1.5'])(
    'rejects a text scale cap of %s',
    (max) => {
      expect(() =>
        resolveAppOptions({ textScaling: { max } } as never, defaults),
      ).toThrow(/textScaling\.max .* is not valid/);
    },
  );

  it.each(['filePicker', 'fileSharing', 'signInWithApple'] as const)(
    'turns %s on only when it is true',
    (name) => {
      const resolve = (value: unknown) =>
        resolveAppOptions({ [name]: value } as never, defaults)[name];
      expect(resolve(undefined)).toBe(false);
      expect(resolve(false)).toBe(false);
      expect(resolve(true)).toBe(true);
    },
  );

  // The generators keep the module, or the Info.plist keys, for anything
  // truthy, so "false" would ship them.
  it.each([
    ['filePicker', 'false'],
    ['filePicker', 1],
    ['fileSharing', 'true'],
    ['signInWithApple', 'false'],
    ['signInWithApple', {}],
    ['fileSharing', {}],
  ])('rejects %s %j', (name, value) => {
    expect(() =>
      resolveAppOptions({ [name]: value } as never, defaults),
    ).toThrow(new RegExp(`${name} .* is not valid`));
  });

  it("turns wifi's parts on one by one", () => {
    const location = { location: 'Find your Wi-Fi network' };
    const wifi = (value: unknown) =>
      resolveAppOptions(
        { wifi: value, permissions: location } as never,
        defaults,
      ).wifi;
    expect(wifi(undefined)).toEqual({ join: false, readCurrentNetwork: false });
    expect(wifi({})).toEqual({ join: false, readCurrentNetwork: false });
    expect(wifi({ join: true })).toEqual({
      join: true,
      readCurrentNetwork: false,
    });
    expect(wifi({ readCurrentNetwork: true, join: false })).toEqual({
      join: false,
      readCurrentNetwork: true,
    });
  });

  it.each([true, 'join', null, ['join']])('rejects wifi %j', (value) => {
    expect(() => resolveAppOptions({ wifi: value } as never, defaults)).toThrow(
      /wifi .* is not valid\. Use an object/,
    );
  });

  it('rejects an unknown wifi option, and a part that is not a boolean', () => {
    expect(() =>
      resolveAppOptions({ wifi: { scan: true } } as never, defaults),
    ).toThrow(
      'Unknown wifi option "scan". Supported: join, readCurrentNetwork.',
    );
    expect(() =>
      resolveAppOptions({ wifi: { join: 'false' } } as never, defaults),
    ).toThrow(/wifi\.join "false" is not valid/);
  });

  // Both platforms give the network's name only to an app with the person's
  // location, and iOS asks with permissions.location's reason.
  it('rejects wifi.readCurrentNetwork without permissions.location', () => {
    expect(() =>
      resolveAppOptions({ wifi: { readCurrentNetwork: true } }, defaults),
    ).toThrow(/wifi\.readCurrentNetwork needs permissions\.location too/);
  });

  it('keeps the store review module only when storeReview is true', () => {
    const storeReview = (value: unknown) =>
      resolveAppOptions({ storeReview: value } as never, defaults).storeReview;
    expect(storeReview(undefined)).toBe(false);
    expect(storeReview(false)).toBe(false);
    expect(storeReview(true)).toBe(true);
  });

  // The generators keep the module for anything truthy, so "false" would
  // ship it.
  it.each(['false', 'true', 1, {}])('rejects storeReview %j', (value) => {
    expect(() =>
      resolveAppOptions({ storeReview: value } as never, defaults),
    ).toThrow(/storeReview .* is not valid/);
  });

  it('keeps the calendar module only when calendar is true', () => {
    const calendar = (value: unknown) =>
      resolveAppOptions({ calendar: value } as never, defaults).calendar;
    expect(calendar(undefined)).toBe(false);
    expect(calendar(false)).toBe(false);
    expect(calendar(true)).toBe(true);
  });

  it.each(['false', 'true', 1, {}])('rejects calendar %j', (value) => {
    expect(() =>
      resolveAppOptions({ calendar: value } as never, defaults),
    ).toThrow(/calendar .* is not valid/);
  });

  it('makes the app a share target only for the types shareTarget lists, each in lowercase once', () => {
    const shareTarget = (value: unknown) =>
      resolveAppOptions({ shareTarget: value } as never, defaults).shareTarget;
    expect(shareTarget(undefined)).toBeUndefined();
    expect(shareTarget(false)).toBeUndefined();
    expect(
      shareTarget({
        mimeTypes: [
          'text/plain',
          'Image/*',
          'image/*',
          '*/*',
          'application/vnd.ms-excel',
        ],
      }),
    ).toEqual({
      mimeTypes: ['text/plain', 'image/*', '*/*', 'application/vnd.ms-excel'],
    });
  });

  it.each([
    true,
    'image/*',
    { mimeTypes: [] },
    { mimeTypes: 'image/*' },
    { mimeTypes: [3] },
  ])('rejects shareTarget %j', (value) => {
    expect(() =>
      resolveAppOptions({ shareTarget: value } as never, defaults),
    ).toThrow(/shareTarget .* is not valid/);
  });

  it.each(['image', '*/png', 'image/', 'text/plain; charset=utf-8', ''])(
    'rejects the MIME type %j',
    (type) => {
      expect(() =>
        resolveAppOptions({ shareTarget: { mimeTypes: [type] } }, defaults),
      ).toThrow(/is not a MIME type/);
    },
  );

  it('keeps the motion module only when motion is true', () => {
    const motion = (value: unknown) =>
      resolveAppOptions({ motion: value } as never, defaults).motion;
    expect(motion(undefined)).toBe(false);
    expect(motion(false)).toBe(false);
    expect(motion(true)).toBe(true);
  });

  // The generators keep the module for anything truthy, so "false" would
  // ship it.
  it.each(['false', 'true', 1, {}])('rejects motion %j', (value) => {
    expect(() =>
      resolveAppOptions({ motion: value } as never, defaults),
    ).toThrow(/motion .* is not valid/);
  });

  it('plays in the background only when backgroundAudio is true', () => {
    const backgroundAudio = (value: unknown) =>
      resolveAppOptions({ backgroundAudio: value } as never, defaults)
        .backgroundAudio;
    expect(backgroundAudio(undefined)).toBe(false);
    expect(backgroundAudio(false)).toBe(false);
    expect(backgroundAudio(true)).toBe(true);
  });

  // The generators write the background mode and the service for anything
  // truthy, so "false" would ship them.
  it.each(['false', 'true', 1, {}])('rejects backgroundAudio %j', (value) => {
    expect(() =>
      resolveAppOptions({ backgroundAudio: value } as never, defaults),
    ).toThrow(/backgroundAudio .* is not valid/);
  });

  it('follows the phone in the background only when backgroundLocation is true', () => {
    const backgroundLocation = (value: unknown) =>
      resolveAppOptions(
        {
          backgroundLocation: value,
          permissions: { location: 'Follows your run' },
        } as never,
        defaults,
      ).backgroundLocation;
    expect(backgroundLocation(undefined)).toBe(false);
    expect(backgroundLocation(false)).toBe(false);
    expect(backgroundLocation(true)).toBe(true);
  });

  // As for backgroundAudio: the background mode and the service.
  it.each(['false', 'true', 1, {}])(
    'rejects backgroundLocation %j',
    (value) => {
      expect(() =>
        resolveAppOptions({ backgroundLocation: value } as never, defaults),
      ).toThrow(/backgroundLocation .* is not valid/);
    },
  );

  // A background watch is a LynxGeolocation watch, whose module only
  // permissions.location keeps.
  it('rejects backgroundLocation without permissions.location', () => {
    expect(() =>
      resolveAppOptions({ backgroundLocation: true }, defaults),
    ).toThrow(/backgroundLocation needs permissions\.location too/);
  });

  it('accepts permissions.locationAlways with permissions.location, and rejects it alone', () => {
    expect(
      resolveAppOptions(
        {
          permissions: {
            location: 'Shows shops near you',
            locationAlways: 'Tells you when you reach a shop',
          },
        },
        defaults,
      ).permissions,
    ).toEqual({
      location: 'Shows shops near you',
      locationAlways: 'Tells you when you reach a shop',
    });
    // iOS offers Always only after (or with) the "while using" prompt,
    // whose reason is location's.
    expect(() =>
      resolveAppOptions(
        { permissions: { locationAlways: 'Tells you when you reach a shop' } },
        defaults,
      ),
    ).toThrow(/permissions\.locationAlways needs permissions\.location too/);
  });

  it('accepts the two .ipa export methods and rejects any other', () => {
    expect(
      resolveAppOptions({ ios: { export: 'release-testing' } }, defaults).ios
        .export,
    ).toBe('release-testing');
    expect(() =>
      resolveAppOptions({ ios: { export: 'ad-hoc' } } as never, defaults),
    ).toThrow(
      'ios.export "ad-hoc" is not valid. Use app-store-connect or release-testing.',
    );
  });

  it('ignores the undefined keys Angular CLI fills in for nested options', () => {
    const app = resolveAppOptions(
      {
        permissions: { camera: undefined },
        ios: { teamId: undefined, signing: { keyIdEnv: undefined } },
      } as never,
      defaults,
    );
    expect(app.permissions).toEqual({});
    expect(app.ios).toEqual({});
  });
});

describe('compact', () => {
  it('drops undefined values and objects they leave empty', () => {
    expect(
      compact({ a: 1, b: undefined, c: { d: undefined }, e: [{ f: 1 }] }),
    ).toEqual({ a: 1, e: [{ f: 1 }] });
    expect(compact({ a: undefined })).toBeUndefined();
    expect(compact('x')).toBe('x');
    expect(compact(null)).toBeNull();
  });
});
