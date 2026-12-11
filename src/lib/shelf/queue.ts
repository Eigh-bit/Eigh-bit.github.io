// Batches edits made on the page and commits them to the repository.
// Ops are kept in localStorage until a commit lands, so a reload or a
// failed save never loses an edit. Each save replays the ops onto the
// latest remote shelf.json, so edits from another device survive too.

import { AuthError, ConflictError, type RunState } from './github.ts';
import { applyOps, coalesce, type Op } from './ops.ts';
import type { ShelfItem } from './types.ts';

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'deploying' | 'error' | 'auth';
export interface QueueFile { path: string; base64: string }

/** The part of GitHubStore the queue needs; tests pass a fake. */
export interface ShelfStore {
  read(): Promise<{ items: ShelfItem[]; head: string }>;
  commit(items: ShelfItem[], files: QueueFile[], message: string, parent: string): Promise<string>;
  runState(sha: string): Promise<RunState>;
}

export interface SaveQueueOptions {
  store: ShelfStore;
  storage: Storage;
  delayMs?: number;
  pollMs?: number;
  onStatus: (status: SaveStatus, detail?: string) => void;
  onRemote: (items: ShelfItem[]) => void;
}

interface Saved { ops: Op[]; files: QueueFile[] }

export const QUEUE_KEY = 'shelf-queue-v1';
const MAX_POLLS = 60;

const KIND_LABEL: Record<Op['kind'], string> = {
  state: '状态', reopen: '状态', progress: '进度', total: '总数', rating: '评分', 'note-add': '评语', 'note-edit': '评语',
  'note-delete': '删评语', tags: '标签', details: '信息', create: '添加', delete: '删除',
};

function opId(op: Op): string {
  return op.kind === 'create' ? op.item.id : op.id;
}

export function commitMessage(ops: Op[], before: ShelfItem[], after: ShelfItem[]): string {
  const ids = new Set(ops.map(opId));
  const first = ops[0];
  const id = opId(first);
  const title = (first.kind === 'create' ? first.item.title : undefined)
    ?? after.find((item) => item.id === id)?.title
    ?? before.find((item) => item.id === id)?.title
    ?? id;
  return `Shelf: ${ids.size} 项更新 (${KIND_LABEL[first.kind]} ${title}${ids.size > 1 ? '…' : ''})`;
}

export class SaveQueue {
  private opts: Required<Omit<SaveQueueOptions, 'onStatus' | 'onRemote' | 'store' | 'storage'>> & SaveQueueOptions;
  private ops: Op[] = [];
  private files: QueueFile[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  private pollToken = 0;

  constructor(opts: SaveQueueOptions) {
    this.opts = { delayMs: 2000, pollMs: 15000, ...opts };
    const saved = this.load();
    this.ops = saved.ops;
    this.files = saved.files;
  }

  private load(): Saved {
    try {
      const raw = this.opts.storage.getItem(QUEUE_KEY);
      if (!raw) return { ops: [], files: [] };
      const data = JSON.parse(raw) as Partial<Saved>;
      return { ops: Array.isArray(data.ops) ? data.ops : [], files: Array.isArray(data.files) ? data.files : [] };
    } catch {
      return { ops: [], files: [] };
    }
  }

  private persist(): void {
    try {
      if (this.ops.length || this.files.length) {
        this.opts.storage.setItem(QUEUE_KEY, JSON.stringify({ ops: this.ops, files: this.files }));
      } else {
        this.opts.storage.removeItem(QUEUE_KEY);
      }
    } catch {
      // Storage full or blocked: the edit still saves this session, it just won't survive a reload.
    }
  }

  /** Ops still waiting for a commit, e.g. after a reload. */
  restore(): Op[] {
    return [...this.ops];
  }

  get size(): number {
    return this.ops.length;
  }

  push(op: Op, files: QueueFile[] = []): void {
    this.ops.push(op);
    for (const file of files) {
      this.files = this.files.filter((existing) => existing.path !== file.path);
      this.files.push(file);
    }
    this.persist();
    this.pollToken += 1;
    this.opts.onStatus('pending');
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.opts.delayMs);
  }

  /** Saves everything queued now. Waits for a save already under way first. */
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    while (this.saving) await this.saving;
    if (!this.ops.length && !this.files.length) return;
    this.saving = this.save().finally(() => { this.saving = null; });
    await this.saving;
  }

  retry(): Promise<void> {
    return this.flush();
  }

  private async save(): Promise<void> {
    const ops = [...this.ops];
    const files = [...this.files];
    this.opts.onStatus('saving');
    let merged: ShelfItem[] | null = null;
    let sha = '';
    try {
      for (let attempt = 0; attempt < 2 && !merged; attempt += 1) {
        const remote = await this.opts.store.read();
        const next = applyOps(remote.items, coalesce(ops));
        try {
          sha = await this.opts.store.commit(next, files, commitMessage(ops, remote.items, next), remote.head);
          merged = next;
        } catch (error) {
          if (!(error instanceof ConflictError) || attempt === 1) throw error;
        }
      }
    } catch (error) {
      if (error instanceof AuthError) this.opts.onStatus('auth', error.message);
      else this.opts.onStatus('error', error instanceof ConflictError ? '远端冲突，请重试' : (error as Error).message);
      return;
    }
    if (!merged) return;

    // Drop what was committed; anything pushed during the save stays queued.
    this.ops = this.ops.slice(ops.length);
    this.files = this.files.filter((file) => !files.includes(file));
    this.persist();
    this.opts.onRemote(this.ops.length ? applyOps(merged, this.ops) : merged);

    if (this.ops.length) {
      this.opts.onStatus('pending');
      this.schedule();
      return;
    }
    void this.watchDeploy(sha);
  }

  private async watchDeploy(sha: string): Promise<void> {
    const token = ++this.pollToken;
    this.opts.onStatus('deploying');
    for (let i = 0; i < MAX_POLLS; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, this.opts.pollMs));
      if (token !== this.pollToken) return; // a newer edit took over the status
      let state: RunState = null;
      try { state = await this.opts.store.runState(sha); } catch { /* network blip: try again */ }
      if (token !== this.pollToken) return;
      if (state === 'success') { this.opts.onStatus('idle'); return; }
      if (state === 'failure') { this.opts.onStatus('error', '发布失败'); return; }
    }
    if (token === this.pollToken) this.opts.onStatus('idle');
  }
}
