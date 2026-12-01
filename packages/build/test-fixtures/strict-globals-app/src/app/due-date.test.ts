import { canSync, later, todoLink } from './due-date';

it('links to a todo', () => {
  expect(todoLink('a b')).toBe('https://todo.example/todos/a%20b');
});

it('checks for WebSocket without failing', () => {
  expect(typeof canSync()).toBe('boolean');
});

it('waits on a timer', async () => {
  await expect(later()).resolves.toBe('done');
});

it('lets the spec itself use jsdom', () => {
  // The spec runs only in the tests: it's held to nothing.
  expect(new FormData().has('title')).toBe(false);
  expect(document.createElement('div').tagName).toBe('DIV');
});
