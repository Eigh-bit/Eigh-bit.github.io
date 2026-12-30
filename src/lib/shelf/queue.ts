// Batches edits made on the page and commits them to the repository.
// Ops are kept in localStorage until a commit lands, so a reload or a
// failed save never loses an edit. Each save replays the ops onto the
// latest remote shelf.json, so edits from another device survive too.

import { AuthError, ConflictError, type RunState } from './github.ts';
import { applyOps, coalesce, type Op } from './ops.ts';
import type { ShelfItem } from './types.ts';

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'deploying' | 'unconfirmed' | 'publishFailed' | 'error' | 'auth';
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
  onRemote: (items: ShelfItem[], confirmed: ShelfItem[]) => void;
}

/** A queued op; `uid` tells tabs sharing the storage which ops are the same. */
interface Entry { uid: string; op: Op }
interface Saved { ops: Entry[]; files: QueueFile[] }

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

const newUid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Older saves kept bare ops; give them uids. */
function toEntry(value: unknown): Entry | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<Entry> & { kind?: string };
  if (typeof record.uid === 'string' && record.op) return record as Entry;
  if (typeof record.kind === 'string') return { uid: newUid(), op: value as Op };
  return null;
}

/**
 * The queue lives in localStorage, which every open tab shares. Each tab
 * merges with it before reading or writing, so an op queued in one tab is
 * never dropped by another, and ops a tab committed are removed for all.
 * Two tabs may both commit the same op; ops are safe to apply twice, and a
 * commit that changes nothing is skipped.
 */
export class SaveQueue {
  private opts: Required<Omit<SaveQueueOptions, 'onStatus' | 'onRemote' | 'store' | 'storage'>> & SaveQueueOptions;
  private entries: Entry[] = [];
  private files: QueueFile[] = [];
  /** Uids and file contents this tab committed, so a merge does not bring them back. */
  private committed = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  private pollToken = 0;
  private stopped = false;
  private durable = true;
  private known: { items: ShelfItem[]; head: string } | null = null;
  private holds = new Set<Promise<unknown>>();
  get persisted() { return this.durable; }

  /** Remember the latest remote state so the next save can skip an extra read unless a conflict happens. */
  prime(items: ShelfItem[], head: string, force = false): void {
    if (force || (!this.saving && !this.known)) this.known = { items, head };
  }

  /** Delay scheduled saves while background enrichment (details / cover) settles so it lands in one commit. */
  hold(promise: Promise<unknown>): void {
    const done = promise.catch(() => {}).finally(() => {
      this.holds.delete(done);
      if (!this.holds.size && (this.entries.length || this.files.length) && !this.stopped) {
        this.schedule();
      }
    });
    this.holds.add(done);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.pollToken++;
  }

  constructor(opts: SaveQueueOptions) {
    this.opts = { delayMs: 2000, pollMs: 15000, ...opts };
    this.sync();
  }

  private load(): Saved {
    try {
      const raw = this.opts.storage.getItem(QUEUE_KEY);
      if (!raw) return { ops: [], files: [] };
      const data = JSON.parse(raw) as { ops?: unknown[]; files?: QueueFile[] };
      const ops = Array.isArray(data.ops) ? data.ops.map(toEntry).filter((entry): entry is Entry => !!entry) : [];
      return { ops, files: Array.isArray(data.files) ? data.files : [] };
    } catch {
      return { ops: [], files: [] };
    }
  }

  private fileKey(file: QueueFile): string {
    return `${file.path}\n${file.base64}`;
  }

  /** Merge with what other tabs stored, minus what this tab already committed. */
  private sync(): void {
    const stored = this.load();
    const seen = new Set<string>();
    const entries: Entry[] = [];
    for (const entry of [...stored.ops, ...this.entries]) {
      if (seen.has(entry.uid) || this.committed.has(entry.uid)) continue;
      seen.add(entry.uid);
      entries.push(entry);
    }
    this.entries = entries;
    // Files: one per path; this tab's own copy wins over a stored one.
    const byPath = new Map<string, QueueFile>();
    for (const file of [...stored.files, ...this.files]) {
      if (!this.committed.has(this.fileKey(file))) byPath.set(file.path, file);
    }
    this.files = [...byPath.values()];
  }

  private persist(): void {
    this.sync();
    try {
      if (this.entries.length || this.files.length) {
        this.opts.storage.setItem(QUEUE_KEY, JSON.stringify({ ops: this.entries, files: this.files }));
      } else {
        this.opts.storage.removeItem(QUEUE_KEY);
      }
      this.durable = true;
    } catch {
      this.durable = false;
      // Storage full or blocked: the edit still saves this session, it just won't survive a reload.
    }
  }

  /** Ops still waiting for a commit, e.g. after a reload. */
  restore(): Op[] {
    this.sync();
    return this.entries.map((entry) => entry.op);
  }

  get size(): number {
    return this.entries.length;
  }

  push(op: Op, files: QueueFile[] = []): void {
    this.pushMany([op], files);
  }

  pushMany(ops: Op[], files: QueueFile[] = []): void {
    for (const op of ops) this.entries.push({ uid: newUid(), op });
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
    if (this.holds.size) { this.timer = null; return; }
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.opts.delayMs);
  }

  /** Saves everything queued now. Waits for active holds (when requested) and any save already under way first. */
  async flush(waitHolds = true): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (waitHolds && this.holds.size) {
      await Promise.allSettled([...this.holds]);
      if (this.stopped) return;
    }
    while (this.saving) await this.saving;
    if (this.stopped) return;
    this.sync();
    if (!this.entries.length && !this.files.length) return;
    this.saving = this.save().finally(() => { this.saving = null; });
    await this.saving;
  }

  retry(): Promise<void> {
    return this.flush();
  }

  private async save(): Promise<void> {
    const entries = [...this.entries];
    const ops = entries.map((entry) => entry.op);
    const files = [...this.files];
    this.opts.onStatus('saving');
    let merged: ShelfItem[] | null = null;
    let sha = '';
    try {
      for (let attempt = 0; attempt < 2 && !merged; attempt += 1) {
        const usedKnown = attempt === 0 && !!this.known;
        const remote = usedKnown ? this.known! : await this.opts.store.read();
        if (this.stopped) return;
        const next = applyOps(remote.items, coalesce(ops));
        if (!files.length && JSON.stringify(next) === JSON.stringify(remote.items)) {
          // Already there: an earlier commit landed, or another tab saved these ops.
          this.known = { items: remote.items, head: remote.head };
          merged = next;
          break;
        }
        try {
          sha = await this.opts.store.commit(next, files, commitMessage(ops, remote.items, next), remote.head);
          this.known = { items: next, head: sha };
          merged = next;
        } catch (error) {
          this.known = null;
          if (!(error instanceof ConflictError) || attempt === 1) throw error;
        }
      }
    } catch (error) {
      this.known = null;
      if (this.stopped) return;
      if (error instanceof AuthError) this.opts.onStatus('auth', error.message);
      else this.opts.onStatus('error', error instanceof ConflictError ? '远端冲突，请重试' : (error as Error).message);
      return;
    }
    if (!merged) return;

    // Drop what was committed; anything pushed during the save stays queued.
    for (const entry of entries) this.committed.add(entry.uid);
    for (const file of files) this.committed.add(this.fileKey(file));
    this.entries = this.entries.filter((entry) => !this.committed.has(entry.uid));
    this.files = this.files.filter((file) => !files.includes(file));
    this.persist();
    if (this.stopped) return;
    const rest = this.entries.map((entry) => entry.op);
    this.opts.onRemote(rest.length ? applyOps(merged, rest) : merged, merged);

    if (rest.length) {
      this.opts.onStatus('pending');
      this.schedule();
      return;
    }
    if (sha) void this.watchDeploy(sha);
    else this.opts.onStatus('idle');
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
      if (state === 'failure') { this.opts.onStatus('publishFailed'); return; }
    }
    if (token === this.pollToken) this.opts.onStatus('unconfirmed');
  }
}
