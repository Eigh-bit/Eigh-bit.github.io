// Owner editing on the live page. The detail dialog's controls (drawn by
// renderEditPanel) are handled here by their data-edit kind: each one turns
// into an Op, applied at once on the page and queued for a commit.

import type { ShelfApp } from './shelf-app';
import type { Op } from '../lib/shelf/ops';
import type { ShelfItem, Unit } from '../lib/shelf/types';
import { applyOps } from '../lib/shelf/ops';
import { current, newNoteId } from '../lib/shelf/model';
import { AuthError, GitHubStore } from '../lib/shelf/github';
import { SaveQueue, type QueueFile, type SaveStatus, type ShelfStore } from '../lib/shelf/queue';

import { bindBrowser, forgetBinding, hasBinding, unlockBrowser } from '../lib/shelf/binding';

export const TOKEN_KEY = 'shelf-token-v1';

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '已同步',
  pending: '保存中…',
  saving: '保存中…',
  deploying: '发布中',
  error: '保存失败·重试',
  auth: '请更新授权',
};

const STATUS_DETAIL: Record<SaveStatus, string> = {
  idle: '所有修改都已提交，网站已更新。',
  pending: '修改已记下，马上提交。',
  saving: '正在提交到 GitHub……',
  deploying: '已提交，网站正在重新发布（约 1–2 分钟）。',
  error: '提交没有成功，修改仍保存在这个浏览器里。',
  auth: '授权无效或已过期，修改仍保存在这个浏览器里。',
};

/** Today as YYYY-MM-DD in local time. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export interface ShelfEditor {
  /** Apply an edit on the page and queue it, with any files it needs. */
  emit(op: Op, files?: QueueFile[]): void;
  isEditing(): boolean;
}

type FakeStore = ShelfStore & { verify(token: string): Promise<{ login: string }>; fail(kind: string): void };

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
  const tokenInput = login.querySelector<HTMLInputElement>('[data-login-token]')!;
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
  const fields = login.querySelector<HTMLElement>('[data-bind-fields]')!;
  const help = login.querySelector<HTMLElement>('[data-login-help]')!;
  const reset = login.querySelector<HTMLButtonElement>('[data-login-reset]')!;
  let activeStore: ShelfStore | null = null;
  let editing = false;
  let queue: SaveQueue | null = null;
  let status: SaveStatus = 'idle';

  // ---- status chip ----
  const setStatus = (next: SaveStatus, detail?: string) => {
    status = next;
    keyRoot.dataset.status = next;
    keyLabel.textContent = STATUS_TEXT[next];
    keyButton.setAttribute('aria-label', `书架编辑：${STATUS_TEXT[next]}`);
    menuDetail.textContent = detail && next !== 'idle' ? `${STATUS_DETAIL[next]}（${detail}）` : STATUS_DETAIL[next];
    retryButton.hidden = next !== 'error';
    reloginButton.hidden = next !== 'auth';
  };

  const showMenu = (open: boolean) => {
    menu.hidden = !open;
    keyButton.setAttribute('aria-expanded', String(open));
  };

  keyButton.addEventListener('click', () => {
    if (!editing) {
      openLogin();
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
    void queue?.retry();
  });
  reloginButton.addEventListener('click', () => {
    showMenu(false);
    void openLogin(true);
  });

  const lock = () => {
    if (queue?.size && !confirm('未提交的修改保留在本机，下次解锁后继续保存。确定锁定？')) return false;
    showMenu(false);
    queue?.stop();
    activeStore = null;
    editing = false;
    queue = null;
    keyRoot.classList.remove('is-editing');
    delete keyRoot.dataset.status;
    keyLabel.textContent = '编辑';
    keyButton.setAttribute('aria-label', '编辑书架');
    app.setEditing(false);
    return true;
  };
  logoutButton.addEventListener('click', lock);
  menu.querySelector('[data-key-forget]')!.addEventListener('click', async () => {
    if (!confirm('解除后需要重新授权才能编辑。继续吗？') || !lock()) return;
    try {
      await forgetBinding();
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      alert('解除绑定失败，请检查浏览器存储权限。');
    }
  });

  let mode: 'unlock' | 'bind' | 'migrate' = 'unlock';
  const showLoginError = (message: string) => {
    loginError.textContent = message;
    loginError.hidden = false;
  };
  const openLogin = async (forceBind = false) => {
    loginForm.reset();
    loginError.hidden = true;
    if (!login.open) login.showModal();
    loginSubmit.disabled = true;
    try {
      if (forceBind) mode = 'bind';
      else if (await hasBinding()) mode = 'unlock';
      else mode = localStorage.getItem(TOKEN_KEY) ? 'migrate' : 'bind';
      fields.hidden = mode !== 'bind';
      tokenInput.required = mode === 'bind';
      reset.hidden = mode === 'bind';
      password.autocomplete = mode === 'unlock' ? 'current-password' : 'new-password';
      login.querySelector('[data-password-label]')!.textContent = mode === 'unlock' ? '编辑密码' : '设置本机编辑密码';
      help.textContent = mode === 'unlock' ? '输入密码解锁本机的书架编辑。'
        : mode === 'migrate' ? '已检测到本机授权。设置密码后，授权将加密保存在此浏览器。'
        : '首次使用或授权过期时需要绑定 GitHub。之后在此浏览器只需输入密码。';
      loginSubmit.textContent = mode === 'unlock' ? '解锁' : '绑定并编辑';
      loginSubmit.disabled = false;
      (mode === 'bind' ? tokenInput : password).focus();
    } catch {
      showLoginError('无法访问本机存储，请允许网站保存数据。');
    }
  };
  reset.addEventListener('click', () => void openLogin(true));
  login.addEventListener('close', () => loginForm.reset());
  login.querySelector('[data-login-cancel]')!.addEventListener('click', () => login.close());
  login.addEventListener('click', (event) => {
    if (event.target === login) login.close();
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (loginSubmit.disabled) return;
    const action = mode;
    const pin = password.value;
    const label = loginSubmit.textContent;
    loginSubmit.disabled = reset.disabled = true;
    loginSubmit.textContent = '验证中…';
    loginError.hidden = true;
    try {
      let token = tokenInput.value.trim();
      if (action === 'unlock') token = await unlockBrowser(pin);
      if (action === 'migrate') token = localStorage.getItem(TOKEN_KEY) ?? '';
      if (!token) throw new Error('请重新绑定设备。');
      if (fakeMode) await (await getFake()).verify(token);
      else await new GitHubStore(token).verify();
      if (!login.open) return;
      if (action !== 'unlock') await bindBrowser(token, pin);
      localStorage.removeItem(TOKEN_KEY);
      if (!login.open) return;
      login.close();
      await enter(token);
    } catch (error) {
      showLoginError(error instanceof AuthError ? 'GitHub 授权已失效，请重新绑定设备。' : (error as Error).message);
    } finally {
      loginSubmit.disabled = reset.disabled = false;
      loginSubmit.textContent = label;
    }
  });

  const storeFor = async (token: string): Promise<ShelfStore> => (fakeMode ? getFake() : new GitHubStore(token));

  const sameItems = (a: ShelfItem[], b: ShelfItem[]) => a.length === b.length && JSON.stringify(a) === JSON.stringify(b);

  const makeQueue = (store: ShelfStore) => new SaveQueue({
    store,
    storage: localStorage,
    pollMs: fakeMode ? 1500 : 15000,
    onStatus: setStatus,
    onRemote: (items) => {
      if (!sameItems(items, app.items())) app.replace(items);
      refreshStats();
    },
  });

  /** Load the latest shelf from the repository, replay unsaved edits, show the controls. */
  const enter = async (token: string) => {
    const store = await storeFor(token);
    queue?.stop();
    activeStore = store;
    queue = makeQueue(store);
    editing = true;
    keyRoot.classList.add('is-editing');
    setStatus('saving');
    keyLabel.textContent = '读取中…';
    const pending = queue.restore();
    try {
      const remote = await store.read();
      if (store !== activeStore) return;
      app.replace(applyOps(remote.items, pending));
      setStatus(pending.length ? 'pending' : 'idle');
    } catch (error) {
      if (store !== activeStore) return;
      if (pending.length) app.replace(applyOps(app.items(), pending));
      setStatus(error instanceof AuthError ? 'auth' : 'error', '无法读取仓库里的书架');
    }
    app.setEditing(true);
    refreshStats();
    if (pending.length && status !== 'auth') void queue.flush();
  };

  // A tab left open (common on phones) refreshes from the repository when it
  // comes back, so new edits start from what other devices saved meanwhile.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !editing || !queue || queue.size) return;
    const store = activeStore;
    if (!store) return;
    try {
      const remote = await store.read();
      if (activeStore !== store || queue?.size) return; // an edit started while reading; the save will bring it up to date
      if (!sameItems(remote.items, app.items())) app.replace(remote.items);
      refreshStats();
    } catch {
      // Offline: keep what is shown; the next save re-reads anyway.
    }
  });

  // ---- edits ----
  const refreshStats = () => {
    const items = app.items();
    const total = document.querySelector('[data-stat="total"]');
    const done = document.querySelector('[data-stat="done"]');
    if (total) total.textContent = String(items.length);
    if (done) done.textContent = String(items.filter((item) => current(item).state === 'done').length);
  };

  const emit = (op: Op, files: QueueFile[] = []) => {
    if (!queue) return;
    rememberFocus();
    app.apply(op);
    queue.push(op, files);
    refreshStats();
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

  /** Move progress; reaching the end files the work under done, with an undo. */
  const progressTo = (item: ShelfItem, value: number) => {
    if (!Number.isFinite(value)) return;
    const wasDone = current(item).state === 'done';
    emit({ kind: 'progress', id: item.id, value, rounds: item.rounds.length, at: today() });
    const after = itemById(item.id);
    if (after && !wasDone && current(after).state === 'done') {
      const rounds = after.rounds.length;
      showToast(`《${after.title}》已归入已阅`, () => emit({ kind: 'reopen', id: item.id, rounds, at: today() }));
    }
  };

  // Drafts survive the redraw that follows every edit.
  let drafts: { id: string; text: string; ref: string; tag: string } = { id: '', text: '', ref: '', tag: '' };
  let focusKey: string | null = null;

  const keyOf = (node: Element | null) => {
    if (!(node instanceof HTMLElement) || !detailBody.contains(node) || !node.dataset.edit) return null;
    return `[data-edit="${node.dataset.edit}"]${node.dataset.value ? `[data-value="${CSS.escape(node.dataset.value)}"]` : ''}`;
  };
  const rememberFocus = () => { focusKey = keyOf(document.activeElement); };

  app.onDetail((item, info) => {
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
    const added = input.value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    input.value = '';
    drafts.tag = '';
    if (!added.length) return;
    const add = [...new Set(added)].filter((tag) => !item.tags.includes(tag));
    if (!add.length) return;
    emit({ kind: 'tags', id: item.id, add, remove: [], at: today() });
  };

  const editNoteInline = (item: ShelfItem, noteId: string) => {
    const block = detailBody.querySelector<HTMLElement>(`.shelf-note[data-note-id="${CSS.escape(noteId)}"]`);
    const note = item.rounds.flatMap((round) => round.notes).find((entry) => entry.id === noteId);
    if (!block || !note) return;
    const area = document.createElement('textarea');
    area.className = 'shelf-edit__textarea';
    area.value = note.text;
    area.rows = Math.min(10, Math.max(3, note.text.split('\n').length + 1));
    area.setAttribute('aria-label', '编辑评语');
    const row = document.createElement('div');
    row.className = 'shelf-edit__note-row shelf-edit__note-row--end';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'shelf-edit__button';
    cancel.textContent = '取消';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'shelf-edit__button shelf-edit__button--primary';
    save.textContent = '保存';
    row.append(cancel, save);
    block.replaceChildren(area, row);
    block.classList.add('is-editing');
    area.focus();
    cancel.addEventListener('click', () => app.openDetail(item.id));
    save.addEventListener('click', () => {
      const text = area.value.trim();
      if (!text && !confirm('评语为空，将删除这条评语。继续？')) return;
      if (text === note.text) app.openDetail(item.id);
      else emit({ kind: 'note-edit', id: item.id, noteId, text, at: today() });
    });
  };

  detailBody.addEventListener('click', (event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-edit]');
    const item = openItem();
    if (!target || !item || !editing) return;
    const at = today();
    switch (target.dataset.edit) {
      case 'state': {
        const to = target.dataset.value as 'done' | 'doing' | 'wish';
        const from = current(item).state;
        if (from !== to) emit({ kind: 'state', id: item.id, to, from, rounds: item.rounds.length, at });
        break;
      }
      case 'rating': {
        const value = Number(target.dataset.value);
        emit({ kind: 'rating', id: item.id, rating: current(item).rating === value ? null : value, rounds: item.rounds.length, at });
        break;
      }
      case 'tag-remove':
        emit({ kind: 'tags', id: item.id, add: [], remove: [target.dataset.value!], at });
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
        emit({ kind: 'note-add', id: item.id, noteId: newNoteId(), text, ref: ref || null, at });
        break;
      }
      case 'note-edit':
        editNoteInline(item, target.dataset.noteId!);
        break;
      case 'note-delete':
        if (confirm('删除这条评语？')) emit({ kind: 'note-delete', id: item.id, noteId: target.dataset.noteId!, at });
        break;
      case 'details':
        document.dispatchEvent(new CustomEvent('shelf:edit-details', { detail: item }));
        break;
      case 'delete-item':
        if (confirm(`从书架上删除《${item.title}》？这会删掉它所有的记录和评语。`)) emit({ kind: 'delete', id: item.id });
        break;
    }
  });

  detailBody.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    switch (target.dataset.edit) {
      case 'progress': {
        // Live feedback while dragging; the edit is made on release.
        const box = target.closest<HTMLElement>('.shelf-edit__progress');
        const max = Number(target.max) || 1;
        box?.style.setProperty('--progress', String(Math.min(1, Number(target.value) / max)));
        const number = box?.querySelector<HTMLInputElement>('[data-edit="progress-number"]');
        if (number) number.value = target.value;
        break;
      }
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
  });

  detailBody.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    const item = openItem();
    if (!item || !editing) return;
    const at = today();
    switch (target.dataset.edit) {
      case 'progress':
      case 'progress-number':
        if (target.value !== '') progressTo(item, Number(target.value));
        break;
      case 'total':
      case 'unit': {
        const box = target.closest<HTMLElement>('.shelf-edit__progress')!;
        const total = box.querySelector<HTMLInputElement>('[data-edit="total"]')!.value;
        const unit = box.querySelector<HTMLSelectElement>('[data-edit="unit"]')!.value as Unit;
        emit({ kind: 'total', id: item.id, all: total ? Number(total) : null, unit, rounds: item.rounds.length, at });
        break;
      }
    }
  });

  detailBody.addEventListener('keydown', (event) => {
    const target = event.target as HTMLInputElement;
    const item = openItem();
    if (!item || !editing) return;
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

  return { emit, isEditing: () => editing };
}
