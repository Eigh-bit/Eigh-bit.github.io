// Owner editing on the live page. The detail dialog's controls (drawn by
// renderEditPanel) collect changes locally before the footer confirms them.

import type { ShelfApp } from './shelf-app';
import type { Op } from '../lib/shelf/ops';
import type { Progress, ShelfItem, Unit } from '../lib/shelf/types';
import { renderEditPanel, renderRound } from '../lib/shelf/render';
import { applyOps } from '../lib/shelf/ops';
import { current, newNoteId, setState } from '../lib/shelf/model';
import { clampProgress, progressBase, progressOps, stepProgress } from '../lib/shelf/progress-draft';
import { AuthError, GitHubStore } from '../lib/shelf/github';
import { CONFIRMED, readConfirmed, type Confirmed } from '../lib/shelf/confirmed';
import { QUEUE_KEY, SaveQueue, type QueueFile, type SaveStatus, type ShelfStore } from '../lib/shelf/queue';
import { warmProxy } from '../lib/shelf/route';
import { clearCachedSteam, readCachedSteam, STEAM_CACHE_KEY, syncSteam, writeCachedSteam } from '../lib/shelf/steam-sync';
import { logIn, logOut, savedSession } from '../lib/editor-access';

/** Removes what the old token login left in this browser (a plain or an encrypted GitHub token). */
function forgetOldTokenLogin() {
  try {
    localStorage.removeItem('shelf-token-v1');
    indexedDB.deleteDatabase('shelf-editor-v1');
  } catch {
    // Storage blocked: nothing was saved there either.
  }
}

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '已保存',
  unconfirmed: '已提交·待确认',
  publishFailed: '已保存·发布失败',
  pending: '保存中…',
  saving: '保存中…',
  deploying: '发布中',
  error: '保存失败·重试',
  auth: '请重新登录',
};

const STATUS_DETAIL: Record<SaveStatus, string> = {
  idle: '已与仓库同步。访客页面会在发布完成后自动更新。',
  unconfirmed: '修改已写入仓库，暂时无法确认公开页面是否更新，无需重新添加。',
  publishFailed: '修改已写入仓库，但网站发布失败，请检查 GitHub Actions。',
  pending: '修改已记下，马上提交。',
  saving: '正在提交到 GitHub……',
  deploying: '已提交，网站正在重新发布（约 1–2 分钟）。',
  error: '提交没有成功，修改仍保存在这个浏览器里。',
  auth: '登录已过期，修改仍保存在这个浏览器里。',
};

/** Today as YYYY-MM-DD in local time. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export interface ShelfEditor {
  /** Apply an edit on the page and queue it, with any files it needs. */
  emit(op: Op, files?: QueueFile[]): void;
  /** Delay the next commit briefly while background enrichment settles. */
  hold(promise: Promise<unknown>): void;
  isEditing(): boolean;
  blockPublicRefresh(): boolean;
  published(items: ShelfItem[], revision: number): boolean;
  added(title: string): void;
}

type FakeStore = ShelfStore & { verify(password: string): Promise<{ login: string }>; fail(kind: string): void };

export function mountEditor(app: ShelfApp): ShelfEditor {
  const keyRoot = document.querySelector<HTMLElement>('[data-key]')!;
  const keyButton = keyRoot.querySelector<HTMLButtonElement>('[data-key-button]')!;
  const keyLabel = keyRoot.querySelector<HTMLElement>('[data-key-label]')!;
  const menu = keyRoot.querySelector<HTMLElement>('[data-key-menu]')!;
  const menuDetail = menu.querySelector<HTMLElement>('[data-key-detail]')!;
  const retryButton = menu.querySelector<HTMLButtonElement>('[data-key-retry]')!;
  const reloginButton = menu.querySelector<HTMLButtonElement>('[data-key-relogin]')!;
  const logoutButton = menu.querySelector<HTMLButtonElement>('[data-key-logout]')!;
  const login = document.querySelector<HTMLDialogElement>('[data-login]')!;
  const loginForm = login.querySelector<HTMLFormElement>('[data-login-form]')!;
  const loginError = login.querySelector<HTMLElement>('[data-login-error]')!;
  const loginSubmit = login.querySelector<HTMLButtonElement>('[data-login-submit]')!;
  const toast = document.querySelector<HTMLElement>('[data-toast]')!;
  const toastText = toast.querySelector<HTMLElement>('[data-toast-text]')!;
  const toastAction = toast.querySelector<HTMLButtonElement>('[data-toast-action]')!;
  const detailBody = document.querySelector<HTMLElement>('[data-detail-body]')!;

  const fakeMode = import.meta.env.DEV && new URLSearchParams(location.search).has('shelf-fake-store');
  let fake: FakeStore | null = null;
  const getFake = async () => {
    if (!fake) {
      const { FakeStore } = await import('../lib/shelf/fake-store');
      fake = new FakeStore(app.items()) as unknown as FakeStore;
      (window as unknown as { shelfFake: FakeStore }).shelfFake = fake;
    }
    return fake;
  };

  const password = login.querySelector<HTMLInputElement>('[data-login-password]')!;
  const steamSyncButton = document.querySelector<HTMLButtonElement>('[data-steam-sync]');
  const steamSyncLabel = steamSyncButton?.querySelector<HTMLElement>('[data-steam-sync-label]') ?? null;
  let activeStore: ShelfStore | null = null;
  let activeSession: string | null = null;
  let syncingSteam = false;
  let editing = false;
  let queue: SaveQueue | null = null;
  let status: SaveStatus = 'idle';

  const notice = document.querySelector<HTMLButtonElement>('[data-shelf-sync]')!;
  const root = document.querySelector<HTMLElement>('[data-shelf]')!;
  let revision = Number(root.dataset.revision || 0);
  let publicItems = app.items();
  let confirmed: Confirmed | null = null;
  let reading = false;
  let retries = 0;
  let retryTimer = 0;
  const hint = (text = '') => {
    notice.textContent = text;
    notice.hidden = !text;
  };
  const showPublication = () => {
    hint(confirmed ? '已保存 · 正在等待公开页面更新' : '');
  };
  const remember = (items: ShelfItem[]) => {
    if (fakeMode) return;
    confirmed = sameItems(items, publicItems) ? null : { items, revision, saved: Date.now() };
    try {
      if (confirmed) localStorage.setItem(CONFIRMED, JSON.stringify(confirmed));
      else localStorage.removeItem(CONFIRMED);
    } catch { /* retain the in-memory copy */ }
  };
  const published = (items: ShelfItem[], next: number) => {
    if (confirmed && !sameItems(items, confirmed.items) && Date.now() - confirmed.saved < 180000) return false;
    if (next > revision) clearCachedSteam(localStorage);
    revision = next;
    publicItems = items;
    remember(items);
    if (!queue?.size && !hasPending()) hint();
    return true;
  };
  const hasPending = () => {
    try { return !!localStorage.getItem(QUEUE_KEY); } catch { return false; }
  };
  const sessionOnDevice = () => {
    try { return fakeMode ? null : savedSession(); } catch { return null; }
  };

  // ---- status chip ----
  const setStatus = (next: SaveStatus, detail?: string) => {
    status = next;
    clearTimeout(retryTimer);
    if (next === 'error' && queue?.size && !fakeMode && retries < 4) {
      retryTimer = window.setTimeout(() => { if (queue?.size && status === 'error') void queue.retry(); }, 2500 * 2 ** retries++);
    }
    if (next === 'pending' || next === 'idle' || next === 'deploying') retries = 0;
    if (queue?.size && !queue.persisted) hint('本机空间不足 · 请保持页面打开，等待保存');
    else if (next === 'error') hint(queue?.size ? '尚未上传 · 点此重试' : '读取失败 · 点此重试');
    else if (next === 'auth') hint('登录已过期 · 点此登录后继续同步');
    else if (next === 'pending' || next === 'saving') hint('正在保存到仓库…');
    else if (next === 'publishFailed' || next === 'unconfirmed') hint(STATUS_TEXT[next]);
    else showPublication();
    if (!editing) {
      if (next === 'auth' && !fakeMode) logOut();
      return;
    }
    if (next === 'auth' && !fakeMode) logOut(); // the saved session was refused
    keyRoot.dataset.status = next;
    keyLabel.textContent = STATUS_TEXT[next];
    keyButton.setAttribute('aria-label', `书架编辑：${STATUS_TEXT[next]}`);
    menuDetail.textContent = detail && next !== 'idle' && next !== 'auth' ? `${STATUS_DETAIL[next]}（${detail}）` : STATUS_DETAIL[next];
    retryButton.hidden = next !== 'error';
    reloginButton.hidden = next !== 'auth';
  };

  const showMenu = (open: boolean) => {
    menu.hidden = !open;
    keyButton.setAttribute('aria-expanded', String(open));
  };

  keyButton.addEventListener('click', () => {
    if (!editing) {
      // A session saved on this device (dev fake store: none) opens editing directly.
      if (queue?.size && activeStore && status !== 'auth') {
        editing = true;
        keyRoot.classList.add('is-editing');
        app.setEditing(true);
        setStatus(status);
        return;
      }
      const session = sessionOnDevice();
      if (session) void enter(session);
      else openLogin();
      return;
    }
    showMenu(menu.hidden);
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !keyRoot.contains(event.target as Node)) showMenu(false);
  });
  keyRoot.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      showMenu(false);
      keyButton.focus();
    }
  });
  retryButton.addEventListener('click', () => {
    showMenu(false);
    if (queue?.size) { retries = 0; void queue.retry(); } else notice.click();
  });
  reloginButton.addEventListener('click', () => {
    showMenu(false);
    openLogin();
  });

  const lock = async () => {
    const currentQueue = queue;
    if (currentQueue?.size && status !== 'auth') await currentQueue.flush();
    if (queue !== currentQueue) return;
    const deferred = !!queue?.size;
    if (deferred) {
      showMenu(false);
      if (!queue?.persisted) {
        hint('本机空间不足，退出会丢失修改 · 点此重试');
        return;
      }
      if (!confirm('上传尚未完成。退出后修改只保留在本机，重新登录会继续上传。仍要退出吗？')) return;
    }
    clearTimeout(retryTimer);
    logOut();
    showMenu(false);
    queue?.stop();
    activeStore = null;
    activeSession = null;
    editing = false;
    resetDraft();
    queue = null;
    keyRoot.classList.remove('is-editing');
    delete keyRoot.dataset.status;
    keyLabel.textContent = '编辑';
    keyButton.setAttribute('aria-label', '编辑书架');
    app.setEditing(false);
    if (deferred) {
      app.replace(confirmed?.items ?? publicItems, undefined, true);
      hint('本机有待上传的修改 · 点此登录继续保存');
    } else showPublication();
    window.dispatchEvent(new Event('shelf:check'));
    return true;
  };
  logoutButton.addEventListener('click', lock);

  const showLoginError = (message: string) => {
    loginError.textContent = message;
    loginError.hidden = false;
  };
  const openLogin = () => {
    loginForm.reset();
    loginError.hidden = true;
    loginSubmit.disabled = false;
    if (!login.open) login.showModal();
    password.focus();
  };
  login.addEventListener('close', () => loginForm.reset());
  login.querySelector('[data-login-cancel]')!.addEventListener('click', () => login.close());
  login.addEventListener('click', (event) => {
    if (event.target === login) login.close();
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (loginSubmit.disabled) return;
    const label = loginSubmit.textContent;
    loginSubmit.disabled = true;
    loginSubmit.textContent = '验证中…';
    loginError.hidden = true;
    try {
      let session = 'fake';
      if (fakeMode) await (await getFake()).verify(password.value);
      else session = await logIn(password.value);
      if (!login.open) return;
      forgetOldTokenLogin();
      login.close();
      await enter(session);
    } catch (error) {
      showLoginError(error instanceof AuthError ? '密码不正确，请重试。' : (error as Error).message);
    } finally {
      loginSubmit.disabled = false;
      loginSubmit.textContent = label;
    }
  });

  const storeFor = async (session: string): Promise<ShelfStore> => (fakeMode ? getFake() : new GitHubStore(session));

  const sameItems = (a: ShelfItem[], b: ShelfItem[]) => a === b || (a.length === b.length && JSON.stringify(a) === JSON.stringify(b));

  let commits = 0;

  const makeQueue = (store: ShelfStore) => new SaveQueue({
    store,
    storage: localStorage,
    delayMs: fakeMode ? 2000 : 350,
    pollMs: fakeMode ? 1500 : 15000,
    onStatus: setStatus,
    onRemote: (items, saved) => {
      commits += 1;
      remember(saved);
      if (!sameItems(items, app.items())) app.replace(items);
    },
  });

  /** Unlock edit controls immediately, then reconcile with the repository in the background. */
  const enter = async (session: string) => {
    const store = await storeFor(session);
    queue?.stop();
    activeStore = store;
    activeSession = session;
    const activeQueue = makeQueue(store);
    queue = activeQueue;
    const startCommits = commits;
    editing = true;
    keyRoot.classList.add('is-editing');
    const pending = activeQueue.restore();
    if (pending.length) app.replace(applyOps(app.items(), pending));
    app.setEditing(true);
    setStatus(pending.length ? 'pending' : 'idle');
    try {
      const remote = await store.read();
      if (store !== activeStore || queue !== activeQueue || commits !== startCommits) return;
      activeQueue.prime(remote.items, remote.head);
      remember(remote.items);
      const latestPending = activeQueue.restore();
      const merged = latestPending.length ? applyOps(remote.items, latestPending) : remote.items;
      if (!sameItems(merged, app.items())) app.replace(merged);
      if (latestPending.length) {
        if (status !== 'auth') void activeQueue.flush();
      } else if (status === 'error') {
        setStatus('idle');
      }
    } catch (error) {
      if (store !== activeStore || queue !== activeQueue) return;
      if (error instanceof AuthError) {
        setStatus('auth');
      } else if (!activeQueue.size) {
        setStatus('error', '无法读取仓库里的书架');
      }
    }
  };

  // A tab left open (common on phones) refreshes from the repository when it
  // comes back, so new edits start from what other devices saved meanwhile.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !editing || !queue || queue.size) return;
    const store = activeStore;
    if (!store) return;
    const before = app.items();
    try {
      const remote = await store.read();
      if (activeStore !== store || queue?.size || app.items() !== before) return;
      queue.prime(remote.items, remote.head, true);
      remember(remote.items);
      if (!sameItems(remote.items, app.items())) app.replace(remote.items);
    } catch {
      // Offline: keep what is shown; the next save re-reads anyway.
    }
  });

  const flushOnHide = () => {
    if (queue?.size && status !== 'auth') void queue.flush(false);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnHide();
    else if (!editing) void resume();
  });
  window.addEventListener('pagehide', flushOnHide);
  window.addEventListener('online', () => {
    if (queue?.size && status === 'error') void queue.retry();
    else if (!editing) void resume();
  });

  // ---- edits ----
  const emit = (op: Op, files: QueueFile[] = []) => {
    if (!queue) return;
    rememberFocus();
    app.apply(op);
    queue.push(op, files);
  };

  const hold = (promise: Promise<unknown>) => {
    queue?.hold(promise);
  };

  const itemById = (id: string | null) => app.items().find((item) => item.id === id) ?? null;
  const openItem = () => itemById(app.detailId());

  let toastTimer = 0;
  const showToast = (text: string, undo?: () => void) => {
    window.clearTimeout(toastTimer);
    toastText.textContent = text;
    toastAction.hidden = !undo;
    toastAction.onclick = undo ? () => { undo(); hideToast(); } : null;
    toast.hidden = false;
    toast.classList.remove('is-leaving');
    toastTimer = window.setTimeout(hideToast, 6000);
  };
  const hideToast = () => {
    toast.classList.add('is-leaving');
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 260);
  };

  function commitDraft(ops: Op[]) {
    if (!queue || !ops.length) return;
    app.replace(applyOps(app.items(), ops));
    queue.pushMany(ops);
  }

  // Never enqueue detail drafts until the footer button is pressed.
  const tagChanges = new Set<string>();
  const noteChanges = new Map<string, Extract<Op, { kind: 'note-add' | 'note-delete' | 'note-edit' }>>();
  let rating: number | null | undefined;
  let inline: { id: string; text: string } | undefined;

  function newRound(item: ShelfItem) {
    return pending?.from === 'done' && item.format !== 'game';
  }

  function collect(item: ShelfItem, includeInputs: boolean): Op[] {
    const id = item.id, at = today();
    const ops: Op[] = [];
    const add = [...tagChanges].filter(tag => !item.tags.includes(tag));
    let remove = [...tagChanges].filter(tag => item.tags.includes(tag));
    if (includeInputs) {
      for (const tag of splitTags(drafts.tag)) {
        if (item.tags.includes(tag)) remove = remove.filter(t => t !== tag);
        else if (!add.includes(tag)) add.push(tag);
      }
    }
    if (add.length || remove.length) ops.push({ kind: 'tags', id, add, remove, at });
    const effectiveState = pending?.to ?? current(item).state;
    const baseRating = newRound(item) ? null : current(item).rating;
    if (effectiveState === 'done' && rating !== undefined && rating !== baseRating) {
      ops.push({ kind: 'rating', id, rating, rounds: item.rounds.length + Number(newRound(item)), at });
    }
    const notes = new Map(noteChanges);
    if (includeInputs && inline) {
      const text = inline.text.trim();
      const previous = notes.get(inline.id);
      if (previous?.kind === 'note-add') notes.set(inline.id, { ...previous, text });
      else {
        const original = item.rounds.flatMap(r => r.notes).find(n => n.id === inline!.id);
        if (original?.text === text) notes.delete(inline.id);
        else notes.set(inline.id, { kind: 'note-edit', id, noteId: inline.id, text, at });
      }
    }
    ops.push(...notes.values());
    if (includeInputs && drafts.text.trim()) {
      ops.push({ kind: 'note-add', id, text: drafts.text.trim(), ref: drafts.ref.trim() || null, at });
    }
    return ops;
  }

  const splitTags = (value: string) => [...new Set(value.split(/[,，]/).map(t => t.trim()).filter(Boolean))];

  function updateSave(item: ShelfItem) {
    const save = detailBody.querySelector<HTMLButtonElement>('[data-edit="state-save"]')!;
    save.disabled = !pending && pendingCleared === undefined && !progressOps(item, progressDraft, today()).length && !collect(item, true).length;
  }

  function redrawDraft(item: ShelfItem) {
    rememberFocus();
    app.openDetail(item.id);
  }
  type State = ReturnType<typeof current>['state'];
  let pending: { from: State; to: State; rounds: number } | null = null;
  let progressDraft: Progress | null = null;
  let pendingCleared: boolean | undefined;

  function resetDraft() {
    pending = null;
    progressDraft = null;
    pendingCleared = undefined;
    tagChanges.clear();
    noteChanges.clear();
    rating = undefined;
    inline = undefined;
    drafts = { id: '', text: '', ref: '', tag: '' };
    openField = '';
  }

  function syncStatus(item: ShelfItem) {
    const round = current(item);
    if (pending && (pending.from !== round.state || pending.rounds !== item.rounds.length)) {
      pending = null;
      progressDraft = null;
    }
    if (pendingCleared === !!item.cleared) pendingCleared = undefined;
    const selected = pending?.to ?? round.state;
    detailBody.querySelectorAll<HTMLElement>('[data-edit="state"]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.value === selected));
    });
    const cleared = detailBody.querySelector<HTMLElement>('[data-edit="cleared"]');
    if (cleared) {
      const checked = pendingCleared ?? !!item.cleared;
      cleared.setAttribute('aria-pressed', String(checked));
      cleared.textContent = checked ? '✓ 已通关' : '标记通关';
    }
    syncProgress(item);
    updateSave(item);
  }

  function syncProgress(item: ShelfItem, keepNumber = false) {
    const range = detailBody.querySelector<HTMLInputElement>('[data-edit="progress"]');
    const number = detailBody.querySelector<HTMLInputElement>('[data-edit="progress-number"]');
    if (!range || !number) return;
    const progress = progressDraft ?? progressBase(item, today());
    const step = progress.unit === '小时' ? '0.5' : '1';
    range.max = String(progress.all ?? 1);
    range.step = number.step = step;
    range.disabled = !progress.all;
    range.value = String(progress.value);
    if (!keepNumber) number.value = String(progress.value);
    const box = range.closest<HTMLElement>('.shelf-edit__progress')!;
    box.style.setProperty('--progress', String(progress.all ? Math.min(1, progress.value / progress.all) : 0));
    box.querySelector<HTMLButtonElement>('[data-edit="progress-step"][data-value="-1"]')!.disabled = progress.value <= 0;
    box.querySelector<HTMLButtonElement>('[data-edit="progress-step"][data-value="1"]')!.disabled = !!progress.all && progress.value >= progress.all;
    box.querySelector<HTMLInputElement>('[data-edit="total"]')!.value = progress.all ? String(progress.all) : '';
    box.querySelector<HTMLSelectElement>('[data-edit="unit"]')!.value = progress.unit;
  }

  const progressTo = (item: ShelfItem, value: number, keepNumber = false) => {
    if (!Number.isFinite(value)) return;
    const base = progressDraft ?? progressBase(item, today());
    progressDraft = { ...base, value: clampProgress(value, base.all) };
    syncProgress(item, keepNumber);
    updateSave(item);
  };

  // Drafts survive the redraw that follows every edit.
  let drafts: { id: string; text: string; ref: string; tag: string } = { id: '', text: '', ref: '', tag: '' };
  let focusKey: string | null = null;

  const keyOf = (node: Element | null) => {
    if (!(node instanceof HTMLElement) || !detailBody.contains(node) || !node.dataset.edit) return null;
    return `[data-edit="${node.dataset.edit}"]${node.dataset.value ? `[data-value="${CSS.escape(node.dataset.value)}"]` : ''}`;
  };
  const rememberFocus = () => { focusKey = keyOf(document.activeElement); };

  let openField = '';
  detailBody.closest('dialog')?.addEventListener('close', resetDraft);

  function showField(root: HTMLElement, key: string) {
    openField = key;
    root.querySelectorAll<HTMLElement>('[data-edit="toggle-field"]').forEach(button => {
      const expanded = button.dataset.value === key;
      button.setAttribute('aria-expanded', String(expanded));
      const field = root.querySelector<HTMLElement>('#' + button.getAttribute('aria-controls'))!;
      field.hidden = !expanded;
    });
  }

  app.onDetail((item, info) => {
    if (drafts.id !== item.id) resetDraft();
    const ops = collect(item, false);
    const preview = applyOps([item], ops)[0];
    if (ops.length || pending) {
      const panelItem = pending ? { ...preview, rounds: preview.rounds.map((round, i) =>
        i === preview.rounds.length - 1 ? {
          ...round,
          state: pending!.to,
          progress: progressDraft ?? (newRound(item) ? null : round.progress),
          rating: pending!.to === 'done' ? (rating !== undefined ? rating : (newRound(item) ? null : round.rating)) : null,
        } : round) } : preview;
      const tags = [...new Set(app.items().flatMap(entry => entry.tags))];
      info.querySelector('.shelf-edit')!.replaceWith(renderEditPanel(document, panelItem, tags));
      if (noteChanges.size) {
        const rounds = info.querySelector('.shelf-rounds')!;
        rounds.replaceChildren();
        for (let i = preview.rounds.length - 1; i >= 0; i--) {
          rounds.append(renderRound(document, preview, i, preview.rounds.length > 1, true));
        }
      }
    }
    if (inline) editNoteInline(preview, inline.id, false);
    syncStatus(item);
    showField(info, drafts.id === item.id ? openField : '');
    if (drafts.id !== item.id) drafts = { id: item.id, text: '', ref: '', tag: '' };
    const text = info.querySelector<HTMLTextAreaElement>('[data-edit="note-text"]');
    const ref = info.querySelector<HTMLInputElement>('[data-edit="note-ref"]');
    const tag = info.querySelector<HTMLInputElement>('[data-edit="tag-input"]');
    if (text) text.value = drafts.text;
    if (ref) ref.value = drafts.ref;
    if (tag) tag.value = drafts.tag;
    if (focusKey) {
      info.querySelector<HTMLElement>(focusKey)?.focus({ preventScroll: true });
      focusKey = null;
    }
  });

  const addTag = (item: ShelfItem, input: HTMLInputElement) => {
    for (const tag of splitTags(input.value)) {
      if (item.tags.includes(tag)) tagChanges.delete(tag);
      else tagChanges.add(tag);
    }
    drafts.tag = '';
    redrawDraft(item);
  };

  const editNoteInline = (item: ShelfItem, noteId: string, focus = true) => {
    const block = detailBody.querySelector<HTMLElement>(`.shelf-note[data-note-id="${CSS.escape(noteId)}"]`);
    const note = item.rounds.flatMap((round) => round.notes).find((entry) => entry.id === noteId);
    if (!block || !note) return;
    const area = document.createElement('textarea');
    area.className = 'shelf-edit__textarea';
    if (!inline) inline = { id: noteId, text: note.text };
    area.value = inline.text;
    area.dataset.edit = 'inline-note';
    area.rows = Math.min(10, Math.max(3, note.text.split('\n').length + 1));
    area.setAttribute('aria-label', '编辑评语');
    const row = document.createElement('div');
    row.className = 'shelf-edit__note-row shelf-edit__note-row--end';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'shelf-edit__button';
    cancel.textContent = '取消';
    row.append(cancel);
    block.replaceChildren(area, row);
    block.classList.add('is-editing');
    if (focus) area.focus();
    cancel.addEventListener('click', () => {
      inline = undefined;
      app.openDetail(item.id);
    });
  };

  detailBody.addEventListener('click', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-edit]');
    const item = openItem();
    if (!target || !item || !editing) return;
    const at = today();
    switch (target.dataset.edit) {
      case 'toggle-field': {
        const key = target.dataset.value!;
        showField(detailBody, openField === key ? '' : key);
        if (openField) {
          const input = openField === 'tags' ? 'tag-input' : 'note-text';
          detailBody.querySelector<HTMLElement>('[data-edit="' + input + '"]')?.focus();
        }
        break;
      }
      case 'platform-save': {
        const field = detailBody.querySelector<HTMLInputElement>('[data-edit="platform-name"]');
        if (item.format === 'game' && field) {
          emit({ kind: 'details', id: item.id, patch: { platform: 'other', platformName: field.value.trim() }, at });
        }
        break;
      }
      case 'platform':
        if (item.format === 'game') emit({ kind: 'details', id: item.id, patch: { platform: target.dataset.value }, at });
        break;
      case 'cleared':
        if (item.format !== 'game') break;
        pendingCleared = !(pendingCleared ?? item.cleared);
        syncStatus(item);
        break;
      case 'progress-step': {
        const base = progressDraft ?? progressBase(item, at);
        progressTo(item, stepProgress(base, Number(target.dataset.value)));
        break;
      }
      case 'state': {
        const to = target.dataset.value as State;
        const from = current(item).state;
        if (to !== (pending?.to ?? from) && !(from === 'doing' && (to === 'done' || to === 'doing'))) progressDraft = null;
        if (to === from) pending = null;
        else if (to !== pending?.to) pending = { from, to, rounds: item.rounds.length };
        if (to !== 'done') rating = undefined;
        redrawDraft(item);
        break;
      }
      case 'state-save': {
        if (inline && !inline.text.trim() && !confirm('评语为空，将删除这条评语。继续？')) break;
        const ops: Op[] = [];
        const change = pending;
        const cleared = pendingCleared;

        // A manually selected completion can include progress edits from the same round.
        const finishing = change?.from === 'doing' && change.to === 'done';
        if (change && !finishing) {
          const { from, to, rounds } = change;
          ops.push({ kind: 'state', id: item.id, from, to, rounds, at });
        }
        const active = change && !finishing ? setState(item, change.to, at) : item;
        if (current(active).state === 'doing') {
          const edits = progressOps(active, progressDraft, at);
          ops.push(...edits);
          if (!finishing && edits.length && current(applyOps([active], edits)[0]).state === 'done') {
            const rounds = active.rounds.length;
            showToast('《' + item.title + '》已归入已阅', () => emit({ kind: 'reopen', id: item.id, rounds, at: today() }));
          }
        }
        if (finishing && change) ops.push({ kind: 'state', id: item.id, from: change.from, to: change.to, rounds: change.rounds, at });
        if (cleared !== undefined) ops.push({ kind: 'details', id: item.id, patch: { cleared }, at });
        for (const op of collect(item, true)) {
          if (op.kind === 'note-add' && !op.noteId) op.noteId = newNoteId();
          ops.push(op);
        }
        resetDraft();
        commitDraft(ops);
        break;
      }
      case 'rating': {
        const value = Number(target.dataset.value);
        const base = newRound(item) ? null : current(item).rating;
        const next = (rating === undefined ? base : rating) === value ? null : value;
        rating = next === base ? undefined : next;
        redrawDraft(item);
        break;
      }
      case 'tag-remove':
        if (item.tags.includes(target.dataset.value!)) tagChanges.add(target.dataset.value!);
        else tagChanges.delete(target.dataset.value!);
        redrawDraft(item);
        break;
      case 'note-add': {
        const text = detailBody.querySelector<HTMLTextAreaElement>('[data-edit="note-text"]')!.value.trim();
        const ref = detailBody.querySelector<HTMLInputElement>('[data-edit="note-ref"]')!.value.trim();
        if (!text) {
          detailBody.querySelector<HTMLTextAreaElement>('[data-edit="note-text"]')!.focus();
          return;
        }
        drafts.text = '';
        drafts.ref = '';
        openField = '';
        const noteId = newNoteId();
        noteChanges.set(noteId, { kind: 'note-add', id: item.id, noteId, text, ref: ref || null, at });
        redrawDraft(item);
        break;
      }
      case 'note-edit':
        event.stopPropagation();
        if (inline) {
          detailBody.querySelector<HTMLElement>('[data-edit="inline-note"]')?.focus();
          break;
        }
        editNoteInline(applyOps([item], collect(item, false))[0], target.dataset.noteId!);
        break;
      case 'note-delete':
        if (confirm('删除这条评语？')) {
          const noteId = target.dataset.noteId!;
          if (noteChanges.get(noteId)?.kind === 'note-add') noteChanges.delete(noteId);
          else noteChanges.set(noteId, { kind: 'note-delete', id: item.id, noteId, at });
          redrawDraft(item);
        }
        break;
      case 'delete-item':
        if (confirm(`从书架上删除《${item.title}》？这会删掉它所有的记录和评语。`)) emit({ kind: 'delete', id: item.id });
        break;
    }
  });

  detailBody.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    switch (target.dataset.edit) {
      case 'progress':
      case 'progress-number': {
        const item = openItem();
        if (item && editing && target.value !== '') {
          progressTo(item, Number(target.value), target.dataset.edit === 'progress-number');
        }
        break;
      }
      case 'total': {
        const item = openItem();
        if (item && editing) {
          const base = progressDraft ?? progressBase(item, today());
          const all = Number(target.value) > 0 && Number.isFinite(Number(target.value)) ? Number(target.value) : null;
          // Keep the value while the user is typing (e.g. 1 → 12 → 120).
          progressDraft = { ...base, all };
          updateSave(item);
        }
        break;
      }
      case 'inline-note': if (inline) inline.text = target.value; break;
      case 'note-text': drafts.text = target.value; break;
      case 'note-ref': drafts.ref = target.value; break;
      case 'tag-input': {
        drafts.tag = target.value;
        // Picking from the datalist fires a plain Event, not an InputEvent.
        const item = openItem();
        if (item && !(event instanceof InputEvent)) addTag(item, target);
        break;
      }
    }
    const item = openItem();
    if (item && editing) updateSave(item);
  });

  detailBody.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    const item = openItem();
    if (!item || !editing) return;
    switch (target.dataset.edit) {
      case 'progress':
      case 'progress-number':
        if (target.value !== '') progressTo(item, Number(target.value));
        else syncProgress(item);
        break;
      case 'total':
      case 'unit': {
        const box = target.closest<HTMLElement>('.shelf-edit__progress')!;
        const total = box.querySelector<HTMLInputElement>('[data-edit="total"]')!.value;
        const unit = box.querySelector<HTMLSelectElement>('[data-edit="unit"]')!.value as Unit;
        const base = progressDraft ?? progressBase(item, today());
        const all = Number(total) > 0 && Number.isFinite(Number(total)) ? Number(total) : null;
        progressDraft = { all, unit, value: clampProgress(base.value, all) };
        syncProgress(item);
        updateSave(item);
        break;
      }
    }
  });

  detailBody.addEventListener('keydown', (event) => {
    const target = event.target as HTMLInputElement;
    const item = openItem();
    if (!item || !editing) return;
    if (target.dataset.edit === 'platform-name' && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      detailBody.querySelector<HTMLButtonElement>('[data-edit="platform-save"]')?.click();
      return;
    }
    if (target.dataset.edit === 'tag-input' && (event.key === 'Enter' || event.key === ',' || event.key === '，')) {
      if (event.isComposing) return;
      event.preventDefault();
      addTag(item, target);
    }
    if (target.dataset.edit === 'note-text' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      detailBody.querySelector<HTMLButtonElement>('[data-edit="note-add"]')?.click();
    }
  });

  // Reloads can interrupt a multi-request Git commit. Resume the old durable
  // queue in read mode, but only on a device with an existing editor session.
  const resume = async () => {
    if (fakeMode || editing || reading || queue?.size) return;
    const session = sessionOnDevice();
    if (!session) {
      if (hasPending()) hint('本机有待上传的修改 · 点此登录继续保存');
      return;
    }
    const store = new GitHubStore(session);
    const before = app.items();
    if (hasPending()) {
      queue?.stop();
      activeStore = store;
      queue = makeQueue(store);
      const ops = queue.restore();
      if (ops.length) {
        app.replace(applyOps(before, ops));
        void queue.flush();
        return;
      }
    }
    reading = true;
    try {
      const remote = await store.read();
      if (editing || queue?.size || before !== app.items() || hasPending()) return;
      remember(remote.items);
      if (!sameItems(remote.items,before)) app.replace(remote.items);
      showPublication();
    } catch (error) {
      if (editing) return;
      if (error instanceof AuthError) logOut();
      if (confirmed) hint('显示上次保存的版本 · 点此重新核对');
    } finally { reading = false; }
  };
  notice.addEventListener('click', () => {
    if (status === 'auth' || (!editing && hasPending() && !sessionOnDevice())) return openLogin();
    if (queue?.size) { retries = 0; void queue.retry(); return; }
    if (editing) {
      if (status === 'error') {
        const session = sessionOnDevice();
        if (session) void enter(session); else openLogin();
      } else showMenu(true);
    } else {
      window.dispatchEvent(new Event('shelf:check'));
      void resume();
    }
  });
  const restoreConfirmed = () => {
    if (editing || queue?.size || fakeMode) return;
    let cached: Confirmed | null;
    try { cached = readConfirmed(localStorage, revision); } catch { return; }
    if (!cached) return;
    if (sameItems(cached.items, publicItems)) {
      if (confirmed) {
        confirmed = null;
        app.replace(publicItems, undefined, true);
        showPublication();
      }
      return;
    }
    confirmed = cached;
    app.replace(cached.items);
    showPublication();
  };
  const restoreSteam = () => {
    if (fakeMode) return;
    const cached = readCachedSteam(localStorage, revision);
    if (cached) app.setSteam(cached);
  };

  steamSyncButton?.addEventListener('click', async () => {
    if (!editing || syncingSteam) return;
    const session = activeSession ?? sessionOnDevice();
    if (!session) {
      openLogin();
      return;
    }
    syncingSteam = true;
    steamSyncButton.disabled = true;
    steamSyncButton.classList.add('is-syncing');
    if (steamSyncLabel) steamSyncLabel.textContent = '同步中…';
    try {
      const next = await syncSteam(session, app.items(), app.steam().items);
      app.setSteam(next);
      if (!fakeMode) writeCachedSteam(localStorage, next, revision);
      showToast(`已同步 Steam 进度 · ${Object.keys(next.items).length} 款游戏`);
    } catch (error) {
      if (error instanceof AuthError) {
        setStatus('auth');
        showToast('登录已过期，请重新登录');
      } else {
        showToast(`Steam 同步失败：${(error as Error).message}`);
      }
    } finally {
      syncingSteam = false;
      steamSyncButton.disabled = false;
      steamSyncButton.classList.remove('is-syncing');
      if (steamSyncLabel) steamSyncLabel.textContent = '同步 Steam';
    }
  });

  window.addEventListener('storage', event => {
    if (event.key === CONFIRMED) restoreConfirmed();
    if (event.key === STEAM_CACHE_KEY) restoreSteam();
    if (event.key === QUEUE_KEY && !event.newValue && !editing && !queue?.size) showPublication();
  });
  restoreConfirmed();
  restoreSteam();
  if (sessionOnDevice()) warmProxy();
  void resume();
  return {
    emit, hold, isEditing: () => editing, added: title => showToast('已加入书架 · ' + title),
    blockPublicRefresh: () => editing || !!queue?.size || reading,
    published,
  };
}
