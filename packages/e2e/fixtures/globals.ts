import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

/**
 * The web platform's globals to look for on the main thread: the ones
 * `@blotch/angular-lynx/main-thread-globals.d.ts` declares, the stand-ins
 * for the browser it leaves out on purpose, and ones a library might reach
 * for that Lynx doesn't have. Each check spells its global's name, as shared
 * code would, since the build adds some globals (`fetch`, `Blob`, the
 * canvas's classes) only to an app whose code names them.
 *
 * src/native/main-thread-globals.test.ts holds each check to its own name,
 * and this list to every global the declaration file and the harness's
 * stand-ins name.
 */
const CHECKS: Readonly<Record<string, () => string>> = {
  // main-thread-globals.d.ts.
  console: () => typeof console,
  setTimeout: () => typeof setTimeout,
  setInterval: () => typeof setInterval,
  clearTimeout: () => typeof clearTimeout,
  clearInterval: () => typeof clearInterval,
  requestAnimationFrame: () => typeof requestAnimationFrame,
  cancelAnimationFrame: () => typeof cancelAnimationFrame,
  requestIdleCallback: () => typeof requestIdleCallback,
  cancelIdleCallback: () => typeof cancelIdleCallback,
  queueMicrotask: () => typeof queueMicrotask,
  performance: () => typeof performance,
  AbortSignal: () => typeof AbortSignal,
  AbortController: () => typeof AbortController,
  URL: () => typeof URL,
  URLSearchParams: () => typeof URLSearchParams,
  atob: () => typeof atob,
  btoa: () => typeof btoa,
  DOMException: () => typeof DOMException,
  TextEncoder: () => typeof TextEncoder,
  TextDecoder: () => typeof TextDecoder,
  crypto: () => typeof crypto,
  Blob: () => typeof Blob,
  ReadableStream: () => typeof ReadableStream,
  Headers: () => typeof Headers,
  Request: () => typeof Request,
  Response: () => typeof Response,
  fetch: () => typeof fetch,
  Event: () => typeof Event,
  CustomEvent: () => typeof CustomEvent,
  EventTarget: () => typeof EventTarget,
  EventSource: () => typeof EventSource,
  structuredClone: () => typeof structuredClone,
  // The stand-ins.
  window: () => typeof window,
  self: () => typeof self,
  document: () => typeof document,
  navigator: () => typeof navigator,
  location: () => typeof location,
  history: () => typeof history,
  addEventListener: () => typeof addEventListener,
  removeEventListener: () => typeof removeEventListener,
  dispatchEvent: () => typeof dispatchEvent,
  innerWidth: () => typeof innerWidth,
  innerHeight: () => typeof innerHeight,
  devicePixelRatio: () => typeof devicePixelRatio,
  getComputedStyle: () => typeof getComputedStyle,
  ResizeObserver: () => typeof ResizeObserver,
  IntersectionObserver: () => typeof IntersectionObserver,
  XMLHttpRequest: () => typeof XMLHttpRequest,
  Image: () => typeof Image,
  ImageData: () => typeof ImageData,
  createImageBitmap: () => typeof createImageBitmap,
  OffscreenCanvas: () => typeof OffscreenCanvas,
  // Missing on Lynx's main thread.
  FormData: () => typeof FormData,
  File: () => typeof File,
  FileReader: () => typeof FileReader,
  WritableStream: () => typeof WritableStream,
  WebSocket: () => typeof WebSocket,
  localStorage: () => typeof localStorage,
  sessionStorage: () => typeof sessionStorage,
  indexedDB: () => typeof indexedDB,
  MessageChannel: () => typeof MessageChannel,
  BroadcastChannel: () => typeof BroadcastChannel,
  Worker: () => typeof Worker,
  matchMedia: () => typeof matchMedia,
};

/**
 * The globals the main thread has, which native/globals.yaml compares with
 * what main-thread-globals.d.ts declares and the stand-ins the harness
 * allows (src/native/main-thread-globals.ts). It runs `typeof` on each
 * global in CHECKS when the page opens, and lists those that aren't
 * `undefined`, sorted, on the "Globals" line.
 *
 * A page of its own, opened from the counter page's "Open globals", like
 * the contacts page: the list is long. "Open list", above it, opens
 * recycled-list.ts, which has no room on the counter page.
 */
@Component({
  selector: 'app-globals',
  imports: [LYNX_ELEMENTS, RouterLink],
  template: `
    <view
      [flatten]="false"
      [accessibility-element]="true"
      accessibility-label="Open list"
      accessibility-traits="button"
      style="margin-top: 16px; padding: 12px; background-color: #e0e0e0; align-self: flex-start;"
      routerLink="/recycled-list"
    >
      <text>Open list</text>
    </view>
    <text flatten="false" style="margin-top: 8px;">Globals: {{ present }}</text>
  `,
})
export class GlobalsRoute {
  readonly present = Object.entries(CHECKS)
    .filter(([, check]) => check() !== 'undefined')
    .map(([name]) => name)
    .sort()
    .join(' ');
}
