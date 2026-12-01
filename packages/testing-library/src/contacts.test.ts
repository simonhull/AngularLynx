/**
 * LynxContacts in rendered specs (issue #925).
 *
 * There's no system picker or address book in a spec, so the setup file
 * gives the environment the two modules: a picker that stays open until the
 * spec calls answerContactPicker() or failContactPicker(), and an address
 * book that addContact() fills and setContactsPermission() guards. The
 * answers go through the background thread, as the shells' do.
 */

import { Component, inject, signal } from '@angular/core';
import {
  type Contact,
  ContactsError,
  type ContactSelection,
  LYNX_ELEMENTS,
  LynxContacts,
} from '@blotch/angular-lynx';
import { describe, expect, it } from 'vitest';
import {
  addContact,
  answerContactPicker,
  contactPicker,
  failContactPicker,
  fireEvent,
  render,
  screen,
  setContactsPermission,
  waitForUpdate,
} from './index.js';

/**
 * Waits until the relay's promises have settled and the view has caught up.
 */
const settle = async () => {
  for (let i = 0; i < 5; i++) await waitForUpdate();
};

const describeContact = (contact: Contact) =>
  [
    contact.name,
    ...contact.phones,
    ...contact.emails,
    ...contact.postalAddresses,
  ].join(' | ');

@Component({
  selector: 'invite-friend',
  imports: [LYNX_ELEMENTS],
  template: `
    <view (bindtap)="pick('contact')"><text>Pick a contact</text></view>
    <view (bindtap)="pick('phone')"><text>Pick a number</text></view>
    <view (bindtap)="pick('email')"><text>Pick an email</text></view>
    <view (bindtap)="findFriends()"><text>Find friends</text></view>
    <view (bindtap)="ask()"><text>Ask</text></view>
    <view (bindtap)="findAll()"><text>Find all</text></view>
    <view (bindtap)="findNames()"><text>Find names</text></view>
    <text>{{ status() }}</text>
    <text>Permission: {{ contacts.permission() }}</text>
  `,
})
class InviteFriend {
  readonly contacts = inject(LynxContacts);
  readonly status = signal('Nothing yet');

  async pick(select: ContactSelection): Promise<void> {
    try {
      const contact = await this.contacts.pick({ select });
      this.status.set(
        contact ? `Picked ${describeContact(contact)}` : 'Closed',
      );
    } catch (error) {
      this.status.set(`Failed: ${(error as ContactsError).code}`);
    }
  }

  async ask(): Promise<void> {
    this.status.set(`Asked: ${await this.contacts.requestPermission()}`);
  }

  async findNames(): Promise<void> {
    const found = await this.contacts.getAll({ fields: [] });
    this.status.set(`Found ${found.map(describeContact).join(', ')}`);
  }

  async findAll(): Promise<void> {
    const found = await this.contacts.getAll();
    this.status.set(`Found ${found.map(describeContact).join(', ')}`);
  }

  async findFriends(): Promise<void> {
    try {
      const found = await this.contacts.getAll({
        fields: ['phones', 'postalAddresses'],
      });
      this.status.set(
        `Found ${found.map(describeContact).join(', ') || 'nobody'}`,
      );
    } catch (error) {
      this.status.set(
        `Failed: ${error instanceof ContactsError ? error.code : error}`,
      );
    }
  }
}

const ADA = {
  name: 'Ada Lovelace',
  phones: ['+44 20 7946 0000', '+44 20 7946 0001'],
  emails: ['ada@example.com', 'countess@example.com'],
  postalAddresses: ['12 St James Square, London'],
};

describe('the contact picker', () => {
  it('picks a whole contact, with everything iOS hands over', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    expect(contactPicker()).toEqual({ select: 'contact' });
    answerContactPicker(ADA);
    await settle();
    expect(contactPicker()).toBeUndefined();
    expect(
      screen.getByText(
        'Picked Ada Lovelace | +44 20 7946 0000 | +44 20 7946 0001 | ada@example.com | countess@example.com | 12 St James Square, London',
      ),
    ).toBeInTheDocument();
  });

  it("picks a whole contact by name alone, as Android's picker answers an app that can't read the address book", async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    answerContactPicker(ADA, { nameOnly: true });
    await settle();
    expect(screen.getByText('Picked Ada Lovelace')).toBeInTheDocument();
  });

  it("picks one number, the contact's first or the one given", async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    expect(contactPicker()).toEqual({ select: 'phone' });
    answerContactPicker(ADA);
    await settle();
    expect(
      screen.getByText('Picked Ada Lovelace | +44 20 7946 0000'),
    ).toBeInTheDocument();

    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    answerContactPicker(ADA, { value: '+44 20 7946 0001' });
    await settle();
    expect(
      screen.getByText('Picked Ada Lovelace | +44 20 7946 0001'),
    ).toBeInTheDocument();
  });

  it('picks one email address', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick an email'));
    await settle();
    answerContactPicker(ADA, { value: 'countess@example.com' });
    await settle();
    expect(
      screen.getByText('Picked Ada Lovelace | countess@example.com'),
    ).toBeInTheDocument();
  });

  it("throws for a pick the person couldn't make, and leaves the picker open", async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick an email'));
    await settle();
    expect(() => answerContactPicker({ name: 'Grace' })).toThrow(
      /Grace for a picker of email addresses, but it has none/,
    );
    expect(() =>
      answerContactPicker(ADA, { value: 'someone@example.com' }),
    ).toThrow(/it has no someone@example.com/);
    expect(contactPicker()).toEqual({ select: 'email' });
  });

  it('names a number picker, and a contact without a name, in its error', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    expect(() => answerContactPicker({ name: '' })).toThrow(
      /a contact for a picker of phone numbers/,
    );
  });

  it('resolves null when the person closes it', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    answerContactPicker(null);
    await settle();
    expect(screen.getByText('Closed')).toBeInTheDocument();
  });

  it('answers the next picker with an answer given before it opens', async () => {
    answerContactPicker(ADA);
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    expect(
      screen.getByText('Picked Ada Lovelace | +44 20 7946 0000'),
    ).toBeInTheDocument();
  });

  it("fails a picker with the answer's own error when the answer given before it opens couldn't be picked", async () => {
    answerContactPicker({ name: 'Grace' });
    answerContactPicker(ADA);
    const { componentRef } = await render(InviteFriend);
    const failed = componentRef.instance.contacts.pick({ select: 'email' });
    await expect(failed).rejects.toThrow(
      /Grace for a picker of email addresses, but it has none/,
    );
    await expect(failed).rejects.toMatchObject({ code: 'failed' });
    // The next picker takes the next answer.
    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    expect(
      screen.getByText('Picked Ada Lovelace | +44 20 7946 0000'),
    ).toBeInTheDocument();
  });

  it('rejects a second picker while one is open, and fails as failContactPicker() says', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    fireEvent.tap(screen.getByText('Pick a number'));
    await settle();
    expect(screen.getByText('Failed: busy')).toBeInTheDocument();
    failContactPicker('unavailable');
    await settle();
    expect(screen.getByText('Failed: unavailable')).toBeInTheDocument();

    failContactPicker('failed', 'No screen.');
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    expect(screen.getByText('Failed: failed')).toBeInTheDocument();
  });

  it('needs no permission', async () => {
    setContactsPermission('denied');
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Pick a contact'));
    await settle();
    answerContactPicker(ADA);
    await settle();
    expect(screen.getByText(/^Picked Ada Lovelace/)).toBeInTheDocument();
  });
});

describe('the address book', () => {
  it('asks when it reads, and reads the fields asked for, by name', async () => {
    addContact({ name: 'Grace Hopper', phones: ['+1 555 0100'] });
    const ada = addContact(ADA);
    expect(ada).toEqual({ id: 'contact-2', ...ADA });
    await render(InviteFriend);
    await settle();
    expect(screen.getByText('Permission: undetermined')).toBeInTheDocument();
    fireEvent.tap(screen.getByText('Find friends'));
    await settle();
    expect(
      screen.getByText(
        'Found Ada Lovelace | +44 20 7946 0000 | +44 20 7946 0001 | 12 St James Square, London, Grace Hopper | +1 555 0100',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Permission: granted')).toBeInTheDocument();
  });

  it('reads phones and emails by default', async () => {
    addContact(ADA);
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Find all'));
    await settle();
    expect(
      screen.getByText(
        'Found Ada Lovelace | +44 20 7946 0000 | +44 20 7946 0001 | ada@example.com | countess@example.com',
      ),
    ).toBeInTheDocument();
  });

  it('reads names alone with no fields', async () => {
    addContact(ADA);
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Find names'));
    await settle();
    expect(screen.getByText('Found Ada Lovelace')).toBeInTheDocument();
  });

  it('reads only the shared contacts with limited access', async () => {
    addContact({ name: 'Grace Hopper' }, { shared: true });
    addContact({ name: 'Ada Lovelace' });
    setContactsPermission('limited');
    await render(InviteFriend);
    await settle();
    expect(screen.getByText('Permission: limited')).toBeInTheDocument();
    fireEvent.tap(screen.getByText('Find friends'));
    await settle();
    expect(screen.getByText('Found Grace Hopper')).toBeInTheDocument();
  });

  it('rejects with permission-denied once the person refused', async () => {
    addContact(ADA);
    setContactsPermission('denied');
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Find friends'));
    await settle();
    expect(screen.getByText('Failed: permission-denied')).toBeInTheDocument();
    expect(screen.getByText('Permission: denied')).toBeInTheDocument();
  });

  it('rejects with unavailable as in an app without permissions.contacts', async () => {
    setContactsPermission('unsupported');
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Find friends'));
    await settle();
    expect(screen.getByText('Failed: unavailable')).toBeInTheDocument();
  });

  it('starts each test with an empty address book', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Find friends'));
    await settle();
    expect(screen.getByText('Found nobody')).toBeInTheDocument();
  });

  it('asks with requestPermission()', async () => {
    await render(InviteFriend);
    fireEvent.tap(screen.getByText('Ask'));
    await settle();
    expect(screen.getByText('Asked: granted')).toBeInTheDocument();
  });
});

describe('outside the environment', () => {
  it('says the helpers need the setup file', () => {
    const env = (globalThis as any).lynxTestingEnv;
    (globalThis as any).lynxTestingEnv = undefined;
    try {
      expect(() => contactPicker()).toThrow(/setup file/);
    } finally {
      (globalThis as any).lynxTestingEnv = env;
    }
  });
});
