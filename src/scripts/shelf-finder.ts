import { proxyOrigin, warmProxy } from '../lib/shelf/route';
// The search dialog behind 添加: Douban (through the Worker) and Bangumi
// side by side. Picking a result fetches its details and opens the add form
// prefilled, cover included.

import type { ShelfApp } from './shelf-app';
import type { ShelfEditor } from './shelf-editor';
import type { ShelfForm } from './shelf-form';
import type { Category, SourceHit } from '../lib/shelf/types';
import { PROXIED_IMAGE_HOSTS, PROXY_BASE } from '../lib/shelf/config';
import { doubanCat, fetchDetails, fromDoubanUrl, searchBangumi, searchDouban } from '../lib/shelf/sources';
import { valuesFromDetails } from '../lib/shelf/form';
import { sectionById } from '../lib/shelf/catalog';

export const BLOCKED_NOTE = '豆瓣暂时无法搜索，可粘贴豆瓣链接或手动添加';

/** Image URL that will load in an <img>: Douban needs the proxy (Referer check). */
function thumb(url: string | null): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    if (PROXY_BASE && /doubanio\.com$/.test(host) && PROXIED_IMAGE_HOSTS.test(host)) {
      return `${proxyOrigin()}/image?url=${encodeURIComponent(url)}`;
    }
  } catch {
    return null;
  }
  return url;
}

export function mountFinder(app: ShelfApp, editor: ShelfEditor, form: ShelfForm): void {
  const dialog = document.querySelector<HTMLDialogElement>('[data-finder]')!;
  const searchForm = dialog.querySelector<HTMLFormElement>('[data-finder-form]')!;
  const query = dialog.querySelector<HTMLInputElement>('[data-finder-query]')!;
  const category = dialog.querySelector<HTMLSelectElement>('[data-finder-category]')!;
  const results = dialog.querySelector<HTMLElement>('[data-finder-results]')!;
  const pasteForm = dialog.querySelector<HTMLFormElement>('[data-finder-paste]')!;
  const pasteInput = dialog.querySelector<HTMLInputElement>('[data-finder-url]')!;

  let searchJob = 0;
  let hits = new Map<string, SourceHit>();

  const note = (text: string, className = 'shelf-finder__note') => {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  };

  const open = () => {
    if (!editor.isEditing()) return;
    warmProxy();
    const params = new URLSearchParams(location.search);
    const tab = params.get('shelf');
    category.value = tab && tab !== 'all' ? tab : 'anime';
    if (!dialog.open) dialog.showModal();
    query.focus();
    query.select();
  };
  const close = () => {
    searchJob += 1;
    dialog.close();
  };

  document.addEventListener('shelf:add-requested', (event) => {
    event.preventDefault();
    open();
  });
  dialog.querySelector('[data-finder-close]')!.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.querySelector('[data-finder-manual]')!.addEventListener('click', () => {
    const values = { category: category.value, title: query.value.trim() };
    close();
    form.add({ values });
  });

  const renderHit = (hit: SourceHit) => {
    const owned = app.items().some((item) => item.id === hit.id);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shelf-finder__hit';
    button.dataset.hit = hit.id;
    const cover = document.createElement('span');
    cover.className = 'shelf-finder__cover';
    const src = thumb(hit.cover);
    if (src) {
      const img = document.createElement('img');
      // The Worker only answers requests that carry the site's Origin.
      if (PROXY_BASE && src.startsWith(proxyOrigin())) img.crossOrigin = 'anonymous';
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove());
      cover.append(img);
    }
    const text = document.createElement('span');
    text.className = 'shelf-finder__text';
    const title = document.createElement('strong');
    title.textContent = hit.title;
    const meta = document.createElement('span');
    meta.className = 'shelf-finder__meta';
    meta.textContent = [sectionById(hit.kind).label, hit.year, hit.subtitle].filter(Boolean).join('  ·  ');
    text.append(title, meta);
    const badge = document.createElement('span');
    badge.className = `shelf-finder__badge shelf-finder__badge--${hit.source}`;
    badge.textContent = owned ? '已在书架' : hit.source === 'douban' ? '豆瓣' : 'Bangumi';
    if (owned) button.classList.add('is-owned');
    button.append(cover, text, badge);
    return button;
  };

  const renderGroup = (label: string, list: SourceHit[] | 'blocked' | Error) => {
    const group = document.createElement('section');
    group.className = 'shelf-finder__group';
    const head = document.createElement('h3');
    head.textContent = label;
    group.append(head);
    if (list === 'blocked') group.append(note(BLOCKED_NOTE, 'shelf-finder__note shelf-finder__note--warn'));
    else if (list instanceof Error) group.append(note(`搜索失败：${list.message}`, 'shelf-finder__note shelf-finder__note--warn'));
    else if (!list.length) group.append(note('没有找到。'));
    else for (const hit of list) group.append(renderHit(hit));
    return group;
  };

  searchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const q = query.value.trim();
    if (!q) return;
    const job = ++searchJob;
    const kind = category.value as Category;
    hits = new Map();
    const sources = [
      { label: '豆瓣', request: searchDouban(q, doubanCat(kind)) },
      { label: 'Bangumi', request: searchBangumi(q, kind) },
    ];
    if (kind === 'anime' || kind === 'game') sources.reverse();
    results.replaceChildren();
    for (const { label, request } of sources) {
      const pending = note(label + ' 搜索中……', 'shelf-finder__note shelf-finder__note--busy');
      results.append(pending);
      void request.catch((err: Error) => err).then(list => {
        if (job !== searchJob) return;
        if (Array.isArray(list)) for (const hit of list) hits.set(hit.id, hit);
        pending.replaceWith(renderGroup(label, list));
      });
    }
  });

  const pick = async (hit: SourceHit, button?: HTMLElement) => {
    if (app.items().some((item) => item.id === hit.id)) {
      close();
      app.openDetail(hit.id);
      return;
    }
    if (hit.title.trim()) {
      close();
      form.add({
        id: hit.id,
        values: {
          title: hit.title,
          category: hit.kind,
          year: hit.year ? String(hit.year) : '',
          source: hit.url,
        },
        coverUrl: hit.cover,
        previewCoverUrl: thumb(hit.cover),
        details: fetchDetails(hit),
      });
      return;
    }
    button?.classList.add('is-loading');
    const job = ++searchJob;
    const details = await fetchDetails(hit);
    if (job !== searchJob) return;
    button?.classList.remove('is-loading');
    close();
    const values = valuesFromDetails(details);
    if (!values.title?.trim()) values.title = hit.title;
    if (!values.source) values.source = hit.url;
    form.add({ id: hit.id, values, coverUrl: details.coverUrl, previewCoverUrl: thumb(details.coverUrl) });
  };

  results.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-hit]');
    const hit = button && hits.get(button.dataset.hit!);
    if (hit) void pick(hit, button);
  });

  pasteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const parsed = fromDoubanUrl(pasteInput.value);
    if (!parsed) {
      results.replaceChildren(note('这不是豆瓣条目链接，例如 https://movie.douban.com/subject/1291546/', 'shelf-finder__note shelf-finder__note--warn'));
      return;
    }
    const url = parsed.cat === 'game' ? `https://www.douban.com/game/${parsed.id}/` : `https://${parsed.cat}.douban.com/subject/${parsed.id}/`;
    const kind: Category = parsed.cat === 'book' ? 'book' : parsed.cat === 'game' ? 'game' : (category.value as Category);
    results.replaceChildren(note('读取中……', 'shelf-finder__note shelf-finder__note--busy'));
    await pick({ source: 'douban', id: `db${parsed.id}`, title: '', subtitle: null, year: null, cover: null, kind, url });
    pasteInput.value = '';
  });
}
