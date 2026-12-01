// cspell:words Hillsborough keyevent libserval sourceid syncadapter
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  check,
  run,
  runAllowFailure,
  type RunResult,
  start,
  step,
  stop,
} from '../process.ts';
import { HTTP_DATA } from '../static-server.ts';
import { watchAnrDialogs } from './anr-dialogs.ts';
import { EXPLORER, getExplorer } from './explorer.ts';
import {
  flowsFor,
  type NativeHost,
  judgeFlow,
  LIBRARY_PHOTO,
  runFlows,
  type Shard,
} from './maestro.ts';
import { countColors } from './png.ts';

/**
 * Layer 6 on Android: installs the app's own APK, or Lynx Explorer, on the
 * running emulator (CI starts it with android-emulator-runner) and runs the
 * same Maestro flows as iOS. `adb reverse` makes the host's static server,
 * which serves Explorer's bundle and the counter fixture's JSON, reachable at
 * the same localhost URL as on iOS.
 */
export const runOnAndroidEmulator = async ({
  host,
  port,
  artifactsDir,
  logFile,
  shard,
}: {
  host: NativeHost;
  port: number;
  artifactsDir: string;
  logFile: string;
  /** Run only this part of the flows (see {@link Shard}). */
  shard?: Shard;
}) => {
  step(
    `Layer 6: Android emulator (${host.kind === 'shell' ? "the app's own build" : 'Lynx Explorer'})`,
  );
  const apk =
    host.kind === 'shell' ? host.binary : await getExplorer('android', logFile);
  const appId =
    host.kind === 'shell' ? host.appId : EXPLORER.android.packageName;
  const adb = (args: string[]) =>
    run('adb', args, { cwd: process.cwd(), logFile, echo: false });
  await adb(['wait-for-device']);
  await adb(['install', '-r', apk]);
  // An install over an earlier run's app keeps the runtime permissions it
  // was granted, on an emulator a local run reuses. The location is revoked,
  // so each run starts unasked, as CI's fresh emulator does, and wifi.yaml
  // shows the location prompt the Wi-Fi and geolocation modules share. The
  // app's own build declares both (the harness asks for
  // permissions.location); revoking one that isn't granted does nothing.
  // The contacts permission is revoked for the same reason: contacts.yaml
  // picks a whole contact before getAll() asks for it, and checks that the
  // picker alone gives only the name.
  if (host.kind === 'shell') {
    for (const permission of [
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.READ_CONTACTS',
    ]) {
      await adb(['shell', 'pm', 'revoke', appId, permission]);
    }
  }
  await addSampleContact(adb);
  // The emulator's library is empty. MediaProvider indexes a file pushed to
  // shared storage when it's written; the broadcast covers older Androids.
  const photo = '/sdcard/Pictures/angular-lynx-e2e.jpg';
  await adb(['push', LIBRARY_PHOTO, photo]);
  await adb([
    'shell',
    'am',
    'broadcast',
    '-a',
    'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
    '-d',
    `file://${photo}`,
  ]);
  for (const reversed of new Set([port, HTTP_DATA.port])) {
    await adb(['reverse', `tcp:${reversed}`, `tcp:${reversed}`]);
  }
  await adb(['logcat', '-c']);
  const logcat = start('adb', ['logcat', '-v', 'time'], {
    cwd: process.cwd(),
    logFile: path.join(artifactsDir, `android-${host.kind}-logcat.log`),
    echo: false,
  });

  /**
   * For a Maestro run that hung. The PNG is written on the emulator and
   * pulled, because the harness reads a command's output as text, which
   * `adb exec-out screencap` would garble. Only a debugging aid, so it never
   * fails the host, and has a limit in case the emulator stopped answering.
   */
  const screenshot = async (file: string) => {
    const onDevice = '/data/local/tmp/angular-lynx-e2e.png';
    const options = {
      cwd: process.cwd(),
      logFile,
      echo: false,
      timeout: { ms: 60_000 },
    };
    let result = await runAllowFailure(
      'adb',
      ['shell', 'screencap', '-p', onDevice],
      options,
    );
    if (result.code === 0) {
      result = await runAllowFailure('adb', ['pull', onDevice, file], options);
    }
    if (result.code !== 0) {
      console.warn(
        `The screenshot ${path.basename(file)} failed (adb exited with code ${result.code}).`,
      );
    }
  };

  const failures: string[] = [];
  // Another app hung on the emulator would cover the app with its dialog.
  const stopWatchingAnrDialogs = watchAnrDialogs({ appId, logFile });
  try {
    const device = (await adb(['get-serialno'])).output.trim();
    const outcomes = await runFlows(flowsFor('android', host, shard), {
      device,
      appId,
      host,
      outputDir: path.join(artifactsDir, `android-${host.kind}`),
      logFile,
      screenshot,
    });
    for (const [flow, outcome] of outcomes) {
      const failure = judgeFlow(flow, 'android', outcome);
      if (failure) {
        failures.push(failure);
      }
    }
    if (host.kind === 'shell') {
      failures.push(
        ...(await checkScreenColors({
          adb,
          appId,
          screenshot,
          file: path.join(artifactsDir, `android-${host.kind}-key-press.png`),
        })),
      );
    }
  } finally {
    await stopWatchingAnrDialogs();
    stop(logcat.child);
    await runAllowFailure('adb', ['reverse', '--remove-all'], {
      cwd: process.cwd(),
      logFile,
      echo: false,
    });
  }

  const jsErrors = logcat
    .output()
    .split('\n')
    .filter(
      (line) =>
        /lynx/i.test(line) &&
        /\b(Uncaught|TypeError|ReferenceError|SyntaxError|RangeError)\b/.test(
          line,
        ),
    );
  if (jsErrors.length > 0) {
    failures.push(`The app logged JavaScript errors:\n${jsErrors.join('\n')}`);
  }
  return failures;
};

/**
 * Marks the contact {@link addSampleContact} adds, so a local run on the same
 * emulator replaces it rather than adding a second Kate Bell.
 */
const SAMPLE_CONTACT_SOURCE = 'angular-lynx-e2e';

/**
 * Adds the iOS Simulator's sample contact Kate Bell, with her two numbers, an
 * email and an address, to the emulator's address book, which starts empty,
 * for contacts.yaml to pick. A local contact (no account), as one added on
 * the phone is. The shell user may write contacts through the provider once
 * the emulator's user is unlocked, as CI's always is.
 */
const addSampleContact = async (
  adb: (args: string[]) => Promise<RunResult>,
) => {
  const rawContacts = 'content://com.android.contacts/raw_contacts';
  const findId = async () =>
    /_id=(\d+)/.exec(
      (
        await adb([
          'shell',
          'content',
          'query',
          '--uri',
          rawContacts,
          '--projection',
          '_id',
          '--where',
          `"sourceid='${SAMPLE_CONTACT_SOURCE}'"`,
        ])
      ).output,
    )?.[1];
  // An earlier run's contact is replaced rather than kept, since a run
  // stopped between the inserts below leaves one without all its rows. As
  // a sync adapter, the delete removes the rows rather than marking them
  // deleted, so the replacement is the only Kate Bell.
  await adb([
    'shell',
    'content',
    'delete',
    '--uri',
    `"${rawContacts}?caller_is_syncadapter=true"`,
    '--where',
    `"sourceid='${SAMPLE_CONTACT_SOURCE}'"`,
  ]);
  await adb([
    'shell',
    'content',
    'insert',
    '--uri',
    rawContacts,
    '--bind',
    'account_type:n:',
    '--bind',
    'account_name:n:',
    '--bind',
    `sourceid:s:${SAMPLE_CONTACT_SOURCE}`,
  ]);
  const id = await findId();
  check(id !== undefined, "The emulator didn't keep the sample contact.");
  // Each row is the contact's name, a number, an email or an address, as
  // `mimetype` says; `data2` is its type (2 is mobile, 3 work, 2 home).
  // The quotes keep the spaces for the emulator's shell, which adb hands
  // the command to as one line.
  const rows = [
    [
      'vnd.android.cursor.item/name',
      "'Kate Bell'",
      'data2:s:Kate',
      'data3:s:Bell',
    ],
    ['vnd.android.cursor.item/phone_v2', "'(555) 564-8583'", 'data2:i:2'],
    ['vnd.android.cursor.item/phone_v2', "'(415) 555-3695'", 'data2:i:3'],
    ['vnd.android.cursor.item/email_v2', 'kate-bell@mac.com', 'data2:i:2'],
    [
      'vnd.android.cursor.item/postal-address_v2',
      "'165 Davis Street, Hillsborough, CA 94010'",
      'data2:i:2',
    ],
  ];
  for (const [mimetype, value, ...more] of rows) {
    await adb([
      'shell',
      'content',
      'insert',
      '--uri',
      'content://com.android.contacts/data',
      '--bind',
      `raw_contact_id:i:${id}`,
      '--bind',
      `mimetype:s:${mimetype}`,
      '--bind',
      `data1:s:${value}`,
      ...more.flatMap((bind) => ['--bind', bind]),
    ]);
  }
};

/**
 * The counter fixture's buttons' gray, `#e0e0e0`, and the same gray darkened
 * by Android's default focus highlight: a 12% black (`#1F000000`).
 */
const BUTTON_GRAY = '224,224,224';
const HIGHLIGHTED_BUTTON_GRAY = '197,197,197';
/**
 * The fill of the counter fixture's 24px `<svg>` circle, `#6366f1`, which no
 * other element on the page uses.
 */
const SVG_INDIGO = '99,102,241';

/**
 * Checks the colors the shell draws on the counter page, which Maestro can't
 * read, from screenshots taken after a key press.
 *
 * The `<svg>` circle must be drawn (issue #693). `xelement.yaml` finds the
 * `<svg>` by its accessibility label, which is there even when ServalSVG's
 * native library didn't load and nothing is drawn: `xelement-svg` used to
 * bring a ServalSVG with no x86_64 library, so on CI's x86_64 emulator every
 * `<svg>` was blank. The circle is about 450 pixels on a 320x640 screen at
 * 160 dpi (more on a denser one); the edges are antialiased, so a third of
 * that is enough.
 *
 * And the shell must draw the page's own colors after a key press (issue
 * #362). A key press takes the display out of touch mode, and the focusable
 * LynxView then takes focus. Android 8 and later draw a default focus
 * highlight over a focused view that doesn't style its own focus, which over
 * a full-screen LynxView made every color about 12% darker. Maestro can't
 * read colors, so this reads the screenshot itself: the buttons' `#e0e0e0`
 * must be on screen, and not darkened. (Darkened, the page's white would be
 * `#e0e0e0` too, so the first alone wouldn't do.)
 */
const checkScreenColors = async ({
  adb,
  appId,
  screenshot,
  file,
}: {
  adb: (args: string[]) => Promise<{ output: string }>;
  appId: string;
  screenshot: (file: string) => Promise<void>;
  file: string;
}): Promise<string[]> => {
  const component = (
    await adb([
      'shell',
      'cmd',
      'package',
      'resolve-activity',
      '--brief',
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
      appId,
    ])
  ).output
    .trim()
    .split('\n')
    .at(-1)!
    .trim();
  await adb(['shell', 'am', 'start', '-S', '-W', '-n', component]);
  // Enter, as the keyboard's Enter key sends it: any typing or navigation key
  // leaves touch mode.
  await adb(['shell', 'input', 'keyevent', 'KEYCODE_ENTER']);
  let gray = 0;
  let highlighted = 0;
  let indigo = 0;
  // The page takes a moment to draw after the activity starts, and ServalSVG
  // draws on a thread of its own.
  for (let attempt = 0; attempt < 10; attempt++) {
    await delay(2_000);
    await screenshot(file);
    let colors: Map<string, number>;
    try {
      colors = countColors(readFileSync(file));
    } catch {
      // screenshot() has said why it failed; try again.
      continue;
    }
    gray = colors.get(BUTTON_GRAY) ?? 0;
    highlighted = colors.get(HIGHLIGHTED_BUTTON_GRAY) ?? 0;
    indigo = colors.get(SVG_INDIGO) ?? 0;
    if (gray > 2_000 && highlighted < 500 && indigo > 150) {
      return [];
    }
  }
  const failures: string[] = [];
  if (indigo <= 150) {
    failures.push(
      `the <svg> circle wasn't drawn: its #6366f1 covered ${indigo} pixels. ServalSVG's native library may be missing for the emulator's ABI; look for "libserval_svg.so" in the logcat (issue #693). The screenshot is ${path.basename(file)}.`,
    );
  }
  if (!(gray > 2_000 && highlighted < 500)) {
    failures.push(
      `after a key press, the app's colors were darkened: the buttons' #e0e0e0 covered ${gray} pixels and #c5c5c5, the same gray under Android's 12% black focus highlight, ${highlighted} (issue #362). The screenshot is ${path.basename(file)}.`,
    );
  }
  return failures;
};
