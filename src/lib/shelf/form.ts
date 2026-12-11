// The add/edit form's data: string values in, checked item fields out.
// Kept free of the DOM so it can be tested directly.

import type { Category, ShelfItem, SourceDetails } from './types.ts';
import type { DetailsPatch } from './model.ts';

export const CATEGORIES: Category[] = ['anime', 'tv', 'movie', 'variety', 'game', 'book', 'comic'];

export interface FormFields {
  title: string;
  category: Category;
  year: number | null;
  aka: string[];
  creators: string[];
  cast: string[];
  press: string | null;
  length: number | null;
  genres: string[];
  tags: string[];
  source: string | null;
}

export type FormValues = Partial<Record<keyof FormFields, string>>;
export type FormErrors = Partial<Record<keyof FormFields, string>>;

/** Split a list typed with any of , ， 、 ; ； and drop blanks and repeats. */
export function splitList(text: string): string[] {
  return [...new Set(text.split(/[,，、;；\n]/).map((part) => part.trim()).filter(Boolean))];
}

function whole(text: string | undefined, min: number, max: number): number | null | undefined {
  const value = (text ?? '').trim();
  if (!value) return null;
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return number >= min && number <= max ? number : undefined;
}

export function parseForm(values: FormValues): { fields: FormFields; errors: FormErrors } {
  const errors: FormErrors = {};
  const title = (values.title ?? '').trim();
  if (!title) errors.title = '请填写标题';

  const category = (values.category ?? '') as Category;
  if (!CATEGORIES.includes(category)) errors.category = '请选择分类';

  const year = whole(values.year, 1000, 2999);
  if (year === undefined) errors.year = '年份应为四位数字';
  const length = whole(values.length, 1, 100000);
  if (length === undefined) errors.length = '应为正整数';

  let source: string | null = (values.source ?? '').trim() || null;
  if (source) {
    try {
      const url = new URL(source);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('scheme');
      source = url.href;
    } catch {
      errors.source = '请填写 http(s) 链接';
    }
  }

  return {
    fields: {
      title,
      category,
      year: year ?? null,
      aka: splitList(values.aka ?? ''),
      creators: splitList(values.creators ?? ''),
      cast: splitList(values.cast ?? ''),
      press: (values.press ?? '').trim() || null,
      length: length ?? null,
      genres: splitList(values.genres ?? ''),
      tags: splitList(values.tags ?? ''),
      source: errors.source ? null : source,
    },
    errors,
  };
}

/** Prefill values for editing an item. */
export function formValues(item: ShelfItem): FormValues {
  return {
    title: item.title,
    category: item.category,
    year: item.year ? String(item.year) : '',
    aka: item.aka.join('、'),
    creators: item.creators.join('、'),
    cast: item.cast.join('、'),
    press: item.press ?? '',
    length: item.length ? String(item.length) : '',
    genres: item.genres.join('、'),
    tags: item.tags.join('、'),
    source: item.source ?? '',
  };
}

/** Prefill values from a picked search result. */
export function valuesFromDetails(details: SourceDetails): FormValues {
  return {
    title: details.title ?? '',
    category: details.category ?? 'anime',
    year: details.year ? String(details.year) : '',
    aka: (details.aka ?? []).join('、'),
    creators: (details.creators ?? []).join('、'),
    cast: (details.cast ?? []).join('、'),
    press: details.press ?? '',
    length: details.length ? String(details.length) : '',
    genres: (details.genres ?? []).join('、'),
    tags: '',
    source: details.source ?? '',
  };
}

const DETAIL_FIELDS = ['title', 'category', 'year', 'aka', 'creators', 'cast', 'press', 'length', 'genres', 'source'] as const;

/** The detail fields the form changed (tags travel as their own op). */
export function changedDetails(item: ShelfItem, fields: FormFields): DetailsPatch {
  const patch: Record<string, unknown> = {};
  for (const key of DETAIL_FIELDS) {
    if (JSON.stringify(item[key]) !== JSON.stringify(fields[key])) patch[key] = fields[key];
  }
  return patch as DetailsPatch;
}

export const newItemId = (now = Date.now()) => `m${now.toString(36)}`;
export const coverPath = (id: string) => `media/shelf/${id}.webp`;
