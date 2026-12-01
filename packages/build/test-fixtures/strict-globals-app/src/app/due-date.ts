/**
 * The link to a todo's page, and whether it can sync over a `WebSocket`:
 * only the main thread's globals, and a feature check for one it lacks.
 */
export const todoLink = (id: string): string =>
  new URL(`/todos/${encodeURIComponent(id)}`, 'https://todo.example').href;

export const canSync = (): boolean => typeof WebSocket === 'function';

export const later = (): Promise<string> =>
  new Promise((resolve) => setTimeout(() => resolve('done'), 0));
