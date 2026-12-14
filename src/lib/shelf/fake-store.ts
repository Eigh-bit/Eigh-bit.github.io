// Development only (?shelf-fake-store): an in-memory stand-in for the
// GitHub repository, kept in sessionStorage so reloads see saved edits.
// window.shelfFake.fail('auth' | 'conflict' | 'error') makes the next
// commit fail, to try the error paths without touching the real repo.

import { AuthError, ConflictError, type RunState } from './github.ts';
import type { QueueFile, ShelfStore } from './queue.ts';
import type { ShelfItem } from './types.ts';

const KEY = 'shelf-fake-remote';

export class FakeStore implements ShelfStore {
  private failures: string[] = [];
  private polls = new Map<string, number>();
  private state: { items: ShelfItem[]; head: string; commits: { message: string; files: string[] }[] };

  constructor(seed: ShelfItem[]) {
    const saved = sessionStorage.getItem(KEY);
    this.state = saved ? JSON.parse(saved) : { items: seed, head: 'fake-0', commits: [] };
  }

  fail(kind: 'auth' | 'conflict' | 'error'): void {
    this.failures.push(kind);
  }

  get commits() {
    return this.state.commits;
  }

  reset(): void {
    sessionStorage.removeItem(KEY);
  }

  /** Stands in for the Worker login: the password 'bad' is refused. */
  async verify(password: string): Promise<{ login: string }> {
    await pause(300);
    if (password === 'bad') throw new AuthError();
    return { login: 'fake-owner' };
  }

  async read(): Promise<{ items: ShelfItem[]; head: string }> {
    await pause(250);
    return structuredClone({ items: this.state.items, head: this.state.head });
  }

  async commit(items: ShelfItem[], files: QueueFile[], message: string, parent: string): Promise<string> {
    await pause(600);
    const failure = this.failures.shift();
    if (failure === 'auth') throw new AuthError();
    if (failure === 'conflict' || parent !== this.state.head) throw new ConflictError();
    if (failure === 'error') throw new Error('模拟的网络错误');
    const head = `fake-${this.state.commits.length + 1}`;
    this.state = { items, head, commits: [...this.state.commits, { message, files: files.map((file) => file.path) }] };
    sessionStorage.setItem(KEY, JSON.stringify(this.state));
    console.info('[shelf-fake-store] commit', head, message, files.map((file) => file.path));
    return head;
  }

  async runState(sha: string): Promise<RunState> {
    const count = (this.polls.get(sha) ?? 0) + 1;
    this.polls.set(sha, count);
    return count >= 2 ? 'success' : 'pending';
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
