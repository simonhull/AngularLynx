import { canClone, later, todoLink } from './due-date';

it('links to a todo', () => {
  expect(todoLink('a b')).toBe('https://todo.example/todos/a%20b');
});

it('checks for structuredClone without failing', () => {
  expect(typeof canClone()).toBe('boolean');
});

it('waits on a timer', async () => {
  await expect(later()).resolves.toBe('done');
});

it('lets the spec itself use jsdom', () => {
  // The spec runs only in the tests: it's held to nothing.
  expect(structuredClone({ a: 1 })).toEqual({ a: 1 });
  expect(document.createElement('div').tagName).toBe('DIV');
});
