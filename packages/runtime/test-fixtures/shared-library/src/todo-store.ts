// A store a web app and an AngularLynx app could both import: it uses only
// what both have, so it type-checks against tsconfig.shared.json.
import { HttpClient, httpResource } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Todo = { id: string; title: string; done: boolean };

const API = 'https://api.example.com';

@Injectable({ providedIn: 'root' })
export class TodoStore {
  readonly #http = inject(HttpClient);
  readonly #query = signal('');
  #debounce: number | undefined;

  readonly todos = httpResource<Todo[]>(() => {
    const url = new URL('/todos', API);
    url.searchParams.set('q', this.#query());
    return url.href;
  });

  // A failed request leaves no value: reading value() then throws.
  readonly remaining = computed(() =>
    this.todos.hasValue()
      ? this.todos.value().filter((todo) => !todo.done).length
      : 0,
  );

  search(query: string): void {
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => this.#query.set(query), 300);
  }

  async add(title: string): Promise<Todo> {
    const todo: Todo = { id: crypto.randomUUID(), title, done: false };
    const started = performance.now();
    const saved = await firstValueFrom(
      this.#http.post<Todo>(`${API}/todos`, todo),
    );
    console.info('Saved in', performance.now() - started, 'ms');
    queueMicrotask(() => this.todos.reload());
    return saved;
  }

  async export(signal: AbortSignal): Promise<string> {
    const params = new URLSearchParams({ format: 'json' });
    const response = await fetch(`${API}/todos/export?${params}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) throw new Error(response.statusText);
    const bytes = new TextEncoder().encode(await response.text());
    return btoa(String.fromCharCode(...bytes));
  }

  cancellable(): AbortController {
    const controller = new AbortController();
    controller.signal.addEventListener('abort', () => console.warn('Stopped'));
    return controller;
  }

  latest(): Todo | undefined {
    if (!this.todos.hasValue()) return undefined;
    return this.todos
      .value()
      .toSorted((a, b) => a.title.localeCompare(b.title))
      .at(-1);
  }
}
