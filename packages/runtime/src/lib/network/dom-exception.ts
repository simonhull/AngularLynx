/**
 * Legacy error codes of the DOMException names code here can raise, which
 * older code still checks (`error.code === 20` for an abort).
 */
const CODES: Record<string, number> = {
  InvalidCharacterError: 5,
  NotSupportedError: 9,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  NetworkError: 19,
  AbortError: 20,
  QuotaExceededError: 22,
  TimeoutError: 23,
  DataCloneError: 25,
};

/**
 * `DOMException` for Lynx's threads, which have none. Angular's HTTP
 * backends create one when a request times out
 * (`new DOMException('signal timed out', 'TimeoutError')`); without the
 * global, that line threw a ReferenceError in a timer instead of failing the
 * request. `atob` throws one on bad input, on either thread.
 */
export class LynxDOMException extends Error {
  readonly code: number;

  constructor(message = '', name = 'Error') {
    super(message);
    this.name = name;
    this.code = CODES[name] ?? 0;
  }
}

/**
 * A `DOMException` of the realm's own class: the browser's in the web
 * preview and in tests, LynxDOMException on Lynx (installBase64Globals()),
 * so code that checks `error instanceof DOMException` sees one.
 */
export const createDOMException = (message: string, name: string): Error => {
  const DOMExceptionClass =
    (globalThis as unknown as { DOMException?: typeof LynxDOMException })
      .DOMException ?? LynxDOMException;
  return new DOMExceptionClass(message, name);
};
