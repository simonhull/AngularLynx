import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_FLOW_SECONDS,
  type Flow,
  FLOWS,
  flowsFor,
  IOS_FIRST_SHARD_SECONDS,
  type NativeHost,
  simulatorFault,
  slowContactsPickerLaunch,
  splitIntoShards,
} from './maestro.ts';

const flow = (file: string, seconds?: number): Flow => ({
  file,
  description: file,
  seconds,
});

const total = (flows: readonly Flow[]) =>
  flows.reduce(
    (sum, { seconds }) => sum + (seconds ?? DEFAULT_FLOW_SECONDS),
    0,
  );

/** The flows e2e.yml splits between its iOS shards, per host. */
const SHARDED_HOSTS: readonly Pick<NativeHost, 'kind'>[] = [
  { kind: 'shell' },
  { kind: 'explorer' },
];

describe('FLOWS', () => {
  // A flow with no time still runs, counted as DEFAULT_FLOW_SECONDS, so a
  // missing one would only show as shards drifting apart again. This makes
  // it fail the PR that adds the flow instead.
  it('gives every flow CI shards a time, from its runs in the iOS job', () => {
    const withoutTime = SHARDED_HOSTS.flatMap((host) => flowsFor('ios', host))
      .filter(({ seconds }) => seconds === undefined)
      .map(({ file }) => file);
    expect(
      withoutTime,
      'Give these flows a `seconds` in FLOWS (src/native/maestro.ts): the median of their "[Passed] <flow> (<n>s)" lines in the iOS jobs\' Layer 6 logs',
    ).toEqual([]);
  });

  it('gives each time as a positive whole number of seconds', () => {
    for (const { file, seconds } of FLOWS) {
      if (seconds !== undefined) {
        expect(Number.isInteger(seconds) && seconds > 0, file).toBe(true);
      }
    }
  });
});

describe('flowsFor', () => {
  for (const host of SHARDED_HOSTS) {
    for (const count of [2, 3]) {
      describe(`the iOS ${host.kind}'s flows on ${count} shards`, () => {
        const all = flowsFor('ios', host);
        const shards = Array.from({ length: count }, (_, index) =>
          flowsFor('ios', host, { index: index + 1, count }),
        );

        it('runs every flow on exactly one shard', () => {
          expect(
            shards
              .flat()
              .map(({ file }) => file)
              .sort(),
          ).toEqual(all.map(({ file }) => file).sort());
        });

        it("keeps each shard's flows in the list's order", () => {
          for (const shard of shards) {
            expect(shard).toEqual(all.filter((each) => shard.includes(each)));
          }
        });

        // Each flow goes to the shard with the least time so far, so the
        // longest shard is at most one flow longer than the shortest.
        it('balances the shards to within the longest flow', () => {
          const headStart = host.kind === 'shell' ? IOS_FIRST_SHARD_SECONDS : 0;
          const times = shards.map(
            (shard, index) => total(shard) + (index === 0 ? headStart : 0),
          );
          const longestFlow = Math.max(...all.map(({ seconds }) => seconds!));
          expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(
            longestFlow,
          );
        });
      });
    }
  }

  it('returns every flow for its platform and host without a shard', () => {
    expect(flowsFor('android', { kind: 'shell' })).toEqual(
      FLOWS.filter(
        ({ only }) =>
          (only?.platform ?? 'android') === 'android' &&
          (only?.host ?? 'shell') === 'shell',
      ),
    );
  });
});

describe('splitIntoShards', () => {
  it('puts the longest flows on different shards', () => {
    const flows = [flow('a', 10), flow('b', 50), flow('c', 40), flow('d', 20)];
    expect(
      splitIntoShards(flows, 2).map((shard) => shard.map(({ file }) => file)),
    )
      // b (50) → 1, c (40) → 2, d (20) → 2 at 40, a (10) → 1 at 50; each
      // shard in the list's order.
      .toEqual([
        ['a', 'b'],
        ['c', 'd'],
      ]);
  });

  it("counts the head start as shard 1's time", () => {
    const flows = [flow('a', 30), flow('b', 30), flow('c', 30)];
    expect(
      splitIntoShards(flows, 2, 45).map((shard) =>
        shard.map(({ file }) => file),
      ),
    ).toEqual([['c'], ['a', 'b']]);
  });

  it('counts a flow with no time as DEFAULT_FLOW_SECONDS', () => {
    const flows = [flow('timed', DEFAULT_FLOW_SECONDS - 1), flow('no-time')];
    expect(
      splitIntoShards(flows, 2).map((shard) => shard.map(({ file }) => file)),
    ).toEqual([['no-time'], ['timed']]);
  });

  it('breaks ties by list position and the lower shard, so runs agree', () => {
    const flows = [flow('a', 20), flow('b', 20), flow('c', 20), flow('d', 20)];
    expect(
      splitIntoShards(flows, 2).map((shard) => shard.map(({ file }) => file)),
    ).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ]);
  });

  it('leaves a shard empty when there are more shards than flows', () => {
    expect(splitIntoShards([flow('a', 20)], 2)).toEqual([[flow('a', 20)], []]);
  });
});

describe('slowContactsPickerLaunch', () => {
  // Lines from the app's log on the iOS job of run 46613732410 (issue
  // #1115), with their messages cut short.
  const asked =
    '2026-12-01 09:45:47.671631+0000 0x15140    Info        0x4edbb              27973  0    myapp: (PlugInKit) [com.apple.PlugInKit:lifecycle] [u B531325C-ED6C-489B-B6C9-36341810BA44:m (null)] [com.apple.ContactsUI.ContactsViewService(1.0)] activating plugin';
  const waiting = (time: string) =>
    `2026-12-01 ${time}+0000 0x15103    Default     0x0                  27973  0    myapp: (ContactsUI) Contact picker delayed appearance timed out - YES`;
  const started = (time: string) =>
    `2026-12-01 ${time}+0000 0x15141    Default     0x4edbb              27973  0    myapp: (PlugInKit) [com.apple.PlugInKit:lifecycle] [u B531325C-ED6C-489B-B6C9-36341810BA44:m (null)] [com.apple.ContactsUI.ContactsViewService(1.0)] got pid from ready request`;
  const stalled = [
    asked,
    waiting('09:45:57.672418'),
    waiting('09:46:07.676770'),
    waiting('09:46:17.681501'),
  ];

  it('finds the 35s the simulator took to start the picker on that run', () => {
    const log = [...stalled, started('09:46:22.189977')].join('\n');
    expect(slowContactsPickerLaunch(log)).toBe(
      "the simulator took 35s to start the contact picker's process",
    );
  });

  it("finds a picker the simulator hadn't started by the app's last line", () => {
    expect(slowContactsPickerLaunch(stalled.join('\n'))).toBe(
      "the simulator hadn't started the contact picker's process 30s after the app asked for it",
    );
  });

  it('finds nothing when the picker started in under a second, as on passing runs', () => {
    const log = [asked, started('09:45:48.091631')].join('\n');
    expect(slowContactsPickerLaunch(log)).toBeUndefined();
  });
});

describe('simulatorFault', () => {
  let outputDir: string;
  const wifi = flow('wifi.yaml');

  beforeEach(() => {
    outputDir = mkdtempSync(path.join(tmpdir(), 'maestro-output-'));
  });

  afterEach(() => {
    rmSync(outputDir, { recursive: true, force: true });
  });

  /**
   * Saves wifi.yaml's commands in a session that started at `session`, as
   * Maestro writes them: open-app.yaml's runFlow, then `command`, ending as
   * given. A failed command fails the runFlow around it with its message.
   */
  const ran = (
    command: string,
    status: 'COMPLETED' | 'FAILED',
    message?: string,
    session = '2026-11-30_052236',
  ) => {
    const dir = path.join(outputDir, session, 'wifi');
    mkdirSync(dir, { recursive: true });
    const metadata = { status, ...(message && { error: { message } }) };
    writeFileSync(
      path.join(dir, 'commands.json'),
      JSON.stringify([
        { command: { runFlowCommand: {} }, metadata },
        { command: { [command]: {} }, metadata },
      ]),
    );
  };

  // Lines from what simctl printed when it crashed during wifi.yaml's
  // launchApp on the nightly run 46357324290 (issue #1090).
  const simctlCrash = [
    "*** Terminating app due to uncaught exception 'NSInternalInconsistencyException', reason: 'Invalid parameter not satisfying: devicePair'",
    '*** First throw call stack:',
    '(',
    '\t0   CoreFoundation                      0x000000019355e8c0 __exceptionPreprocess + 176',
    '\t4   CoreSimulator                       0x000000010071d4f4 -[SimDeviceSet addDevicePairAsync:] + 260',
    '\t5   CoreSimulator                       0x0000000100723f7c -[SimDeviceSet handleXPCNotificationDevicePairAdded:] + 396',
    '\t12  CoreSimulator                       0x00000001006dc198 -[SimServiceContext defaultDeviceSetWithError:] + 64',
    '\t13  simctl                              0x00000001001aabc8 simctl + 93128',
    ')',
  ].join('\n');

  // Lines from what simctl printed when the simulator didn't start the app
  // for main-thread.yaml on a PR's run of 2026-11-28 (issue #987).
  const launchFault =
    "Simulator device failed to launch com.example.myapp.\nNo such process\n\tApplication launch for 'com.example.myapp' did not return a process handle nor launch error";

  it("finds simctl's crash in CoreSimulator during launchApp, as on that run", () => {
    ran('launchAppCommand', 'FAILED', simctlCrash);
    expect(simulatorFault(outputDir, wifi)).toBe(
      'simctl crashed in CoreSimulator',
    );
  });

  it("finds simctl's crash in another command that calls it", () => {
    ran('openLinkCommand', 'FAILED', simctlCrash);
    expect(simulatorFault(outputDir, wifi)).toBe(
      'simctl crashed in CoreSimulator',
    );
  });

  it("finds the simulator not starting the app, as on issue #987's runs", () => {
    ran('launchAppCommand', 'FAILED', launchFault);
    expect(simulatorFault(outputDir, wifi)).toBe(
      "the simulator didn't start the app",
    );
  });

  it('finds nothing when a command failed for another reason', () => {
    ran(
      'launchAppCommand',
      'FAILED',
      'Device became unreachable while processing terminateApp',
    );
    expect(simulatorFault(outputDir, wifi)).toBeUndefined();
  });

  it('finds nothing in an exception whose stack never reaches CoreSimulator', () => {
    ran(
      'launchAppCommand',
      'FAILED',
      "*** Terminating app due to uncaught exception 'NSInvalidArgumentException'\n(\n\t0   CoreFoundation 0x0 __exceptionPreprocess + 176\n)",
    );
    expect(simulatorFault(outputDir, wifi)).toBeUndefined();
  });

  it('finds nothing when every command completed', () => {
    ran('launchAppCommand', 'COMPLETED');
    expect(simulatorFault(outputDir, wifi)).toBeUndefined();
  });

  it("reads only the flow's latest session", () => {
    ran('launchAppCommand', 'FAILED', simctlCrash, '2026-11-30_052236');
    ran('launchAppCommand', 'COMPLETED', undefined, '2026-11-30_053100');
    expect(simulatorFault(outputDir, wifi)).toBeUndefined();
  });

  it('finds nothing when the flow has no commands', () => {
    expect(simulatorFault(outputDir, wifi)).toBeUndefined();
  });
});
