export type Todo = { readonly title: string; readonly done: boolean };

/**
 * A copy of `todo` to edit. `structuredClone()` is there in a browser, in
 * Node and in jsdom, but not on Lynx's main thread.
 */
export const editableCopy = (todo: Todo): Todo => structuredClone(todo);
