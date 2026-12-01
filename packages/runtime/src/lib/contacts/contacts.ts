import {
  effect,
  inject,
  Injectable,
  type Signal,
  signal,
  untracked,
} from '@angular/core';
import { LynxAppState } from '../app-state/app-state';
import { callOnBackground } from '../background-call';
import { pageWindow } from '../share/share';

/**
 * The native module behind {@link LynxContacts.pick}, which every app
 * `ng build --platform` makes has (`ContactPickerModule.swift` and
 * `ContactPickerModule.kt` in `packages/native/templates`): the system's
 * contact picker needs no permission, so it needs no opt-in either.
 */
const CONTACT_PICKER_MODULE = 'AngularLynxContactPicker';

/**
 * The native module that reads the address book, which only the apps made
 * with angular.json's `permissions.contacts` have (`ContactsModule.swift`
 * and `ContactsModule.kt`).
 */
const CONTACTS_MODULE = 'AngularLynxContacts';

/** A person from the address book. */
export type Contact = {
  /**
   * What the phone knows the contact by, the same from {@link
   * LynxContacts.pick} and {@link LynxContacts.getAll}: Contacts'
   * `identifier` on iOS and the contact's lookup key on Android, which
   * survive the person editing the contact. Another phone's ids differ.
   */
  readonly id: string;
  /**
   * The contact's name as the phone shows it, or the company's for a
   * company. Empty for a contact with neither.
   */
  readonly name: string;
  /** Their phone numbers, as the person typed them, such as `+1 555 0100`. */
  readonly phones: readonly string[];
  /** Their email addresses. */
  readonly emails: readonly string[];
  /**
   * Their postal addresses, each formatted as the phone shows it, with its
   * lines separated by `\n`. {@link LynxContacts.getAll} reads them only
   * when its `fields` ask for `postalAddresses`.
   */
  readonly postalAddresses: readonly string[];
};

/** A field of {@link Contact} that {@link LynxContacts.getAll} can read. */
export type ContactField = 'phones' | 'emails' | 'postalAddresses';

/**
 * What the person picks in {@link LynxContacts.pick}'s picker:
 * - `contact`: a whole contact. iOS hands over all its phones, emails and
 *   postal addresses. Android's picker lets the app read only the contact's
 *   name: it hands over the rest only to an app that may read the address
 *   book (angular.json's `permissions.contacts`, and the person allowing
 *   it, {@link ContactsPermission} `granted`), and otherwise the lists come
 *   back empty.
 * - `phone`: one phone number of a contact, the same on every platform: the
 *   contact comes with its name and that number in `phones`.
 * - `email`: one email address, as `phone` does.
 */
export type ContactSelection = 'contact' | 'phone' | 'email';

/** What {@link LynxContacts.pick} takes. */
export type PickContactOptions = {
  /** What the person picks. Defaults to `contact`. */
  readonly select?: ContactSelection;
};

/** What {@link LynxContacts.getAll} takes. */
export type GetContactsOptions = {
  /**
   * The fields to read besides the id and the name. The others come back
   * empty. Reading fewer is faster, and keeps less of the person's data in
   * the app. Defaults to `['phones', 'emails']`.
   */
  readonly fields?: readonly ContactField[];
};

/**
 * Whether the app may read the address book with {@link LynxContacts.getAll}.
 * {@link LynxContacts.pick} needs none of it.
 * - `granted`: the person allowed the whole address book.
 * - `limited`: the person chose which contacts to share (iOS 18 and later):
 *   {@link LynxContacts.getAll} reads only those.
 * - `denied`: the person refused, or a policy forbids it. iOS doesn't ask
 *   again, and Android stops asking after a second refusal (from Android
 *   11): only Settings can change it then.
 * - `undetermined`: the person hasn't been asked yet. The first
 *   {@link LynxContacts.getAll} or {@link LynxContacts.requestPermission}
 *   asks.
 * - `unsupported`: the host can't read the address book: Lynx Explorer, the
 *   web preview, or an app built without angular.json's
 *   `permissions.contacts`.
 */
export type ContactsPermission =
  | 'granted'
  | 'limited'
  | 'denied'
  | 'undetermined'
  | 'unsupported';

/**
 * Why {@link LynxContacts} couldn't pick or read:
 * - `unavailable`: the host has no picker, or can't read the address book
 *   (see {@link ContactsPermission}'s `unsupported`).
 * - `permission-denied`: the person refused the address book.
 * - `busy`: a picker, or Android's permission prompt, is already open.
 * - `failed`: anything else; the message has the platform's reason.
 */
export type ContactsErrorCode =
  | 'unavailable'
  | 'permission-denied'
  | 'busy'
  | 'failed';

/** The error {@link LynxContacts} rejects with. */
export class ContactsError extends Error {
  constructor(
    readonly code: ContactsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ContactsError';
  }
}

const DEFAULT_MESSAGES: Record<ContactsErrorCode, string> = {
  unavailable:
    "This host can't read the address book. Only the apps `ng build --platform` makes with angular.json's permissions.contacts can.",
  'permission-denied':
    "The person didn't allow the app to read their contacts. Only the phone's Settings can change that now.",
  busy: 'A contact picker or a permission prompt is already open.',
  failed: "The contacts couldn't be read.",
};

const PICKER_UNAVAILABLE =
  'This host has no contact picker. The apps `ng build --platform` makes have one, and the web preview has one only in a browser with the Contact Picker API (Chrome on Android).';

/**
 * The codes the shells send. One a newer shell sends that this runtime
 * doesn't know reads as `failed`, so an app's `switch` on the code stays
 * complete.
 */
const CODES: ReadonlySet<string> = new Set<ContactsErrorCode>([
  'unavailable',
  'permission-denied',
  'busy',
  'failed',
]);

const PERMISSIONS: ReadonlySet<string> = new Set<ContactsPermission>([
  'granted',
  'limited',
  'denied',
  'undetermined',
  'unsupported',
]);

const FIELDS: ReadonlySet<string> = new Set<ContactField>([
  'phones',
  'emails',
  'postalAddresses',
]);

const DEFAULT_FIELDS: readonly ContactField[] = ['phones', 'emails'];

const SELECTIONS: ReadonlySet<string> = new Set<ContactSelection>([
  'contact',
  'phone',
  'email',
]);

/** The browser's properties for each selection, which it asks the person for. */
const BROWSER_PROPERTIES: Record<ContactSelection, readonly string[]> = {
  contact: ['name', 'tel', 'email', 'address'],
  phone: ['name', 'tel'],
  email: ['name', 'email'],
};

const toPermission = (value: unknown): ContactsPermission =>
  PERMISSIONS.has(value as string)
    ? (value as ContactsPermission)
    : 'unsupported';

const toError = (code: unknown, message?: string): ContactsError => {
  const known = (
    CODES.has(code as string) ? code : 'failed'
  ) as ContactsErrorCode;
  return new ContactsError(known, message ?? DEFAULT_MESSAGES[known]);
};

/**
 * The strings of a list the shells sent, without the blanks.
 */
const strings = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === 'string' && item !== '',
      )
    : [];

/**
 * A contact as the shells or the browser describe it, in the shape the app
 * gets, so a missing or mistyped field can't reach the app's code.
 */
const toContact = (value: unknown): Contact => {
  const raw = value as Record<string, unknown>;
  return {
    id: typeof raw['id'] === 'string' ? raw['id'] : '',
    name: typeof raw['name'] === 'string' ? raw['name'] : '',
    phones: strings(raw['phones']),
    emails: strings(raw['emails']),
    postalAddresses: strings(raw['postalAddresses']),
  };
};

/** What the shells' modules answer with: their result, or `{ error, message }`. */
type Answer = {
  readonly permission?: string;
  readonly contact?: unknown;
  readonly contacts?: unknown;
  readonly canceled?: boolean;
  readonly error?: string;
  readonly message?: string;
};

/**
 * Calls one of the shells' modules, which answer through a callback on the
 * background thread, where `NativeModules` lives (callNativeModuleAsync in
 * background-call.ts keeps the callback there). A host without the module
 * rejects with `unavailable` and `unavailable`'s message.
 */
const callModule = async (
  module: string,
  method: string,
  args: readonly unknown[],
  unavailable: string,
): Promise<Answer> => {
  let answer: Answer | undefined;
  try {
    answer = (await callOnBackground('callNativeModuleAsync', module, method, [
      ...args,
    ])) as Answer | undefined;
  } catch {
    throw new ContactsError('unavailable', unavailable);
  }
  if (answer?.error !== undefined) throw toError(answer.error, answer.message);
  return answer ?? {};
};

// ─── The web preview ─────────────────────────────────────────────────────────

/** A contact as the browser's Contact Picker API describes it. */
type BrowserContact = {
  readonly name?: readonly string[];
  readonly tel?: readonly string[];
  readonly email?: readonly string[];
  readonly address?: readonly {
    readonly addressLine?: readonly string[];
    readonly city?: string;
    readonly region?: string;
    readonly postalCode?: string;
    readonly country?: string;
  }[];
};

/** The browser's Contact Picker API, which only Chrome on Android has. */
type BrowserContacts = {
  getProperties?(): Promise<readonly string[]>;
  select(
    properties: readonly string[],
    options: { multiple: boolean },
  ): Promise<readonly BrowserContact[]>;
};

/**
 * Picks with the browser's Contact Picker API, or rejects with
 * `unavailable` where the browser has none. The browser gives no id, so the
 * contact's is empty. Its picker can't pick one number or address, so a
 * `phone` or `email` selection keeps the contact's first, as the phones
 * hand over one.
 */
const pickInBrowser = async (
  page: object,
  select: ContactSelection,
): Promise<Contact | null> => {
  const contacts = (page as { navigator?: { contacts?: BrowserContacts } })
    .navigator?.contacts;
  if (typeof contacts?.select !== 'function') {
    throw new ContactsError('unavailable', PICKER_UNAVAILABLE);
  }
  // Asking for a property the browser doesn't offer rejects the whole
  // select(), and Chrome added address after name, email and tel.
  const wanted = BROWSER_PROPERTIES[select];
  let properties = wanted;
  try {
    const offered = await contacts.getProperties?.();
    if (offered) properties = wanted.filter((name) => offered.includes(name));
  } catch {
    // Ask for all of them, as a browser without getProperties() offers.
  }
  let picked: readonly BrowserContact[];
  try {
    picked = await contacts.select(properties, { multiple: false });
  } catch (error) {
    // Chrome rejects with InvalidStateError while a picker is already open.
    throw new ContactsError(
      (error as { name?: string })?.name === 'InvalidStateError'
        ? 'busy'
        : 'failed',
      (error as Error)?.message || DEFAULT_MESSAGES.failed,
    );
  }
  // An empty list is the person closing the picker.
  const [first] = picked ?? [];
  if (!first) return null;
  const phones = strings(first.tel);
  const emails = strings(first.email);
  return toContact({
    id: '',
    name: first.name?.find((name) => name.trim() !== '') ?? '',
    phones: select === 'phone' ? phones.slice(0, 1) : phones,
    emails: select === 'email' ? emails.slice(0, 1) : emails,
    postalAddresses: (first.address ?? []).map((address) =>
      [
        ...(address.addressLine ?? []),
        [address.city, address.region, address.postalCode]
          .filter(Boolean)
          .join(' '),
        address.country,
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  });
};

// ─── The service ─────────────────────────────────────────────────────────────

/**
 * Picks a contact from the person's address book, or reads it: inviting a
 * friend, splitting a bill or filling in a delivery contact.
 *
 * {@link pick} opens the system's contact picker, where the person chooses
 * one contact, or one of its phone numbers or email addresses, and the app
 * gets only that. It needs no permission and no option in angular.json, so
 * it's the one to use when the person picks: `CNContactPickerViewController`
 * on iOS and the contacts app's picker (`ACTION_PICK`) on Android. To get a
 * number or an address, pick it (`select: 'phone'` or `'email'`): picking a
 * whole contact on Android hands over only its name, unless the app may read
 * the address book (see {@link ContactSelection}).
 *
 * {@link getAll} reads every contact the person shares, to find friends who
 * already use the app, say. It needs the person's permission, which the
 * first call asks for, and angular.json's `permissions.contacts`, the reason
 * iOS shows (`NSContactsUsageDescription`), which also declares Android's
 * `READ_CONTACTS`: only an app with it has the module that reads. On iOS 18
 * and later the person can share only some contacts ({@link permission}
 * `limited`), and {@link getAll} reads those.
 *
 * App Store Review (guidelines 5.1.1 and 5.1.2) and Google Play's User Data
 * policy ask an app that uploads contacts to say so, and why, before it
 * does: show that on a screen of the app before calling {@link getAll} for
 * an upload.
 *
 * In the web preview, {@link pick} uses the browser's Contact Picker API,
 * which only Chrome on Android has, and {@link getAll} is unavailable. The
 * testing library's `addContact()`, `answerContactPicker()` and
 * `setContactsPermission()` steer a spec's address book.
 *
 * @usageNotes
 * ```typescript
 * // Injected in a field: a method has no injection context.
 * readonly #contacts = inject(LynxContacts);
 *
 * async invite() {
 *   // The person picks one of a contact's numbers: no permission needed.
 *   const contact = await this.#contacts.pick({ select: 'phone' });
 *   if (contact?.phones[0]) this.sendInvite(contact.phones[0]);
 * }
 * ```
 *
 * ```jsonc
 * // angular.json, in the build target's options, only for getAll()
 * "permissions": { "contacts": "Finds friends who already use the app" }
 * ```
 */
@Injectable({ providedIn: 'root' })
export class LynxContacts {
  readonly #permission = signal<ContactsPermission>('undetermined');
  /**
   * Whether the app may read the address book, kept up to date each time
   * the app comes back to the foreground, since the person can change it in
   * Settings meanwhile. Reading it never asks.
   */
  readonly permission: Signal<ContactsPermission> =
    this.#permission.asReadonly();

  /**
   * How many requests and reads have asked the person, so a read of the
   * permission that started before one doesn't overwrite its answer.
   */
  #asked = 0;

  constructor() {
    const appState = inject(LynxAppState);
    effect(() => {
      if (appState.active()) untracked(() => void this.#refreshPermission());
    });
  }

  async #refreshPermission(): Promise<void> {
    const asked = this.#asked;
    let permission: ContactsPermission;
    if (pageWindow()) {
      permission = 'unsupported';
    } else {
      try {
        permission = toPermission(
          (
            await callModule(
              CONTACTS_MODULE,
              'permission',
              [],
              DEFAULT_MESSAGES.unavailable,
            )
          ).permission,
        );
      } catch {
        permission = 'unsupported';
      }
    }
    if (asked === this.#asked) this.#permission.set(permission);
  }

  /**
   * Sets what asking found out. A read that started before, even while this
   * asked, can't overwrite it.
   */
  #decide(permission: ContactsPermission): void {
    this.#asked++;
    this.#permission.set(permission);
  }

  /**
   * Opens the system's contact picker, and resolves with what the person
   * picks, or `null` when they close it without picking. Needs no
   * permission.
   *
   * With `select: 'contact'` (the default), the person picks a contact. iOS
   * hands over its phones, emails and postal addresses; Android hands them
   * over only when the app may read the address book ({@link permission}
   * `granted`, which needs angular.json's `permissions.contacts`), and
   * otherwise the contact comes with its id and name and empty lists. With
   * `select: 'phone'` or `'email'`, the person picks one of a contact's
   * numbers or addresses, which the contact comes with, on every platform.
   *
   * Rejects with a {@link ContactsError}: `unavailable` where the host has
   * no picker (Lynx Explorer), `busy` while a picker is already open.
   *
   * @throws TypeError - When `select` isn't a {@link ContactSelection}.
   */
  async pick(options: PickContactOptions = {}): Promise<Contact | null> {
    const select = options.select ?? 'contact';
    if (!SELECTIONS.has(select)) {
      throw new TypeError(
        `${String(select)} isn't something to pick: use contact, phone or email.`,
      );
    }
    const page = pageWindow();
    if (page) return pickInBrowser(page, select);
    const answer = await callModule(
      CONTACT_PICKER_MODULE,
      'pick',
      [{ select }],
      PICKER_UNAVAILABLE,
    );
    if (answer.canceled || answer.contact == null) return null;
    return toContact(answer.contact);
  }

  /**
   * Asks the person to let the app read their contacts, if they haven't
   * been asked, and resolves with the {@link permission} after they answer.
   *
   * {@link getAll} asks by itself. Call this first to ask at a moment of the
   * app's choosing, such as after a screen that says what the app does with
   * the contacts, which App Store Review and Google Play ask for before an
   * upload.
   */
  async requestPermission(): Promise<ContactsPermission> {
    if (pageWindow()) {
      this.#decide('unsupported');
      return this.#permission();
    }
    // Asking starts now: a read of the permission from before it can't
    // overwrite the answer.
    this.#asked++;
    try {
      const answer = await callModule(
        CONTACTS_MODULE,
        'requestPermission',
        [],
        DEFAULT_MESSAGES.unavailable,
      );
      this.#decide(toPermission(answer.permission));
    } catch (error) {
      // Another prompt being open refuses nothing: the permission is what it
      // was, which a fresh read finds.
      if ((error as ContactsError).code === 'busy') {
        void this.#refreshPermission();
        throw error;
      }
      this.#decide('unsupported');
    }
    return this.#permission();
  }

  /**
   * Reads every contact the app may: the whole address book, or with a
   * `limited` {@link permission}, the contacts the person shared. Asks the
   * person first if they haven't been asked. Contacts come sorted as the
   * phone sorts them, by name.
   *
   * Rejects with a {@link ContactsError}: `permission-denied` when the
   * person refuses, `unavailable` where the host can't read the address
   * book (an app without angular.json's `permissions.contacts`, Lynx
   * Explorer or the web preview), and `busy` while Android shows another
   * permission prompt.
   *
   * @throws TypeError - When `fields` names a field that isn't a
   *   {@link ContactField}.
   */
  async getAll(options: GetContactsOptions = {}): Promise<readonly Contact[]> {
    const fields = options.fields ?? DEFAULT_FIELDS;
    for (const field of fields) {
      if (!FIELDS.has(field)) {
        throw new TypeError(
          `${String(field)} isn't a contact field: use phones, emails or postalAddresses.`,
        );
      }
    }
    if (pageWindow()) {
      this.#decide('unsupported');
      throw new ContactsError('unavailable', DEFAULT_MESSAGES.unavailable);
    }
    this.#asked++;
    let answer: Answer;
    try {
      answer = await callModule(
        CONTACTS_MODULE,
        'getAll',
        [{ fields: [...new Set(fields)] }],
        DEFAULT_MESSAGES.unavailable,
      );
    } catch (error) {
      const { code } = error as ContactsError;
      if (code === 'permission-denied') this.#decide('denied');
      else if (code === 'unavailable') this.#decide('unsupported');
      else void this.#refreshPermission();
      throw error;
    }
    // The shells answer with the permission the read had, which asking may
    // have just settled.
    if (answer.permission !== undefined) {
      this.#decide(toPermission(answer.permission));
    } else {
      void this.#refreshPermission();
    }
    return Array.isArray(answer.contacts) ? answer.contacts.map(toContact) : [];
  }
}
