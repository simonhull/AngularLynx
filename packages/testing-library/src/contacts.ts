import type {
  Contact,
  ContactSelection,
  ContactsPermission,
} from '@blotch/angular-lynx';

/** What `LynxContacts` calls, named as the shells name their modules. */
const PICKER_MODULE = 'AngularLynxContactPicker';
const CONTACTS_MODULE = 'AngularLynxContacts';

/**
 * Whether the fake phone lets the app read its address book, as
 * `@blotch/angular-lynx`'s `ContactsPermission` names it.
 */
export type FakeContactsPermission = ContactsPermission;

/**
 * A contact for {@link addContact} or {@link answerContactPicker}: a name,
 * and whatever else the spec needs. The lists default to empty, and
 * {@link addContact} makes up an id.
 */
export type FakeContact = {
  readonly id?: string;
  readonly name: string;
  readonly phones?: readonly string[];
  readonly emails?: readonly string[];
  readonly postalAddresses?: readonly string[];
};

/** What {@link addContact} takes. */
export type AddContactOptions = {
  /**
   * Whether the person shared this contact with the app when they chose
   * which to share (iOS 18's limited access): with
   * `setContactsPermission('limited')`, `getAll()` reads only these.
   */
  readonly shared?: boolean;
};

/** How {@link answerContactPicker} picks. */
export type AnswerContactPickerOptions = {
  /**
   * The number (for `select: 'phone'`) or the address (for `'email'`) the
   * person picks. Defaults to the contact's first.
   */
  readonly value?: string;
  /**
   * Answers a whole contact (`select: 'contact'`) as Android's picker does
   * for an app that can't read the address book: with its id and name, and
   * empty lists. By default the fake answers as iOS's picker does, with all
   * of them, which is also Android's answer to an app that holds
   * `READ_CONTACTS`.
   */
  readonly nameOnly?: boolean;
};

/** The picker the app has open, as {@link contactPicker} reports it. */
export type FakeContactPickerInfo = {
  /** What the app asked the person to pick. */
  readonly select: ContactSelection;
};

type Done = (answer: object) => void;

type FakeContactsModules = {
  permissionState: FakeContactsPermission;
  readonly contacts: { contact: Contact; shared: boolean }[];
  ids: number;
  /** The open picker, until it's answered. */
  open: { select: ContactSelection; done: Done } | undefined;
  /** Answers given before the picker opened, for the next ones in turn. */
  readonly queued: ((select: ContactSelection) => object)[];
};

/** The part of `@lynx-js/testing-environment`'s environment this uses. */
type TestingEnvironment = {
  readonly backgroundThread: {
    readonly globalThis: { NativeModules?: Record<string, unknown> };
  };
  switchToBackgroundThread(): void;
  switchToMainThread(): void;
};

const failure = (error: string, message: string) => ({ error, message });

const full = (contact: FakeContact, id: string): Contact => ({
  id: contact.id ?? id,
  name: contact.name,
  phones: [...(contact.phones ?? [])],
  emails: [...(contact.emails ?? [])],
  postalAddresses: [...(contact.postalAddresses ?? [])],
});

/**
 * The contact a picker answers with, as the shells pick: one number or
 * address for `phone` and `email`, and the whole contact (or, with
 * `nameOnly`, its name alone) for `contact`.
 */
const picked = (
  contact: Contact,
  select: ContactSelection,
  options: AnswerContactPickerOptions,
): Contact => {
  if (select === 'contact') {
    return options.nameOnly
      ? { ...contact, phones: [], emails: [], postalAddresses: [] }
      : contact;
  }
  const values = select === 'phone' ? contact.phones : contact.emails;
  const value = options.value ?? values[0];
  // The system's picker only lets the person tap a contact that has one,
  // and then one of its own.
  if (value === undefined || !values.includes(value)) {
    throw new Error(
      `answerContactPicker() was given ${contact.name || 'a contact'} for a picker of ${select === 'phone' ? 'phone numbers' : 'email addresses'}, but ${value === undefined ? 'it has none' : `it has no ${value}`}: the person couldn't pick that.`,
    );
  }
  return {
    ...contact,
    phones: select === 'phone' ? [value] : [],
    emails: select === 'email' ? [value] : [],
    postalAddresses: [],
  };
};

/**
 * Gives the environment's background thread the two modules behind
 * `LynxContacts`: the contact picker every app has
 * (`AngularLynxContactPicker`), which stays open until
 * {@link answerContactPicker} or {@link failContactPicker} closes it, and
 * the address book of an app with angular.json's `permissions.contacts`
 * (`AngularLynxContacts`), which holds the contacts {@link addContact} adds.
 * Its person hasn't been asked yet: the first `getAll()` asks, and they
 * allow it, unless {@link setContactsPermission} says otherwise.
 * `LynxContacts` reaches them through the background thread, as it reaches
 * the shells' modules, so specs see the runtime's own behavior.
 *
 * It runs each time the environment injects the background thread's
 * globals: when it's created, and on the reset after each test, so each
 * test starts with an empty address book and no picker open.
 */
export const installContactsModule = (threadGlobals: {
  NativeModules?: Record<string, unknown>;
}): void => {
  const state: FakeContactsModules = {
    permissionState: 'undetermined',
    contacts: [],
    ids: 0,
    open: undefined,
    queued: [],
  };
  const ask = () => {
    // The person allows it when asked, as most do.
    if (state.permissionState === 'undetermined') {
      state.permissionState = 'granted';
    }
  };
  const picker = {
    state,
    pick({ select }: { select: ContactSelection }, done: Done) {
      if (state.open) {
        done(failure('busy', 'The contact picker is already open.'));
        return;
      }
      const answer = state.queued.shift();
      if (answer) {
        let result: object;
        try {
          result = answer(select);
        } catch (error) {
          // An answer given before the picker opened is only checked now,
          // in the app's call. Thrown here, the runtime would read it as a
          // host without the module and reject with `unavailable`, so the
          // spec would never see what was wrong with its answer.
          result = failure('failed', (error as Error).message);
        }
        done(result);
        return;
      }
      state.open = { select, done };
    },
  };
  const contacts = {
    permission: (done: Done) => done({ permission: state.permissionState }),
    requestPermission: (done: Done) => {
      ask();
      done({ permission: state.permissionState });
    },
    getAll: (options: { fields: readonly string[] }, done: Done) => {
      ask();
      if (state.permissionState === 'unsupported') {
        done(failure('unavailable', "The fake phone can't read contacts."));
        return;
      }
      if (state.permissionState === 'denied') {
        done(
          failure(
            'permission-denied',
            "The person didn't allow the app to read their contacts.",
          ),
        );
        return;
      }
      const fields = new Set(options.fields);
      const limited = state.permissionState === 'limited';
      done({
        permission: state.permissionState,
        contacts: state.contacts
          .filter(({ shared }) => !limited || shared)
          .map(({ contact }) => ({
            id: contact.id,
            name: contact.name,
            phones: fields.has('phones') ? contact.phones : [],
            emails: fields.has('emails') ? contact.emails : [],
            postalAddresses: fields.has('postalAddresses')
              ? contact.postalAddresses
              : [],
          }))
          // As the phones sort them, by name.
          .sort((a, b) => a.name.localeCompare(b.name)),
      });
    },
  };
  threadGlobals.NativeModules = {
    ...threadGlobals.NativeModules,
    [PICKER_MODULE]: picker,
    [CONTACTS_MODULE]: contacts,
  };
};

/**
 * The fake modules' state, read through the environment rather than kept
 * here: under `ng test`, the setup file and the specs can load different
 * copies of this file.
 */
const fakeState = (
  caller: string,
): { env: TestingEnvironment; state: FakeContactsModules } => {
  const env = (globalThis as any).lynxTestingEnv as
    | TestingEnvironment
    | undefined;
  const picker = env?.backgroundThread.globalThis.NativeModules?.[
    PICKER_MODULE
  ] as { state: FakeContactsModules } | undefined;
  if (!env || !picker) {
    throw new Error(
      `${caller}() needs the testing library's environment, which its setup file installs.`,
    );
  }
  return { env, state: picker.state };
};

/**
 * Closes the open picker with `answer`, or, when none is open, queues it
 * for the next one.
 */
const answerPicker = (
  caller: string,
  answer: (select: ContactSelection) => object,
): void => {
  const { env, state } = fakeState(caller);
  const open = state.open;
  if (!open) {
    state.queued.push(answer);
    return;
  }
  // Worked out before the picker closes, so an answer the person couldn't
  // give throws and leaves it open.
  const result = answer(open.select);
  state.open = undefined;
  // The shells call back on the background thread, which relays the answer
  // to the main thread, where specs run: it comes back afterwards.
  env.switchToBackgroundThread();
  try {
    open.done(result);
  } finally {
    env.switchToMainThread();
  }
};

/**
 * Adds a contact to the fake phone's address book, which
 * `LynxContacts.getAll()` reads, and returns it as the app gets it: with
 * empty lists for the fields it leaves out, and an id of its own unless it
 * has one. Each test starts with an empty address book.
 *
 * @example
 * ```ts
 * addContact({ name: 'Ada Lovelace', phones: ['+44 20 7946 0000'] });
 * await render(FindFriends);
 * fireEvent.tap(screen.getByText('Find friends'));
 * await waitForUpdate();
 * expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
 * ```
 */
export const addContact = (
  contact: FakeContact,
  options: AddContactOptions = {},
): Contact => {
  const { state } = fakeState('addContact');
  const added = full(contact, `contact-${++state.ids}`);
  state.contacts.push({ contact: added, shared: options.shared ?? false });
  return added;
};

/**
 * Closes the contact picker as the person would: the open
 * `LynxContacts.pick()` resolves with what they picked, or with `null` for
 * `null` (they closed it), and when none is open, the next one does as soon
 * as it's called. Each call answers one picker, in order. The answer
 * reaches the app through the background thread, as on a phone: wait for it
 * with `waitForUpdate()`.
 *
 * It picks as the phones do, for what the app asked to pick:
 * - `select: 'phone'` or `'email'`: one of the contact's numbers or
 *   addresses, its first or `options.value`, which is all the app gets
 *   besides its name. It throws for a contact without one, which the
 *   system's picker wouldn't let the person tap. Given before the picker
 *   opens, it can't throw in the spec, so the picker fails instead, with a
 *   `ContactsError` whose code is `failed` and whose message says why.
 * - `select: 'contact'`: the whole contact, as iOS hands it over, or with
 *   `options.nameOnly`, its id and name alone, as Android's picker hands it
 *   to an app that can't read the address book.
 *
 * The contact needn't be in the address book {@link addContact} fills.
 *
 * @example
 * ```ts
 * fireEvent.tap(screen.getByText('Invite a friend'));
 * answerContactPicker({ name: 'Ada', phones: ['+1 555 0100'] });
 * await waitForUpdate();
 * expect(screen.getByText('Invited +1 555 0100')).toBeInTheDocument();
 * ```
 */
export const answerContactPicker = (
  contact: FakeContact | null,
  options: AnswerContactPickerOptions = {},
): void => {
  const whole = contact && full(contact, contact.id ?? '');
  answerPicker('answerContactPicker', (select) =>
    whole ? { contact: picked(whole, select, options) } : { canceled: true },
  );
};

/**
 * Ends the open `LynxContacts.pick()`, or the next one, with a
 * `ContactsError` of `code`: `unavailable` for a phone without a contacts
 * app, or `failed`.
 */
export const failContactPicker = (
  code: 'unavailable' | 'failed',
  message?: string,
): void =>
  answerPicker('failContactPicker', () =>
    failure(code, message ?? "The contact picker couldn't open."),
  );

/**
 * The contact picker the app has open, and what it asked the person to
 * pick, or `undefined` when none is open.
 */
export const contactPicker = (): FakeContactPickerInfo | undefined => {
  const open = fakeState('contactPicker').state.open;
  return open && { select: open.select };
};

/**
 * Sets whether the fake phone lets the app read its address book: what
 * `LynxContacts.permission` reads, and what `getAll()` finds. `granted`
 * reads every contact {@link addContact} added, `limited` only those added
 * with `shared`, `denied` has `getAll()` reject with `permission-denied`,
 * and `unsupported` with `unavailable`, as in an app without angular.json's
 * `permissions.contacts`. `undetermined`, where each test starts, has the
 * next `getAll()` or `requestPermission()` ask and the person allow it.
 *
 * The picker needs no permission, so this changes nothing about it.
 *
 * Set it before the component that injects `LynxContacts` renders: the
 * service reads the permission when it's created, and each time the app
 * comes back to the foreground.
 */
export const setContactsPermission = (
  permission: FakeContactsPermission,
): void => {
  fakeState('setContactsPermission').state.permissionState = permission;
};
