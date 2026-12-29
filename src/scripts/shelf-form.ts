// The add form. Adding makes a `create` op; a fetched cover rides along in
// the same queue push as a file and shows from memory until deploy serves it.

import type { ShelfApp } from './shelf-app';
import type { ShelfEditor } from './shelf-editor';
import { today } from './shelf-editor';
import type { ShelfItem, State } from '../lib/shelf/types';
import { createItem, formatFor, setRating } from '../lib/shelf/model';
import { coverPath, newItemId, parseForm, type FormValues } from '../lib/shelf/form';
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
}

export const DUPLICATE_MESSAGE = '书架上已有这部作品';

export function mountForm(app: ShelfApp, editor: ShelfEditor): ShelfForm {
  const dialog = document.querySelector<HTMLDialogElement>('[data-form]')!;
  const form = dialog.querySelector<HTMLFormElement>('[data-form-form]')!;
  const heading = dialog.querySelector<HTMLElement>('[data-form-title]')!;
  const newOnly = dialog.querySelector<HTMLElement>('[data-form-new]')!;
  const formError = dialog.querySelector<HTMLElement>('[data-form-error]')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[data-form-submit]')!;
  const titleInput = form.elements.namedItem('title') as HTMLInputElement;
  const category = form.elements.namedItem('category') as HTMLSelectElement;

  let addId: string | null = null;
  let baseValues: FormValues = {};
  let cover: Cover | null = null;
  let coverBusy = false;
  let coverJob = 0;
  let pendingCover: Promise<void> | undefined;
  const ratingLabel = newOnly.querySelector<HTMLElement>('.shelf-form__rating')!;
  const syncRating = () => {
    ratingLabel.hidden = !!form.querySelector('input[name="state"][value="wish"]:checked');
  };
  newOnly.addEventListener('change', syncRating);

  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;

  /** Labels that depend on the kind of work. */
  const syncCategory = () => {
    const format = formatFor(category.value as ShelfItem['category']);
    const labels = format === 'game' ? ['玩过', '正在玩', '想玩'] : ['已阅', '在读', '想要'];
    form.querySelectorAll('input[name="state"] + span').forEach((el, i) => { el.textContent = labels[i]; });
  };
  category.addEventListener('change', syncCategory);

  const takeCover = async (source: string) => {
    const job = ++coverJob;
    coverBusy = true;
    try {
      const next = await toWebpCover(source);
      if (job === coverJob) cover = next;
    } catch {
      // Leave cover null so the item falls back to a lettered stand-in.
    } finally {
      if (job === coverJob) coverBusy = false;
    }
  };

  const clearErrors = () => {
    for (const node of dialog.querySelectorAll<HTMLElement>('[data-error]')) node.textContent = '';
    for (const node of form.querySelectorAll('[aria-invalid]')) node.removeAttribute('aria-invalid');
    formError.hidden = true;
  };

  const open = () => {
    clearErrors();
    submit.disabled = false;
    if (!dialog.open) dialog.showModal();
    if (dialog.dataset.add === 'import') {
      form.querySelector<HTMLInputElement>('input[name="state"]:checked')!.focus();
    } else titleInput.focus();
  };

  const add = (options: FormOpenOptions = {}) => {
    if (!editor.isEditing()) return;
    addId = options.id ?? null;
    cover = null;
    coverBusy = false;
    coverJob += 1;
    const values: FormValues = { category: 'anime', ...options.values };
    const imported = !!addId && !!values.title?.trim();
    dialog.dataset.add = imported ? 'import' : 'manual';
    heading.textContent = imported ? values.title!.trim() : '手动添加';
    submit.textContent = '加入书架';
    // Ignore malformed optional source fields instead of blocking on hidden metadata.
    const { errors } = parseForm(values);
    for (const key of ['year', 'length', 'source'] as const) if (errors[key]) values[key] = '';
    baseValues = values;
    titleInput.value = values.title ?? '';
    category.value = values.category || 'anime';
    syncCategory();
    form.querySelector<HTMLInputElement>('input[name="state"][value="wish"]')!.checked = true;
    (form.elements.namedItem('rating') as HTMLSelectElement).value = '';
    syncRating();
    open();
    pendingCover = options.coverUrl ? takeCover(options.coverUrl) : undefined;
  };

  const close = () => {
    coverJob += 1;
    coverBusy = false;
    dialog.close();
  };
  for (const button of dialog.querySelectorAll('[data-form-cancel]')) button.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled || !editor.isEditing()) return;
    if (pendingCover && coverBusy) {
      const job = coverJob;
      submit.disabled = true;
      submit.textContent = '正在读取封面…';
      await pendingCover;
      if (!dialog.open || job !== coverJob || !editor.isEditing()) return;
      submit.disabled = false;
      submit.textContent = '加入书架';
    }
    clearErrors();
    const values: FormValues = { ...baseValues, title: titleInput.value, category: category.value };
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
  });

  // The masthead's 添加 button.
  document.querySelector('[data-add]')?.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('shelf:add-requested', { cancelable: true }))
      && add();
  });

  return { add };
}
