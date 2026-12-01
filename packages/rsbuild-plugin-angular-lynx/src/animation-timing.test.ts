import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { animationTimingOf } from './animation-timing.js';

/**
 * What the rule in `css` sets, as plain objects.
 */
const timing = (css: string) =>
  Object.fromEntries(
    [...animationTimingOf(postcss.parse(css).first as Rule)].map(
      ([property, { value, important }]) => [
        property,
        important ? `${value} !important` : value,
      ],
    ),
  );

describe('animationTimingOf', () => {
  it('reads nothing from a rule without an animation or transition', () => {
    expect(timing('.a { opacity: 0; color: red }')).toEqual({});
  });

  it('reads the longhands as comma lists', () => {
    expect(
      timing(`.a {
        animation-name: fade,slide;
        animation-duration: 300ms ,0.5s;
        animation-delay: 0s;
        animation-iteration-count: infinite;
        transition-property: opacity, transform;
        transition-duration: 200ms;
        transition-delay: 50ms;
      }`),
    ).toEqual({
      'animation-name': 'fade, slide',
      'animation-duration': '300ms, 0.5s',
      'animation-delay': '0s',
      'animation-iteration-count': 'infinite',
      'transition-property': 'opacity, transform',
      'transition-duration': '200ms',
      'transition-delay': '50ms',
    });
  });

  it('drops the empty item of a list that ends in a comma', () => {
    expect(timing('.a { animation-duration: 1s, }')).toEqual({
      'animation-duration': '1s',
    });
  });

  it('expands the animation shorthand as CSS reads it', () => {
    expect(
      timing(
        '.a { animation: fade 300ms cubic-bezier(0, 0, 1, 1) 100ms 2 both, spin 1s linear infinite }',
      ),
    ).toEqual({
      'animation-name': 'fade, spin',
      'animation-duration': '300ms, 1s',
      'animation-delay': '100ms, 0s',
      'animation-iteration-count': '2, infinite',
    });
    expect(timing('.a { animation: fade none 1s }')['animation-name']).toBe(
      'fade',
    );
    expect(timing('.a { animation: 250ms ease-in forwards none }')).toEqual({
      'animation-name': 'none',
      'animation-duration': '250ms',
      'animation-delay': '0s',
      'animation-iteration-count': '1',
    });
  });

  // CSS gives each keyword to the first role it can fill that's still
  // empty, and what's left over is the name.
  it('reads a keyword as the name once its own role is filled', () => {
    expect(
      timing('.a { animation: 3s none backwards }')['animation-name'],
    ).toBe('backwards');
    expect(
      timing('.a { animation: ease-in linear 1s }')['animation-name'],
    ).toBe('linear');
    // Two names: invalid, so the declaration is dropped.
    expect(
      timing('.a { animation: normal reverse paused running 1s }'),
    ).toEqual({});
    expect(timing('.a { animation: fade 300ms both }')['animation-name']).toBe(
      'fade',
    );
    expect(timing('.a { animation: 1s ease }')['animation-name']).toBe('none');
  });

  it('expands the transition shorthand, with `all` when it names no property', () => {
    expect(
      timing(
        '.a { transition: opacity 200ms ease-out 50ms allow-discrete, 300ms steps(4) normal }',
      ),
    ).toEqual({
      'transition-property': 'opacity, all',
      'transition-duration': '200ms, 300ms',
      'transition-delay': '50ms, 0s',
    });
  });

  it('reads what a shorthand leaves out as its initial value', () => {
    expect(timing('.a { animation: fade }')).toEqual({
      'animation-name': 'fade',
      'animation-duration': '0s',
      'animation-delay': '0s',
      'animation-iteration-count': '1',
    });
    expect(timing('.a { transition: opacity , transform 1s  2s }')).toEqual({
      'transition-property': 'opacity, transform',
      'transition-duration': '0s, 1s',
      'transition-delay': '0s, 2s',
    });
  });

  it('takes the last declaration, unless an earlier one is !important', () => {
    expect(
      timing(
        '.a { animation-duration: 1s; animation: fade 300ms; transition-duration: 2s !important; transition: 100ms }',
      ),
    ).toEqual({
      'animation-name': 'fade',
      'animation-duration': '300ms',
      'animation-delay': '0s',
      'animation-iteration-count': '1',
      'transition-property': 'all',
      'transition-duration': '2s !important',
      'transition-delay': '0s',
    });
  });

  // CSS drops an invalid declaration whole, so the one before it stands.
  it('drops an invalid shorthand, as CSS does', () => {
    for (const invalid of [
      'fade 1s 2 3',
      'fade slide 1s',
      'fade 1s 2s 3s',
      'fade 1s ease ease ease',
    ]) {
      expect(
        timing(`.a { animation: fade 300ms; animation: ${invalid} }`),
      ).toEqual({
        'animation-name': 'fade',
        'animation-duration': '300ms',
        'animation-delay': '0s',
        'animation-iteration-count': '1',
      });
    }
    expect(
      timing('.a { transition: opacity 1s; transition: opacity transform 1s }'),
    ).toEqual({
      'transition-property': 'opacity',
      'transition-duration': '1s',
      'transition-delay': '0s',
    });
    expect(timing('.a { transition: opacity 1s 2s 3s }')).toEqual({});
  });

  it("can't read a var() or a CSS-wide keyword", () => {
    expect(timing('.a { animation-duration: var(--d) }')).toEqual({
      'animation-duration': null,
    });
    expect(timing('.a { transition: inherit }')).toEqual({
      'transition-property': null,
      'transition-duration': null,
      'transition-delay': null,
    });
  });
});
