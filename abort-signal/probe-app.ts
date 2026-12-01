import { Component, inject, resource, signal } from '@angular/core';
import { HttpClient, httpResource } from '@angular/common/http';
import { backgroundFn, LYNX_ELEMENTS } from '@blotch/angular-lynx';

// PROBE (not for commit): AbortController / AbortSignal on both threads.
declare const SystemInfo: { platform?: string } | undefined;
declare const runOnBackground: (fn: unknown, ...args: unknown[]) => Promise<any>;
const BASE = 'http://localhost:8792';
const PLATFORM = (globalThis as any).lynx?.SystemInfo?.platform ?? (typeof SystemInfo !== 'undefined' ? SystemInfo?.platform : 'web');

const report = (key: string, value: unknown) =>
  fetch(`${BASE}/report`, {
    method: 'POST',
    body: JSON.stringify({ platform: PLATFORM, key, value }),
  }).catch(() => {});

/** Self-contained, so it runs on either thread. */
const describeAbort = async (): Promise<Record<string, unknown>> => {
  const g = globalThis as any;
  const out: Record<string, unknown> = {};
  const safe = (k: string, f: () => unknown) => {
    try {
      out[k] = f();
    } catch (e: any) {
      out[k] = 'THROWS ' + (e && e.name) + ': ' + (e && e.message);
    }
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const desc = (r: any) =>
    r === undefined
      ? 'undefined'
      : typeof r !== 'object' || r === null
        ? typeof r + ':' + String(r)
        : (r.constructor && r.constructor.name) +
          ' name=' + r.name + ' msg=' + r.message + ' code=' + r.code +
          ' isDOMException=' + (typeof g.DOMException === 'function' && r instanceof g.DOMException) +
          ' isError=' + (r instanceof Error);
  const AC = g['Abort' + 'Controller'];
  const AS = g['Abort' + 'Signal'];
  safe('typeof AbortController', () => typeof AC);
  safe('typeof AbortSignal', () => typeof AS);
  safe('AbortSignal.name', () => AS.name);
  safe('AbortSignal.timeout', () => typeof AS.timeout);
  safe('AbortSignal.any', () => typeof AS.any);
  safe('AbortSignal.abort', () => typeof AS.abort);
  safe('typeof DOMException', () => typeof g.DOMException);
  safe('typeof EventTarget', () => typeof g['Event' + 'Target']);
  safe('typeof Event', () => typeof g.Event);
  safe('new AbortSignal()', () => (new AS(), 'constructed'));
  safe('instanceof EventTarget', () => typeof g['Event' + 'Target'] === 'function' ? new AC().signal instanceof g['Event' + 'Target'] : 'no EventTarget');
  safe('signal toStringTag', () => Object.prototype.toString.call(new AC().signal));
  safe("'onabort' in signal", () => 'onabort' in new AC().signal);
  safe('aborted is own data prop', () => !!Object.getOwnPropertyDescriptor(new AC().signal, 'aborted'));
  const ev = (t: string) => (typeof g.Event === 'function' ? new g.Event(t) : { type: t });
  safe('dedupe', () => { const c = new AC(); let n = 0; const f = () => n++; c.signal.addEventListener('abort', f); c.signal.addEventListener('abort', f); c.abort(); return n; });
  safe('once', () => { const c = new AC(); let n = 0; c.signal.addEventListener('abort', () => n++, { once: true }); c.signal.dispatchEvent(ev('abort')); c.signal.dispatchEvent(ev('abort')); return n; });
  safe('signal option', () => { const c = new AC(); const o = new AC(); let n = 0; c.signal.addEventListener('abort', () => n++, { signal: o.signal }); o.abort(); c.abort(); return n; });
  safe('capture identity', () => { const c = new AC(); let n = 0; const f = () => n++; c.signal.addEventListener('abort', f, true); c.signal.removeEventListener('abort', f); c.abort(); return n; });
  safe('handleEvent', () => { const c = new AC(); let n = 0; c.signal.addEventListener('abort', { handleEvent: () => n++ }); c.abort(); return n; });
  safe('onabort', () => { const c = new AC(); let n = 0; c.signal.onabort = () => n++; c.abort(); return n; });
  safe('throwing listener', () => { const c = new AC(); let n = 0; c.signal.addEventListener('abort', () => { throw new Error('boom'); }); c.signal.addEventListener('abort', () => n++); try { c.abort(); } catch (e: any) { return 'abort() threw ' + e.message + ' next ran=' + n; } return 'next ran=' + n; });
  safe('event', () => { const c = new AC(); let e: any; c.signal.addEventListener('abort', (x: any) => (e = x)); c.abort(); return { type: e && e.type, targetIsSignal: !!e && e.target === c.signal, isEvent: typeof g.Event === 'function' && e instanceof g.Event, isTrusted: e && e.isTrusted }; });
  safe('added after abort', () => { const c = new AC(); c.abort(); let n = 0; c.signal.addEventListener('abort', () => n++); return n; });
  safe('default reason', () => { const c = new AC(); c.abort(); return desc(c.signal.reason); });
  safe('given reason', () => { const c = new AC(); c.abort('mine'); return desc(c.signal.reason); });
  safe('throwIfAborted', () => { const c = new AC(); c.abort('x'); try { c.signal.throwIfAborted(); return 'no throw'; } catch (e) { return e === 'x'; } });
  safe('assign aborted', () => { const s = new AC().signal; try { s.aborted = true; } catch (e: any) { return 'throws ' + e.name; } return s.aborted; });
  if (typeof AS.abort === 'function') {
    safe('AbortSignal.abort()', () => desc(AS.abort().reason));
    safe('AbortSignal.abort(r)', () => { const s = AS.abort('r'); return s.aborted + ' ' + desc(s.reason); });
  }
  if (typeof AS.timeout === 'function') {
    const t0 = Date.now();
    const s = AS.timeout(50);
    const before = s.aborted;
    let firedAt = -1;
    s.addEventListener('abort', () => (firedAt = Date.now() - t0));
    await sleep(150);
    out['AbortSignal.timeout(50)'] = 'before=' + before + ' firedAfterMs=' + firedAt + ' ' + desc(s.reason);
  }
  if (typeof AS.any === 'function') {
    safe('AbortSignal.any', () => {
      const a = new AC();
      const b = new AC();
      const any = AS.any([a.signal, b.signal]);
      const before = any.aborted;
      b.abort('B');
      a.abort('A');
      const pre = AS.any([new AC().signal, AS.abort('P')]);
      return 'before=' + before + ' reason=' + any.reason + ' preAborted=' + pre.aborted + ' preReason=' + pre.reason;
    });
    const t0 = Date.now();
    const s = AS.any([new AC().signal, AS.timeout(60)]);
    await sleep(160);
    out['AbortSignal.any([c, timeout(60)])'] = 'aborted=' + s.aborted + ' afterMs<=' + (Date.now() - t0) + ' ' + desc(s.reason);
  }
  return out;
};

const describeOnBackground = backgroundFn(describeAbort);

/** The background thread's own fetch, aborted with a reason. */
const bgFetchAbort = backgroundFn(async (base: string) => {
  const g = globalThis as any;
  const c = new g['Abort' + 'Controller']();
  const t0 = Date.now();
  const p = fetch(base + '/slow?ms=3000&tag=bg-own-fetch', { signal: c.signal });
  setTimeout(() => c.abort('bg-reason'), 200);
  try {
    await p;
    return 'resolved';
  } catch (e: any) {
    return 'rejected after ' + (Date.now() - t0) + 'ms with ' + (typeof e === 'string' ? 'string:' + e : (e && e.name) + ': ' + (e && e.message));
  }
});

@Component({
  selector: 'app-root',
  template: `
    <scroll-view class="h-full bg-zinc-50" scroll-orientation="vertical">
      <view class="p-6">
        <text class="text-[20px] font-bold text-zinc-900">Abort probe</text>
        @for (line of log(); track $index) {
          <text class="text-[11px] text-zinc-700">{{ line }}</text>
        }
      </view>
    </scroll-view>
  `,
  imports: [LYNX_ELEMENTS],
})
export class App {
  readonly log = signal<string[]>([]);
  readonly #http = inject(HttpClient);
  readonly slowTag = signal('');
  readonly res = httpResource(() =>
    this.slowTag() ? { url: `${BASE}/slow?ms=3000&tag=${this.slowTag()}`, timeout: 300 } : undefined,
  );
  readonly anyTag = signal('');
  readonly anyRes = resource({
    params: () => this.anyTag() || undefined,
    loader: ({ params, abortSignal }) =>
      fetch(`${BASE}/slow?ms=3000&tag=${params}`, {
        signal: (AbortSignal as any).any
          ? (AbortSignal as any).any([abortSignal, (AbortSignal as any).timeout(300)])
          : abortSignal,
      }).then((r) => r.json()),
  });

  constructor() {
    setTimeout(() => void this.run(), 500);
  }

  #note(line: string) {
    this.log.update((l) => [...l, line]);
  }

  async #step(key: string, f: () => Promise<unknown>) {
    let value: unknown;
    try {
      value = await f();
    } catch (e: any) {
      value = 'STEP THREW ' + (e && e.name) + ': ' + (e && e.message);
    }
    this.#note(key + ': ' + JSON.stringify(value));
    await report(key, value);
  }

  #err(e: any): string {
    if (typeof e === 'string') return 'string:' + e;
    return (e && e.constructor && e.constructor.name) + ' name=' + (e && e.name) + ' msg=' + (e && e.message);
  }

  async #fetchWith(tag: string, signal: AbortSignal, after?: () => void): Promise<string> {
    const t0 = Date.now();
    const p = fetch(`${BASE}/slow?ms=3000&tag=${tag}`, { signal });
    after?.();
    try {
      await p;
      return 'resolved after ' + (Date.now() - t0);
    } catch (e) {
      return 'rejected after ' + (Date.now() - t0) + 'ms: ' + this.#err(e);
    }
  }

  async run(): Promise<void> {
    const AS = AbortSignal as any;
    await report('start', {});
    await this.#step('MT describe', () => describeAbort());
    await this.#step('BG describe', () => runOnBackground(describeOnBackground));
    await this.#step('BG own fetch abort(reason)', () => runOnBackground(bgFetchAbort, BASE));
    await this.#step('MT fetch controller.abort(reason)', () => {
      const c = new AbortController();
      return this.#fetchWith('mt-controller', c.signal, () => setTimeout(() => c.abort('mt-reason'), 200));
    });
    await this.#step('MT fetch pre-aborted', () => {
      const c = new AbortController();
      c.abort('pre');
      return this.#fetchWith('mt-pre', c.signal);
    });
    if (typeof AS.timeout === 'function') {
      await this.#step('MT fetch AbortSignal.timeout(300)', () => this.#fetchWith('mt-timeout', AS.timeout(300)));
      await this.#step('MT fetch AbortSignal.any([c, timeout(5000)]) c.abort(Error)', () => {
        const c = new AbortController();
        const err = new Error('custom');
        return this.#fetchWith('mt-any', AS.any([c.signal, AS.timeout(5000)]), () => setTimeout(() => c.abort(err), 200)).then((r) => r + ' sameError=' + (c.signal.reason === err));
      });
      await this.#step('MT fetch AbortSignal.abort(pre)', () => this.#fetchWith('mt-static-abort', AS.abort('static-pre')));
    }
    await this.#step('HttpClient timeout 300', () => {
      const t0 = Date.now();
      return new Promise((resolve) => {
        this.#http.get(`${BASE}/slow?ms=3000&tag=httpclient-timeout`, { timeout: 300 }).subscribe({
          next: () => resolve('next'),
          error: (e) => resolve('error after ' + (Date.now() - t0) + 'ms status=' + e.status + ' inner=' + this.#err(e.error)),
        });
      });
    });
    await this.#step('httpResource timeout 300', async () => {
      const t0 = Date.now();
      this.slowTag.set('httpresource-timeout');
      while (this.res.isLoading() || this.res.status() === 'idle') await new Promise((r) => setTimeout(r, 50));
      return 'status=' + this.res.status() + ' after ' + (Date.now() - t0) + 'ms error=' + this.#err((this.res.error() as any)?.error ?? this.res.error());
    });
    await this.#step('resource fetch any([abortSignal, timeout(300)])', async () => {
      const t0 = Date.now();
      this.anyTag.set('resource-any-timeout');
      while (this.anyRes.isLoading() || this.anyRes.status() === 'idle') await new Promise((r) => setTimeout(r, 50));
      return 'status=' + this.anyRes.status() + ' after ' + (Date.now() - t0) + 'ms error=' + this.#err(this.anyRes.error());
    });
    await this.#step('resource superseded aborts its fetch', async () => {
      // A new param aborts the load in flight through abortSignal (Angular's AbortError).
      this.anyTag.set('resource-superseded-1');
      await new Promise((r) => setTimeout(r, 100));
      this.anyTag.set('resource-superseded-2');
      await new Promise((r) => setTimeout(r, 600));
      return 'status=' + this.anyRes.status();
    });
    this.#note('done');
    await report('done', {});
  }
}
