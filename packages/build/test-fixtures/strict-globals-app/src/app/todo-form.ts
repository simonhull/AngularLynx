export type Todo = { readonly title: string; readonly done: boolean };

/**
 * A todo as a form, to upload. `FormData` is there in a browser, in Node and
 * in jsdom, but not on Lynx's main thread.
 */
export const todoForm = (todo: Todo): FormData => {
  const form = new FormData();
  form.append('title', todo.title);
  form.append('done', String(todo.done));
  return form;
};
