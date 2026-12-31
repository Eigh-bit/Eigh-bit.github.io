// The add form. Adding applies a `create` op immediately so the UI responds
// with zero wait, while full source metadata and WebP cover conversion finish
// in the background before the single Git commit lands.

import type { ShelfApp } from './shelf-app';
import type { ShelfEditor } from './shelf-editor';
import { today } from './shelf-editor';
import type { ShelfItem, SourceDetails, State } from '../lib/shelf/types';
import { createItem, formatFor, setRating, type DetailsPatch } from '../lib/shelf/model';
import { coverPath, newItemId, parseForm, valuesFromDetails, type FormFields, type FormValues } from '../lib/shelf/form';
import { toWebpCover, type Cover } from '../lib/shelf/cover';

export interface FormOpenOptions {
  /** Prefilled values, e.g. from a search result. */
  values?: FormValues;
  /** Id to use when adding (a search result's source id); defaults to a fresh m… id. */
  id?: string;
  /** A cover to fetch and convert, e.g. a search result's image. */
  coverUrl?: string | null;
  /** Already-displayable cover URL (e.g. search thumbnail) for immediate local preview. */
  previewCoverUrl?: string | null;
  /** Full metadata fetching in the background while the user chooses state & rating. */
  details?: Promise<SourceDetails>;
}

export interface ShelfForm {
  add(options?: FormOpenOptions): void;
}

export const DUPLICATE_MESSAGE = '书架上已有这部作品';

const ENRICH_HOLD_MS = 8000;
const ENRICH_FIELDS = ['title', 'category', 'year', 'aka', 'creators', 'cast', 'press', 'length', 'genres', 'source'] as const;

function cleanValues(raw: FormValues): FormValues {
  const next = { ...raw };
  const { errors } = parseForm(next);
  for (const key of ['year', 'length', 'source'] as const) if (errors[key]) next[key] = '';
  return next;
}

function diffDetails(item: ShelfItem, fields: FormFields): DetailsPatch {
  const patch: Record<string, unknown> = {};
  for (const key of ENRICH_FIELDS) {
    if (JSON.stringify(item[key]) !== JSON.stringify(fields[key])) patch[key] = fields[key];
  }
  return patch as DetailsPatch;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      () => { window.clearTimeout(timer); resolve(null); },
    );
  });
}

interface EnrichmentResult {
  values: FormValues | null;
  cover: Cover | null;
}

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
  let previewCoverUrl: string | null = null;
  let cover: Cover | null = null;
  let coverJob = 0;
  let pendingEnrich: Promise<EnrichmentResult> | null = null;
  let enrichDone = true;
  let selectedRating: number | null = null;

  const ratingLabel = newOnly.querySelector<HTMLElement>('[data-form-rating]')!;
  const ratingStars = ratingLabel.querySelector<HTMLElement>('[data-rating-stars]')!;
  const ratingValue = ratingLabel.querySelector<HTMLElement>('[data-rating-value]')!;
  const ratingHits = [...ratingStars.querySelectorAll<HTMLButtonElement>('[data-rating-hit]')];

  const setSelectedRating = (next: number | null) => {
    selectedRating = next;
    ratingStars.style.setProperty('--rating', String(next ?? 0));
    ratingStars.setAttribute('aria-label', next ? `评分 ${next} / 5` : '未评分');
    ratingValue.textContent = next ? String(next) : '';
    for (const hit of ratingHits) {
      hit.setAttribute('aria-pressed', String(Number(hit.dataset.ratingHit) === next));
    }
  };
  ratingStars.addEventListener('click', (event) => {
    const hit = (event.target as Element).closest<HTMLButtonElement>('[data-rating-hit]');
    if (!hit) return;
    const value = Number(hit.dataset.ratingHit);
    setSelectedRating(selectedRating === value ? null : value);
  });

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

  const fetchCover = async (primary: string | null | undefined, fallback: string | null | undefined): Promise<Cover | null> => {
    const urls = [primary, fallback].filter((u, i, arr): u is string => Boolean(u) && arr.indexOf(u) === i);
    for (const url of urls) {
      try {
        return await toWebpCover(url);
      } catch {
        // Try the next candidate or fall back to a lettered stand-in.
      }
    }
    return null;
  };

  const startEnrichment = (
    job: number,
    fallbackValues: FormValues,
    fallbackCoverUrl: string | null | undefined,
    detailsPromise?: Promise<SourceDetails>,
  ): Promise<EnrichmentResult> => {
    enrichDone = false;
    const run = async (): Promise<EnrichmentResult> => {
      let resolvedValues: FormValues | null = null;
      let detailsCoverUrl: string | null = null;
      if (detailsPromise) {
        try {
          const details = await detailsPromise;
          const values = valuesFromDetails(details);
          if (!values.title?.trim()) values.title = fallbackValues.title ?? '';
          if (!values.source) values.source = fallbackValues.source ?? '';
          resolvedValues = cleanValues(values);
          detailsCoverUrl = details.coverUrl;
          if (job === coverJob && dialog.open && dialog.dataset.add === 'import') {
            baseValues = resolvedValues;
            if (resolvedValues.title) {
              titleInput.value = resolvedValues.title;
              heading.textContent = resolvedValues.title;
            }
            if (resolvedValues.category) {
              category.value = resolvedValues.category;
              syncCategory();
            }
          }
        } catch {
          // Keep the search hit's fallback fields.
        }
      }
      const nextCover = await fetchCover(detailsCoverUrl, fallbackCoverUrl);
      if (job === coverJob) {
        cover = nextCover;
        enrichDone = true;
      }
      return { values: resolvedValues, cover: nextCover };
    };
    return run();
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
    previewCoverUrl = options.previewCoverUrl ?? null;
    cover = null;
    const job = ++coverJob;
    const values = cleanValues({ category: 'anime', ...options.values });
    const imported = !!addId && !!values.title?.trim();
    dialog.dataset.add = imported ? 'import' : 'manual';
    heading.textContent = imported ? values.title!.trim() : '手动添加';
    submit.textContent = '加入书架';
    baseValues = values;
    titleInput.value = values.title ?? '';
    category.value = values.category || 'anime';
    syncCategory();
    form.querySelector<HTMLInputElement>('input[name="state"][value="wish"]')!.checked = true;
    setSelectedRating(null);
    syncRating();
    open();
    if (options.details || options.coverUrl) {
      pendingEnrich = startEnrichment(job, values, options.coverUrl, options.details);
    } else {
      pendingEnrich = null;
      enrichDone = true;
    }
  };

  const close = () => {
    coverJob += 1;
    pendingEnrich = null;
    enrichDone = true;
    dialog.close();
  };
  for (const button of dialog.querySelectorAll('[data-form-cancel]')) button.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled || !editor.isEditing()) return;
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
    const rating = selectedRating;
    const { tags, ...details } = fields;
    const readyCover = cover;
    const preview = previewCoverUrl;
    const inflight = !enrichDone ? pendingEnrich : null;

    let item = createItem({ ...details, tags, id, cover: readyCover ? coverPath(id) : null }, state, at);
    if (rating && state !== 'wish') item = setRating(item, rating, at);
    if (readyCover) app.setLocalCover(id, readyCover.dataUrl);
    else if (preview) app.setLocalCover(id, preview);

    if (inflight) {
      const followUp = inflight.then((result) => {
        if (!editor.isEditing()) return;
        const currentItem = app.items().find((entry) => entry.id === id);
        if (!currentItem) return;
        const patch: DetailsPatch = {};
        if (result.values) {
          const parsed = parseForm(result.values);
          if (!Object.keys(parsed.errors).length) {
            Object.assign(patch, diffDetails(currentItem, parsed.fields));
          }
        }
        if (result.cover) {
          patch.cover = coverPath(id);
          app.setLocalCover(id, result.cover.dataUrl);
        }
        if (Object.keys(patch).length || result.cover) {
          editor.emit(
            { kind: 'details', id, patch, at },
            result.cover ? [{ path: `public/${coverPath(id)}`, base64: result.cover.base64 }] : [],
          );
        }
      });
      editor.hold(withTimeout(followUp, ENRICH_HOLD_MS));
    }

    editor.emit(
      { kind: 'create', item },
      readyCover ? [{ path: `public/${coverPath(id)}`, base64: readyCover.base64 }] : [],
    );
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
