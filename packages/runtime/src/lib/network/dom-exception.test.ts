import { describe, expect, it, vi } from 'vitest';
import { createDOMException, LynxDOMException } from './dom-exception';

describe('LynxDOMException', () => {
  it('carries the name and its legacy code, like the DOM one Angular creates on a timeout', () => {
    const error = new LynxDOMException('signal timed out', 'TimeoutError');
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('signal timed out');
    expect(error.name).toBe('TimeoutError');
    expect(error.code).toBe(23);
  });

  it("carries the code of atob's InvalidCharacterError, as the DOM one does", () => {
    const name = 'InvalidCharacterError';
    expect(new LynxDOMException('', name).code).toBe(
      new DOMException('', name).code,
    );
  });

  it('defaults to an unnamed error with code 0', () => {
    const error = new LynxDOMException();
    expect(error.message).toBe('');
    expect(error.name).toBe('Error');
    expect(error.code).toBe(0);
  });
});

describe('createDOMException', () => {
  it("makes the realm's DOMException", () => {
    const error = createDOMException('copy failed', 'DataCloneError');
    expect(error).toBeInstanceOf(DOMException);
    expect(error).toMatchObject({ name: 'DataCloneError', code: 25 });
    const other = createDOMException('too many', 'QuotaExceededError');
    expect(other).toBeInstanceOf(DOMException);
    expect(other).toMatchObject({ name: 'QuotaExceededError', code: 22 });
  });

  it('makes a LynxDOMException where the realm has none', () => {
    vi.stubGlobal('DOMException', undefined);
    try {
      const error = createDOMException('copy failed', 'DataCloneError');
      expect(error).toBeInstanceOf(LynxDOMException);
      expect(error).toMatchObject({ name: 'DataCloneError', code: 25 });
      const other = createDOMException('wrong kind', 'TypeMismatchError');
      expect(other).toBeInstanceOf(LynxDOMException);
      expect(other).toMatchObject({ name: 'TypeMismatchError', code: 17 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
