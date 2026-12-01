import { Component, inject, signal } from '@angular/core';
import {
  ContactsError,
  type ContactSelection,
  LYNX_ELEMENTS,
  LynxContacts,
} from '@blotch/angular-lynx';

/**
 * LynxContacts (issue #925), which native/contacts.yaml checks. "Pick
 * contact", "Pick phone" and "Pick email" open the system's picker, which
 * every app has, for a whole contact, one number or one address: the
 * "Contacts" line shows what was picked (the name, with how many numbers and
 * addresses for a contact, or the one value), `canceled`, or the
 * ContactsError's code. "Read contacts" reads the address book with
 * getAll(), which the app can because the harness sets angular.json's
 * `permissions.contacts`, and shows how many it read. Lynx Explorer has
 * neither module: `unavailable`.
 *
 * A page of its own, opened from the counter page's "Open contacts": the
 * other pages fill CI's 320x640 Android emulator screen below the counter
 * page, and the storage page, where these were, had them past its bottom
 * edge. The "Contacts" line has a row of its own, so a long number or
 * address doesn't push the buttons off the screen.
 */
@Component({
  selector: 'app-contacts',
  imports: [LYNX_ELEMENTS],
  template: `
    <view style="display: flex; flex-direction: row; margin-top: 16px;">
      <text flatten="false" (bindtap)="pick('contact')">Pick contact</text>
      <text flatten="false" style="margin-left: 16px;" (bindtap)="pick('phone')"
        >Pick phone</text
      >
      <text flatten="false" style="margin-left: 16px;" (bindtap)="pick('email')"
        >Pick email</text
      >
    </view>
    <text flatten="false" style="margin-top: 8px;" (bindtap)="readAll()"
      >Read contacts</text
    >
    <text flatten="false" style="margin-top: 8px;"
      >Contacts: {{ contacts() }}</text
    >
  `,
})
export class ContactsRoute {
  readonly #contacts = inject(LynxContacts);
  readonly contacts = signal('tap');

  pick(select: ContactSelection): void {
    this.contacts.set('…');
    this.#contacts.pick({ select }).then(
      (contact) => {
        if (!contact) {
          this.contacts.set('canceled');
        } else if (select === 'contact') {
          this.contacts.set(
            `${contact.name} ${contact.phones.length}p ${contact.emails.length}e`,
          );
        } else {
          this.contacts.set(
            `${contact.name} ${[...contact.phones, ...contact.emails].join(' ')}`,
          );
        }
      },
      (error: unknown) => this.#failed(error),
    );
  }

  readAll(): void {
    this.contacts.set('…');
    this.#contacts.getAll().then(
      (all) =>
        this.contacts.set(`${all.length} read, ${this.#contacts.permission()}`),
      (error: unknown) => this.#failed(error),
    );
  }

  #failed(error: unknown): void {
    this.contacts.set(
      error instanceof ContactsError ? error.code : String(error),
    );
  }
}
