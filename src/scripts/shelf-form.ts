// The add/edit form. Adding makes a `create` op; editing makes `details`
// (and `tags`) ops. A cover rides along in the same queue push as a file,
// and shows from memory until the deploy serves it.

import type { ShelfApp } from './shelf-app';
import type { ShelfEditor } from './shelf-editor';
import { today } from './shelf-editor';
import type { ShelfItem, State } from '../lib/shelf/types';
import { createItem, formatFor, setRating } from '../lib/shelf/model';
import { sectionById } from '../lib/shelf/catalog';
import { changedDetails, coverPath, formValues, newItemId, parseForm, type FormValues } from '../lib/shelf/form';
import { toWebpCover, type Cover } from '../lib/shelf/cover';

export interface FormOpenOptions {
  /** Prefilled values, e.g. from a search result. */
  values?: FormValues;
  /** Id to use when adding (a search result's source id); defaults to a fresh m… id. */
  id?: string;
  /** A cover to fetch and convert, e.g. a search result's image. */
  coverUrl?: string | null;
}

export interface ShelfForm {
  add(options?: FormOpenOptions): void;
  edit(item: ShelfItem): void;
}

export const DUPLICATE_MESSAGE = '书架上已有这部作品';

const FIELD_NAMES = ['title', 'category', 'year', 'aka', 'creators', 'cast', 'press', 'length', 'genres', 'tags', 'source'] as const;

export function mountForm(app: ShelfApp, editor: ShelfEditor): ShelfForm {
  const dialog = document.querySelector<HTMLDialogElement>('[data-form]')!;
  const form = dialog.querySelector<HTMLFormElement>('[data-form-form]')!;
  const heading = dialog.querySelector<HTMLElement>('[data-form-title]')!;
  const newOnly = dialog.querySelector<HTMLElement>('[data-form-new]')!;
  const formError = dialog.querySelector<HTMLElement>('[data-form-error]')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[data-form-submit]')!;
  const drop = dialog.querySelector<HTMLElement>('[data-cover-drop]')!;
  const preview = dialog.querySelector<HTMLImageElement>('[data-cover-preview]')!;
  const dropText = dialog.querySelector<HTMLElement>('[data-cover-text]')!;
  const fileInput = dialog.querySelector<HTMLInputElement>('[data-cover-file]')!;
  const coverUrl = dialog.querySelector<HTMLInputElement>('[data-cover-url]')!;
  const coverError = dialog.querySelector<HTMLElement>('[data-cover-error]')!;
  const category = form.elements.namedItem('category') as HTMLSelectElement;

  let mode: 'add' | 'edit' = 'add';
  let editing: ShelfItem | null = null;
  let addId: string | null = null;
  let cover: Cover | null = null;
  let coverJob = 0;
  let pendingCover: Promise<void> | undefined;
  const ratingLabel = newOnly.querySelector<HTMLElement>('.shelf-form__rating')!;
  const syncRating = () => {
    ratingLabel.hidden = !!form.querySelector('input[name="state"][value="wish"]:checked');
  };
  newOnly.addEventListener('change', syncRating);

  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

  /** Labels that depend on the kind of work. */
  const syncCategory = () => {
    const format = formatFor(category.value as ShelfItem['category']);
    const labels = format === 'game' ? ['玩过','正在玩','想玩'] : ['已阅','在读','想要'];
    form.querySelectorAll('input[name="state"] + span').forEach((el,i) => el.textContent = labels[i]);
    const section = sectionById(category.value as ShelfItem['category']);
    dialog.querySelector('[data-creator-label]')!.textContent = section.creatorRole;
    dialog.querySelector('[data-length-label]')!.textContent = format === 'print' ? '页数' : format === 'game' ? '时长（小时）' : format === 'film' ? '片长（分钟）' : '集数';
    dialog.querySelector<HTMLElement>('[data-field-cast]')!.hidden = format === 'print' || format === 'game';
    dialog.querySelector<HTMLElement>('[data-field-press]')!.hidden = format !== 'print';
  };
  category.addEventListener('change', syncCategory);

  const showCover = (src: string | null) => {
    preview.hidden = !src;
    if (src) preview.src = src; else preview.removeAttribute('src');
    dropText.hidden = Boolean(src);
    drop.classList.toggle('has-cover', Boolean(src));
  };

  const setCoverError = (message: string | null) => {
    coverError.hidden = !message;
    coverError.textContent = message ?? '';
  };

  const takeCover = async (source: Blob | string) => {
    const job = ++coverJob;
    setCoverError(null);
    drop.classList.add('is-busy');
    try {
      const next = await toWebpCover(source);
      if (job !== coverJob) return;
      cover = next;
      showCover(next.dataUrl);
    } catch (error) {
      if (job === coverJob) setCoverError((error as Error).message);
    } finally {
      if (job === coverJob) drop.classList.remove('is-busy');
    }
  };

  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void takeCover(file);
    fileInput.value = '';
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('is-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('is-over');
    const file = [...(event.dataTransfer?.files ?? [])].find((entry) => entry.type.startsWith('image/'));
    const url = event.dataTransfer?.getData('text/uri-list') || event.dataTransfer?.getData('text/plain');
    if (file) void takeCover(file);
    else if (url) void takeCover(url.trim());
  });
  dialog.addEventListener('paste', (event) => {
    if (mode === 'add') return;
    const file = [...(event.clipboardData?.files ?? [])].find((entry) => entry.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    void takeCover(file);
  });
  dialog.querySelector('[data-cover-fetch]')!.addEventListener('click', () => {
    if (coverUrl.value.trim()) void takeCover(coverUrl.value.trim());
  });
  coverUrl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (coverUrl.value.trim()) void takeCover(coverUrl.value.trim());
    }
  });

  const clearErrors = () => {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-error]')) node.textContent = '';
    for (const node of form.querySelectorAll('[aria-invalid]')) node.removeAttribute('aria-invalid');
    formError.hidden = true;
  };

  const fill = (values: FormValues) => {
    for (const name of FIELD_NAMES) {
      const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
      field.value = values[name] ?? '';
    }
    if (!category.value) category.value = 'anime';
    syncCategory();
  };

  const open = () => {
    clearErrors();
    setCoverError(null);
    coverUrl.value = '';
    submit.disabled = false;
    if (!dialog.open) dialog.showModal();
    if (dialog.dataset.add === 'import') {
      form.querySelector<HTMLInputElement>('input[name="state"]:checked')!.focus();
    } else input('title').focus();
  };

  const add = (options: FormOpenOptions = {}) => {
    if (!editor.isEditing()) return;
    mode = 'add';
    editing = null;
    addId = options.id ?? null;
    cover = null;
    coverJob += 1;
    const values = { category: 'anime', ...options.values };
    const imported = !!addId && !!values.title?.trim();
    dialog.dataset.add = imported ? 'import' : 'manual';
    heading.textContent = imported ? values.title!.trim() : '手动添加';
    submit.textContent = '加入书架';
    // Ignore malformed optional source fields instead of blocking on hidden inputs.
    const { errors } = parseForm(values);
    for (const key of ['year', 'length', 'source'] as const) if (errors[key]) values[key] = '';
    drop.classList.remove('is-busy');
    newOnly.hidden = false;
    form.querySelector<HTMLInputElement>('input[name="state"][value="wish"]')!.checked = true;
    (form.elements.namedItem('rating') as HTMLSelectElement).value = '';
    syncRating();
    fill(values);
    showCover(null);
    open();
    pendingCover = options.coverUrl ? takeCover(options.coverUrl) : undefined;
  };

  const edit = (item: ShelfItem) => {
    if (!editor.isEditing()) return;
    mode = 'edit';
    delete dialog.dataset.add;
    pendingCover = undefined;
    drop.classList.remove('is-busy');
    submit.textContent = '保存';
    editing = item;
    cover = null;
    coverJob += 1;
    heading.textContent = '编辑信息';
    newOnly.hidden = true;
    fill(formValues(item));
    const shown = document.querySelector<HTMLImageElement>('[data-detail-body] .shelf-detail__cover img');
    showCover(shown?.src ?? null);
    open();
  };

  const close = () => {
    coverJob += 1;
    dialog.close();
  };
  for (const button of dialog.querySelectorAll('[data-form-cancel]')) button.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled || !editor.isEditing()) return;
    if (mode === 'add' && pendingCover && drop.classList.contains('is-busy')) {
      const job = coverJob;
      submit.disabled = true;
      submit.textContent = '正在读取封面…';
      await pendingCover;
      if (!dialog.open || job !== coverJob || !editor.isEditing()) return;
      submit.disabled = false;
      submit.textContent = '加入书架';
    }
    clearErrors();
    if (drop.classList.contains('is-busy')) {
      formError.textContent = '封面还在处理，请稍等';
      formError.hidden = false;
      return;
    }
    const values: FormValues = {};
    for (const name of FIELD_NAMES) values[name] = (form.elements.namedItem(name) as HTMLInputElement).value;
    const { fields, errors } = parseForm(values);
    const invalid = Object.entries(errors);
    if (invalid.length) {
      for (const [name, message] of invalid) {
        const slot = dialog.querySelector(`[data-error="${name}"]`);
        if (slot) slot.textContent = message;
        input(name)?.setAttribute('aria-invalid', 'true');
      }
      input(invalid[0][0])?.focus();
      return;
    }

    const at = today();
    if (mode === 'add') {
      const id = addId ?? newItemId();
      if (app.items().some((item) => item.id === id)) {
        formError.textContent = DUPLICATE_MESSAGE;
        formError.hidden = false;
        return;
      }
      const state = (form.querySelector<HTMLInputElement>('input[name="state"]:checked')?.value ?? 'wish') as State;
      const rating = Number((form.elements.namedItem('rating') as HTMLSelectElement).value) || null;
      const { tags, ...details } = fields;
      let item = createItem({ ...details, tags, id, cover: cover ? coverPath(id) : null }, state, at);
      if (rating && state !== 'wish') item = setRating(item, rating, at);
      if (cover) app.setLocalCover(id, cover.dataUrl);
      editor.emit({ kind: 'create', item }, cover ? [{ path: `public/${coverPath(id)}`, base64: cover.base64 }] : []);
      close();
      editor.added(item.title);
      return;
    }

    if (!editing) return;
    const id = editing.id;
    const patch = changedDetails(editing, fields);
    if (cover) {
      patch.cover = coverPath(id);
      app.setLocalCover(id, cover.dataUrl);
    }
    if (Object.keys(patch).length) {
      editor.emit({ kind: 'details', id, patch, at }, cover ? [{ path: `public/${coverPath(id)}`, base64: cover.base64 }] : []);
    }
    const before = editing.tags;
    const add = fields.tags.filter((tag) => !before.includes(tag));
    const remove = before.filter((tag) => !fields.tags.includes(tag));
    if (add.length || remove.length) editor.emit({ kind: 'tags', id, add, remove, at });
    close();
  });

  // The detail dialog's 编辑信息 button, and the masthead's 添加.
  document.addEventListener('shelf:edit-details', (event) => edit((event as CustomEvent<ShelfItem>).detail));
  document.querySelector('[data-add]')?.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('shelf:add-requested', { cancelable: true }))
      && add();
  });

  return { add, edit };
}
