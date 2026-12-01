import { todoForm } from './todo-form';

it('makes a form of a todo', () => {
  const form = todoForm({ title: 'Write tests', done: false });
  expect(form.get('title')).toBe('Write tests');
  expect(form.get('done')).toBe('false');
});
