import { afterEach, describe, expect, it, vi } from 'vitest';
import { LynxBlob } from './blob';
import { isHeldBlob } from './blob-urls';
import { LynxFile } from './file';

afterEach(() => {
  vi.useRealTimers();
});

describe('LynxFile', () => {
  it('is a Blob with a name, a type and a modification time', async () => {
    const file = new LynxFile(['a', new Uint8Array([98])], 'notes.txt', {
      type: 'Text/Plain',
      lastModified: 1234,
    });
    expect(file).toBeInstanceOf(LynxBlob);
    expect(isHeldBlob(file)).toBe(true);
    expect(file.name).toBe('notes.txt');
    expect(file.type).toBe('text/plain');
    expect(file.lastModified).toBe(1234);
    expect(file.webkitRelativePath).toBe('');
    expect(file.size).toBe(2);
    expect(await file.text()).toBe('ab');
    expect(Object.prototype.toString.call(file)).toBe('[object File]');
  });

  it('was last modified now, unless it says otherwise', () => {
    vi.useFakeTimers({ now: 5678 });
    expect(new LynxFile([], 'empty').lastModified).toBe(5678);
  });

  it('takes its name as a string, as the standard converts it', () => {
    expect(new LynxFile([], 42 as unknown as string).name).toBe('42');
  });

  it('needs its parts and a name, as a browser’s does', () => {
    expect(() => new (LynxFile as any)()).toThrow(TypeError);
    expect(() => new (LynxFile as any)([])).toThrow(
      /2 arguments required, but only 1 present/,
    );
  });

  it('slices into a Blob, as a browser’s does', () => {
    const slice = new LynxFile(['abc'], 'a.txt').slice(1);
    expect(slice).toBeInstanceOf(LynxBlob);
    expect(slice).not.toBeInstanceOf(LynxFile);
  });
});
