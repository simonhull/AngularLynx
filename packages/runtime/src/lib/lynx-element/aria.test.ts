// cspell:words Onglet Coché
import { describe, expect, it } from 'vitest';
import {
  accessibilityFromAria,
  type AriaContext,
  LABELED_BY_TEXT,
  traitsFromAriaStates,
  roleTraitsOf,
} from './aria';
import { ENGLISH_ACCESSIBILITY_WORDS } from './aria-words';

const IOS: AriaContext = {
  android: false,
  words: ENGLISH_ACCESSIBILITY_WORDS,
};
const ANDROID: AriaContext = { ...IOS, android: true };

/**
 * What `attributes` give, as an object, on iOS unless told otherwise.
 */
const lynxOf = (
  attributes: Record<string, string>,
  context: AriaContext = IOS,
): Record<string, unknown> =>
  Object.fromEntries(
    accessibilityFromAria(new Map(Object.entries(attributes)), context),
  );

/**
 * The `accessibility-value` that `attributes` give.
 */
const valueOf = (
  attributes: Record<string, string>,
  context: AriaContext = IOS,
): unknown => lynxOf(attributes, context)['accessibility-value'];

describe('accessibilityFromAria', () => {
  describe('aria-checked', () => {
    it('says whether it is checked', () => {
      expect(valueOf({ role: 'checkbox', 'aria-checked': 'true' })).toBe(
        'Checked',
      );
      expect(valueOf({ role: 'checkbox', 'aria-checked': 'false' })).toBe(
        'Unchecked',
      );
      expect(valueOf({ role: 'checkbox', 'aria-checked': 'mixed' })).toBe(
        'Partially checked',
      );
    });

    it('says On or Off for a switch, which has no mixed state', () => {
      expect(valueOf({ role: 'switch', 'aria-checked': 'true' })).toBe('On');
      expect(valueOf({ role: 'switch', 'aria-checked': 'false' })).toBe('Off');
      expect(valueOf({ role: 'switch', 'aria-checked': 'mixed' })).toBe('Off');
    });

    it('says nothing for a value that is no state', () => {
      expect(valueOf({ 'aria-checked': '' })).toBeUndefined();
      expect(valueOf({ 'aria-checked': 'undefined' })).toBeUndefined();
    });

    it('gives way to aria-valuetext', () => {
      expect(
        valueOf({
          role: 'switch',
          'aria-checked': 'true',
          'aria-valuetext': 'Wi-Fi on',
        }),
      ).toBe('Wi-Fi on');
    });
  });

  describe('aria-pressed', () => {
    it('says whether it is pressed', () => {
      expect(valueOf({ 'aria-pressed': 'true' })).toBe('Pressed');
      expect(valueOf({ 'aria-pressed': 'false' })).toBe('Not pressed');
      expect(valueOf({ 'aria-pressed': 'mixed' })).toBe('Partially pressed');
      expect(valueOf({ 'aria-pressed': 'undefined' })).toBeUndefined();
    });

    it("adds iOS's selected trait while pressed, once beside aria-selected", () => {
      expect(traitsFromAriaStates(new Map([['aria-pressed', 'true']]))).toEqual(
        ['selected'],
      );
      expect(
        traitsFromAriaStates(new Map([['aria-pressed', 'false']])),
      ).toEqual([]);
      expect(
        traitsFromAriaStates(
          new Map([
            ['aria-pressed', 'true'],
            ['aria-selected', 'true'],
          ]),
        ),
      ).toEqual(['selected']);
    });
  });

  describe('aria-expanded', () => {
    it('says whether it is expanded', () => {
      expect(valueOf({ 'aria-expanded': 'true' })).toBe('Expanded');
      expect(valueOf({ 'aria-expanded': 'false' })).toBe('Collapsed');
      expect(valueOf({ 'aria-expanded': 'undefined' })).toBeUndefined();
    });

    it('says each state the element has, in turn', () => {
      expect(
        valueOf({
          role: 'menuitemcheckbox',
          'aria-checked': 'true',
          'aria-expanded': 'false',
        }),
      ).toBe('Checked, Collapsed');
    });
  });

  describe('aria-valuenow', () => {
    it('is a percentage of the range for a progress bar, a meter and a slider', () => {
      expect(valueOf({ role: 'progressbar', 'aria-valuenow': '40' })).toBe(
        '40%',
      );
      expect(
        valueOf({
          role: 'meter',
          'aria-valuenow': '5',
          'aria-valuemin': '0',
          'aria-valuemax': '10',
        }),
      ).toBe('50%');
      expect(
        valueOf({
          role: 'slider',
          'aria-valuenow': '-5',
          'aria-valuemin': '-10',
          'aria-valuemax': '20',
        }),
      ).toBe('17%');
    });

    it('is the number itself for any other role, or none', () => {
      expect(valueOf({ role: 'spinbutton', 'aria-valuenow': '3' })).toBe('3');
      expect(valueOf({ 'aria-valuenow': '2.5' })).toBe('2.5');
    });

    it('is the number itself when the range is empty', () => {
      expect(
        valueOf({
          role: 'progressbar',
          'aria-valuenow': '3',
          'aria-valuemin': '5',
          'aria-valuemax': '5',
        }),
      ).toBe('3');
    });

    it('reads the default range for a bound that is no number', () => {
      expect(
        valueOf({
          role: 'progressbar',
          'aria-valuenow': '25',
          'aria-valuemin': 'low',
          'aria-valuemax': '',
        }),
      ).toBe('25%');
    });

    it('says nothing for a value that is no number, as an indeterminate bar has', () => {
      expect(
        valueOf({ role: 'progressbar', 'aria-valuenow': 'half' }),
      ).toBeUndefined();
      expect(valueOf({ role: 'progressbar', 'aria-valuenow': '' })).toBe(
        undefined,
      );
      expect(valueOf({ role: 'progressbar' })).toBeUndefined();
    });

    it('gives way to aria-valuetext', () => {
      expect(
        valueOf({
          role: 'progressbar',
          'aria-valuenow': '40',
          'aria-valuetext': '40 of 100 files',
        }),
      ).toBe('40 of 100 files');
    });
  });

  describe('aria-selected and aria-disabled on Android', () => {
    it('say the states Android has no trait for', () => {
      expect(valueOf({ 'aria-selected': 'true' }, ANDROID)).toBe('Selected');
      expect(valueOf({ 'aria-disabled': 'true' }, ANDROID)).toBe('Disabled');
      expect(
        valueOf({ 'aria-selected': 'true', 'aria-disabled': 'true' }, ANDROID),
      ).toBe('Selected, Disabled');
      expect(
        valueOf(
          { 'aria-selected': 'false', 'aria-disabled': 'false' },
          ANDROID,
        ),
      ).toBeUndefined();
    });

    it("follow the other states' words, and give way to aria-valuetext", () => {
      expect(
        valueOf({ 'aria-expanded': 'true', 'aria-selected': 'true' }, ANDROID),
      ).toBe('Expanded, Selected');
      expect(
        valueOf(
          {
            role: 'checkbox',
            'aria-checked': 'true',
            'aria-disabled': 'true',
          },
          ANDROID,
        ),
      ).toBe('Checked, Disabled');
      expect(
        valueOf(
          { 'aria-valuetext': '3 of 5', 'aria-disabled': 'true' },
          ANDROID,
        ),
      ).toBe('3 of 5');
    });

    it('are traits on iOS, not text', () => {
      expect(
        valueOf({ 'aria-selected': 'true', 'aria-disabled': 'true' }),
      ).toBeUndefined();
    });
  });

  describe('aria-modal', () => {
    it("keeps the screen reader inside a modal, as Lynx's exclusive focus does", () => {
      expect(
        lynxOf({ role: 'dialog', 'aria-modal': 'true' })[
          'accessibility-exclusive-focus'
        ],
      ).toBe(true);
      expect(lynxOf({ role: 'dialog', 'aria-modal': 'false' })).toEqual({});
    });
  });

  describe('aria-labelledby', () => {
    it('labels the element with the text it was resolved to', () => {
      expect(
        lynxOf({ [LABELED_BY_TEXT]: 'Shipping address' })[
          'accessibility-label'
        ],
      ).toBe('Shipping address');
    });

    it('comes before aria-label and an image’s alt, as on the web', () => {
      expect(
        lynxOf({ 'aria-label': 'Own', [LABELED_BY_TEXT]: 'Referenced' })[
          'accessibility-label'
        ],
      ).toBe('Referenced');
      expect(
        lynxOf({ alt: 'Alt', [LABELED_BY_TEXT]: 'Referenced' })[
          'accessibility-label'
        ],
      ).toBe('Referenced');
    });

    it('labels nothing with text that is empty, leaving the aria-label or the alt', () => {
      expect(
        lynxOf({ 'aria-label': 'Own', alt: 'Alt', [LABELED_BY_TEXT]: '' }),
      ).toEqual({ 'accessibility-label': 'Own' });
      expect(lynxOf({ alt: 'Alt', [LABELED_BY_TEXT]: '' })).toEqual({
        'accessibility-label': 'Alt',
      });
      expect(lynxOf({ [LABELED_BY_TEXT]: '' })).toEqual({});
    });
  });

  describe('roles', () => {
    it('gives the remaining roles a stop, the nearest iOS trait and a name for TalkBack', () => {
      expect(lynxOf({ role: 'tab' })).toEqual({
        'accessibility-element': true,
        'accessibility-role-description': 'Tab',
      });
      expect(roleTraitsOf(new Map([['role', 'tab']]))).toBe('button');
      expect(roleTraitsOf(new Map([['role', 'radio']]))).toBe('button');
      expect(roleTraitsOf(new Map([['role', 'menuitem']]))).toBe('button');
      expect(roleTraitsOf(new Map([['role', 'option']]))).toBe('button');
      expect(roleTraitsOf(new Map([['role', 'slider']]))).toBeNull();
      expect(roleTraitsOf(new Map([['role', 'textbox']]))).toBeNull();
      expect(roleTraitsOf(new Map([['role', 'combobox']]))).toBeNull();
    });

    it.each([
      ['radio', 'Radio button'],
      ['menuitemradio', 'Radio button'],
      ['menuitem', 'Menu item'],
      ['menuitemcheckbox', 'checkbox'],
      ['option', 'Option'],
      ['slider', 'Slider'],
      ['spinbutton', 'Spin button'],
      ['combobox', 'Combo box'],
      ['textbox', 'Text field'],
      ['meter', 'progressbar'],
    ])('names role="%s" "%s" for TalkBack', (role, description) => {
      expect(lynxOf({ role })).toEqual({
        'accessibility-element': true,
        'accessibility-role-description': description,
      });
    });

    it("says the app's own words", () => {
      const words = {
        ...ENGLISH_ACCESSIBILITY_WORDS,
        tab: 'Onglet',
        checked: 'Coché',
        percent: (percent: number) => `${percent} %`,
      };
      const context = { android: true, words };

      expect(lynxOf({ role: 'tab' }, context)).toMatchObject({
        'accessibility-role-description': 'Onglet',
      });
      expect(valueOf({ 'aria-checked': 'true' }, context)).toBe('Coché');
      expect(
        valueOf({ role: 'progressbar', 'aria-valuenow': '40' }, context),
      ).toBe('40 %');
    });
  });
});
