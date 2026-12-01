import { editableCopy } from './todo-copy';

it('copies a todo', () => {
  const todo = { title: 'Write tests', done: false };
  expect(editableCopy(todo)).toEqual(todo);
  expect(editableCopy(todo)).not.toBe(todo);
});
