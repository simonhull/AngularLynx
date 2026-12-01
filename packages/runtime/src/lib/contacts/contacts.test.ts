// @vitest-environment jsdom
import '@angular/compiler';
import {
  ErrorHandler,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LynxAppState } from '../app-state/app-state';
import { ContactsError, LynxContacts } from './contacts';

type Done = (result?: object) => void;

const ADA = {
  id: 'ada',
  name: 'Ada Lovelace',
  phones: ['+44 20 7946 0000'],
  emails: ['ada@example.com'],
  postalAddresses: ['12 St James’s Square\nLondon'],
};

/**
 * Stands in for the shells' modules, as the background thread sees them:
 * each method calls back once with what `answers` holds for it. Unit tests
 * run as the background thread, so the service calls them directly. A
 * `null` module is one the app doesn't have.
 */
const stubModules = ({
  picker = {},
  contacts = {},
}: {
  picker?: Record<string, object> | null;
  contacts?: Record<string, object> | null;
} = {}) => {
  const answer =
    (answers: Record<string, object>, method: string, fallback: object) =>
    (...args: unknown[]) =>
      (args.at(-1) as Done)(method in answers ? answers[method] : fallback);
  const pickerModule = picker && {
    pick: vi.fn(answer(picker, 'pick', { contact: ADA })),
  };
  const contactsModule = contacts && {
    permission: vi.fn(
      answer(contacts, 'permission', { permission: 'undetermined' }),
    ),
    requestPermission: vi.fn(
      answer(contacts, 'requestPermission', { permission: 'granted' }),
    ),
    getAll: vi.fn(
      answer(contacts, 'getAll', { permission: 'granted', contacts: [ADA] }),
    ),
  };
  vi.stubGlobal('NativeModules', {
    ...(pickerModule && { AngularLynxContactPicker: pickerModule }),
    ...(contactsModule && { AngularLynxContacts: contactsModule }),
  });
  return { picker: pickerModule!, contacts: contactsModule! };
};

/**
 * Lets the calls to the background thread, and what follows them, settle.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const active = signal(true);

const createContacts = async () => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: LynxAppState, useValue: { active } },
      { provide: ErrorHandler, useValue: { handleError: () => {} } },
    ],
  });
  const contacts = TestBed.inject(LynxContacts);
  TestBed.tick();
  await settle();
  return contacts;
};

/**
 * Makes the service see the web preview, with `navigator` as the page's.
 */
const stubWebPreview = (navigator: object = {}) => {
  vi.stubGlobal('SystemInfo', { platform: 'web' });
  vi.stubGlobal('parent', { document: {}, navigator });
};

const rejection = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ContactsError;
  }
  throw new Error('It resolved.');
};

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

afterEach(() => {
  TestBed.resetTestingModule();
  active.set(true);
  vi.unstubAllGlobals();
});

describe('LynxContacts.pick', () => {
  it('asks the picker for a whole contact by default, and resolves with it', async () => {
    const { picker } = stubModules();
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toEqual(ADA);
    expect(picker.pick).toHaveBeenCalledWith(
      { select: 'contact' },
      expect.any(Function),
    );
  });

  it.each(['phone', 'email'] as const)(
    'asks the picker for one %s',
    async (select) => {
      const { picker } = stubModules({
        picker: {
          pick: {
            contact: {
              id: 'ada',
              name: 'Ada',
              ...(select === 'phone'
                ? { phones: ['+1 555 0100'] }
                : { emails: ['ada@example.com'] }),
            },
          },
        },
      });
      const contacts = await createContacts();
      const contact = await contacts.pick({ select });
      expect(picker.pick).toHaveBeenCalledWith(
        { select },
        expect.any(Function),
      );
      expect(contact).toEqual({
        id: 'ada',
        name: 'Ada',
        phones: select === 'phone' ? ['+1 555 0100'] : [],
        emails: select === 'email' ? ['ada@example.com'] : [],
        postalAddresses: [],
      });
    },
  );

  it('gives a contact Android shares only by name empty lists', async () => {
    stubModules({ picker: { pick: { contact: { id: 'k', name: 'Ada' } } } });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toEqual({
      id: 'k',
      name: 'Ada',
      phones: [],
      emails: [],
      postalAddresses: [],
    });
  });

  it('keeps only the strings of what the shell sent', async () => {
    stubModules({
      picker: {
        pick: {
          contact: { id: 3, name: null, phones: ['1', 2, ''], emails: 'x' },
        },
      },
    });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toEqual({
      id: '',
      name: '',
      phones: ['1'],
      emails: [],
      postalAddresses: [],
    });
  });

  it('resolves null when the person closes the picker', async () => {
    stubModules({ picker: { pick: { canceled: true } } });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toBeNull();
  });

  it('resolves null for an answer without a contact', async () => {
    stubModules({ picker: { pick: {} } });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toBeNull();
  });

  it('resolves null when the shell calls back with nothing', async () => {
    const { picker } = stubModules();
    picker.pick.mockImplementation((_: unknown, done: Done) => done());
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toBeNull();
  });

  it('rejects with unavailable where the host has no picker', async () => {
    stubModules({ picker: null });
    const contacts = await createContacts();
    const error = await rejection(contacts.pick());
    expect(error).toBeInstanceOf(ContactsError);
    expect(error.code).toBe('unavailable');
    expect(error.name).toBe('ContactsError');
  });

  it("rejects with the shell's error, and failed for a code it doesn't know", async () => {
    stubModules({
      picker: { pick: { error: 'busy', message: 'Already open.' } },
    });
    let contacts = await createContacts();
    let error = await rejection(contacts.pick());
    expect([error.code, error.message]).toEqual(['busy', 'Already open.']);

    stubModules({ picker: { pick: { error: 'exploded' } } });
    contacts = await createContacts();
    error = await rejection(contacts.pick());
    expect([error.code, error.message]).toEqual([
      'failed',
      "The contacts couldn't be read.",
    ]);
  });

  it('throws a TypeError for something it cannot pick', async () => {
    stubModules();
    const contacts = await createContacts();
    await expect(
      contacts.pick({ select: 'address' as never }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe('LynxContacts.permission', () => {
  it('reads the permission when it is created', async () => {
    stubModules({ contacts: { permission: { permission: 'limited' } } });
    const contacts = await createContacts();
    expect(contacts.permission()).toBe('limited');
  });

  it('reads unsupported without the reading module, or for an unknown answer', async () => {
    stubModules({ contacts: null });
    let contacts = await createContacts();
    expect(contacts.permission()).toBe('unsupported');

    stubModules({ contacts: { permission: { permission: 'maybe' } } });
    contacts = await createContacts();
    expect(contacts.permission()).toBe('unsupported');
  });

  it('reads the permission again each time the app comes back', async () => {
    const modules = stubModules({
      contacts: { permission: { permission: 'denied' } },
    });
    const contacts = await createContacts();
    active.set(false);
    TestBed.tick();
    modules.contacts.permission.mockImplementation((done: Done) =>
      done({ permission: 'granted' }),
    );
    active.set(true);
    TestBed.tick();
    await settle();
    expect(contacts.permission()).toBe('granted');
  });

  it("keeps the person's answer over a read that started before it", async () => {
    const modules = stubModules();
    const contacts = await createContacts();
    let answerRead: Done | undefined;
    modules.contacts.permission.mockImplementation((done: Done) => {
      answerRead = done;
    });
    active.set(false);
    TestBed.tick();
    active.set(true);
    TestBed.tick();
    await settle();
    await contacts.requestPermission();
    answerRead?.({ permission: 'undetermined' });
    await settle();
    expect(contacts.permission()).toBe('granted');
  });
});

describe('LynxContacts.requestPermission', () => {
  it('asks and resolves with the answer', async () => {
    const modules = stubModules({
      contacts: { requestPermission: { permission: 'limited' } },
    });
    const contacts = await createContacts();
    await expect(contacts.requestPermission()).resolves.toBe('limited');
    expect(contacts.permission()).toBe('limited');
    expect(modules.contacts.requestPermission).toHaveBeenCalledOnce();
  });

  it('resolves unsupported without the reading module', async () => {
    stubModules({ contacts: null });
    const contacts = await createContacts();
    await expect(contacts.requestPermission()).resolves.toBe('unsupported');
  });

  it('rejects with busy while another prompt is open, and reads the permission again', async () => {
    const modules = stubModules({
      contacts: {
        permission: { permission: 'undetermined' },
        requestPermission: { error: 'busy' },
      },
    });
    const contacts = await createContacts();
    modules.contacts.permission.mockClear();
    const error = await rejection(contacts.requestPermission());
    expect(error.code).toBe('busy');
    await settle();
    expect(modules.contacts.permission).toHaveBeenCalledOnce();
    expect(contacts.permission()).toBe('undetermined');
  });
});

describe('LynxContacts.getAll', () => {
  it('reads phones and emails by default, and takes the permission the read had', async () => {
    const modules = stubModules({
      contacts: { getAll: { permission: 'limited', contacts: [ADA] } },
    });
    const contacts = await createContacts();
    await expect(contacts.getAll()).resolves.toEqual([ADA]);
    expect(modules.contacts.getAll).toHaveBeenCalledWith(
      { fields: ['phones', 'emails'] },
      expect.any(Function),
    );
    expect(contacts.permission()).toBe('limited');
  });

  it('sends the fields asked for once each', async () => {
    const modules = stubModules();
    const contacts = await createContacts();
    await contacts.getAll({
      fields: ['postalAddresses', 'postalAddresses', 'phones'],
    });
    expect(modules.contacts.getAll).toHaveBeenCalledWith(
      { fields: ['postalAddresses', 'phones'] },
      expect.any(Function),
    );
  });

  it('resolves no contacts for an answer without a list, and reads the permission again', async () => {
    const modules = stubModules({
      contacts: {
        permission: { permission: 'granted' },
        getAll: {},
      },
    });
    const contacts = await createContacts();
    modules.contacts.permission.mockClear();
    await expect(contacts.getAll()).resolves.toEqual([]);
    await settle();
    expect(modules.contacts.permission).toHaveBeenCalledOnce();
  });

  it('rejects with permission-denied when the person refuses, which the permission shows', async () => {
    stubModules({ contacts: { getAll: { error: 'permission-denied' } } });
    const contacts = await createContacts();
    const error = await rejection(contacts.getAll());
    expect(error.code).toBe('permission-denied');
    expect(contacts.permission()).toBe('denied');
  });

  it('rejects with unavailable without the reading module', async () => {
    stubModules({ contacts: null });
    const contacts = await createContacts();
    const error = await rejection(contacts.getAll());
    expect(error.code).toBe('unavailable');
    expect(contacts.permission()).toBe('unsupported');
  });

  it('reads the permission again after another failure', async () => {
    const modules = stubModules({
      contacts: { getAll: { error: 'busy' } },
    });
    const contacts = await createContacts();
    modules.contacts.permission.mockClear();
    expect((await rejection(contacts.getAll())).code).toBe('busy');
    await settle();
    expect(modules.contacts.permission).toHaveBeenCalledOnce();
  });

  it('throws a TypeError for a field it cannot read', async () => {
    const modules = stubModules();
    const contacts = await createContacts();
    await expect(
      contacts.getAll({ fields: ['birthday' as never] }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(modules.contacts.getAll).not.toHaveBeenCalled();
  });
});

describe('LynxContacts in the web preview', () => {
  const browserContacts = (picked: object[], offered?: string[]) => ({
    getProperties: offered ? vi.fn(async () => offered) : undefined,
    select: vi.fn(async () => picked),
  });

  it('picks a whole contact with the Contact Picker API', async () => {
    const api = browserContacts(
      [
        {
          name: ['', 'Ada Lovelace'],
          tel: ['+1 555 0100', '+1 555 0101'],
          email: ['ada@example.com'],
          address: [
            {
              addressLine: ['1 Main St'],
              city: 'Springfield',
              region: 'IL',
              postalCode: '62701',
              country: 'US',
            },
            {},
          ],
        },
      ],
      ['name', 'email', 'tel', 'address', 'icon'],
    );
    stubWebPreview({ contacts: api });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toEqual({
      id: '',
      name: 'Ada Lovelace',
      phones: ['+1 555 0100', '+1 555 0101'],
      emails: ['ada@example.com'],
      postalAddresses: ['1 Main St\nSpringfield IL 62701\nUS'],
    });
    expect(api.select).toHaveBeenCalledWith(
      ['name', 'tel', 'email', 'address'],
      { multiple: false },
    );
    expect(contacts.permission()).toBe('unsupported');
  });

  it('keeps the first number for a phone, and asks only for what the browser offers', async () => {
    const api = browserContacts(
      [{ tel: ['+1 555 0100', '+1 555 0101'], email: ['x@example.com'] }],
      ['tel'],
    );
    stubWebPreview({ contacts: api });
    const contacts = await createContacts();
    await expect(contacts.pick({ select: 'phone' })).resolves.toEqual({
      id: '',
      name: '',
      phones: ['+1 555 0100'],
      emails: ['x@example.com'],
      postalAddresses: [],
    });
    expect(api.select).toHaveBeenCalledWith(['tel'], { multiple: false });
  });

  it('keeps the first address for an email, and asks for every property when the browser cannot say', async () => {
    const api = browserContacts([
      { name: ['Ada'], email: ['a@example.com', 'b@example.com'] },
    ]);
    stubWebPreview({ contacts: api });
    const contacts = await createContacts();
    await expect(contacts.pick({ select: 'email' })).resolves.toMatchObject({
      emails: ['a@example.com'],
    });
    expect(api.select).toHaveBeenCalledWith(['name', 'email'], {
      multiple: false,
    });
  });

  it('resolves null when the browser answers with nothing', async () => {
    stubWebPreview({ contacts: { select: vi.fn(async () => undefined) } });
    const contacts = await createContacts();
    await expect(contacts.pick()).resolves.toBeNull();
  });

  it('asks for every property when getProperties() fails', async () => {
    const api = {
      getProperties: vi.fn(async () => {
        throw new Error('nope');
      }),
      select: vi.fn(async () => []),
    };
    stubWebPreview({ contacts: api });
    const contacts = await createContacts();
    await expect(contacts.pick({ select: 'phone' })).resolves.toBeNull();
    expect(api.select).toHaveBeenCalledWith(['name', 'tel'], {
      multiple: false,
    });
  });

  it('rejects with busy while its picker is open, and failed otherwise', async () => {
    const select = vi.fn(async () => {
      throw Object.assign(new Error('open'), { name: 'InvalidStateError' });
    });
    stubWebPreview({ contacts: { select } });
    const contacts = await createContacts();
    expect((await rejection(contacts.pick())).code).toBe('busy');
    select.mockImplementation(async () => {
      throw new Error('');
    });
    const failed = await rejection(contacts.pick());
    expect([failed.code, failed.message]).toEqual([
      'failed',
      "The contacts couldn't be read.",
    ]);
  });

  it('rejects with unavailable in a browser without the Contact Picker API', async () => {
    stubWebPreview();
    const contacts = await createContacts();
    expect((await rejection(contacts.pick())).code).toBe('unavailable');
  });

  it('cannot read the address book', async () => {
    stubWebPreview();
    const contacts = await createContacts();
    await expect(contacts.requestPermission()).resolves.toBe('unsupported');
    expect((await rejection(contacts.getAll())).code).toBe('unavailable');
    expect(contacts.permission()).toBe('unsupported');
  });
});
