import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FLOW_SECONDS,
  type Flow,
  FLOWS,
  flowsFor,
  IOS_FIRST_SHARD_SECONDS,
  type NativeHost,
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
