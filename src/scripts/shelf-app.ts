// The bookshelf page: tabs, filters, search, pages, the detail dialog.
// Everything is drawn from the item list, so edits (and the owner's fresh
// copy loaded at login) show immediately via replace().

import type { CoverIndex, ShelfItem } from '../lib/shelf/types';
import type { Op } from '../lib/shelf/ops';
import { applyOps } from '../lib/shelf/ops';
import { inState, orderGames, platform, platforms, ratio, statsFor } from '../lib/shelf/arcade';
import { sections } from '../lib/shelf/catalog';
import steam from '../data/steam.json';
import { steamLine, type SteamRecord, renderDetail, renderDetailInfo, renderItem, searchText, tabCounts, thumbSrc } from '../lib/shelf/render';

export interface SteamSnapshot {
  items: Record<string,SteamRecord>;
  recent: (SteamRecord & {name:string})[];
  date: string;
}

export interface ShelfApp {
  items(): ShelfItem[];
  /** Swap in a new list and redraw, keeping tab, page and filters. */
  replace(items: ShelfItem[], nextCovers?: CoverIndex, clearLocal?: boolean, nextSteam?: SteamSnapshot): void;
  /** Apply an edit locally and redraw. */
  apply(op: Op): void;
  openDetail(id: string): void;
  /** The work open in the detail dialog, if any. */
  detailId(): string | null;
  setEditing(on: boolean): void;
  /** Called after the detail has been drawn, to add edit controls. */
  onDetail(handler: (item: ShelfItem, info: HTMLElement) => void): void;
  /** Override a cover with a local URL until the deploy serves the file. */
  setLocalCover(id: string, url: string): void;
}

interface View {
  tab: string;
  state: string;
  tag: string;
  query: string;
  page: number;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function mountShelf(root: HTMLElement, initial: ShelfItem[], opts: { base: string; covers?: CoverIndex }): ShelfApp {
  let covers = opts.covers ?? {};
  let items = initial;
  let editing = false;
  const localCovers = new Map<string, string>();
  const detailHandlers: ((item: ShelfItem, info: HTMLElement) => void)[] = [];

  const cabinet = root.querySelector<HTMLElement>('.shelf-cabinet')!;
  // The entrance rise is over: release its compositing hint (bookshelf.css).
  const settle = (event: AnimationEvent) => {
    if (event.target !== cabinet) return;
    cabinet.classList.add('is-settled');
    cabinet.removeEventListener('animationend', settle);
    cabinet.removeEventListener('animationcancel', settle);
  };
  cabinet.addEventListener('animationend', settle);
  cabinet.addEventListener('animationcancel', settle);
  let records: Record<string, SteamRecord> = steam.items;
  const activity = document.createElement('details');
  activity.className = 'shelf-steam';
  activity.hidden = true;
  const summary = document.createElement('summary');
  const updateActivity = (snapshot: SteamSnapshot) => {
    records = snapshot.items;
    summary.textContent = 'Steam 近期游玩 · ' + snapshot.date;
    activity.replaceChildren(summary, ...snapshot.recent.map(game => steamLine(document, game, game.name)));
  };
  updateActivity(steam);
  cabinet.append(activity);
  const planks = root.querySelector<HTMLElement>('[data-planks]')!;
  const tabList = root.querySelector<HTMLElement>('[role="tablist"]')!;
  const glow = root.querySelector<HTMLElement>('.shelf-tabs__glow')!;
  const pagesList = root.querySelector<HTMLOListElement>('[data-pages]')!;
  const pager = root.querySelector<HTMLElement>('[data-pager]')!;
  const steps = [...root.querySelectorAll<HTMLButtonElement>('[data-step]')];
  const empty = root.querySelector<HTMLElement>('[data-empty]')!;
  const search = root.querySelector<HTMLInputElement>('[data-search]')!;
  const tagFilter = root.querySelector<HTMLSelectElement>('[data-tag-filter]')!;
  const dialog = document.querySelector<HTMLDialogElement>('[data-detail]')!;
  const detailBody = dialog.querySelector<HTMLElement>('[data-detail-body]')!;

  const params = new URLSearchParams(location.search);
  const page = root.closest<HTMLElement>('.shelf-page')!;
  const stats = page.querySelector<HTMLElement>('.shelf-masthead__stat')!;
  const tools = root.querySelector<HTMLElement>('[data-arc-filters]')!;
  const genre = root.querySelector<HTMLSelectElement>('[data-genre]')!;
  const award = root.querySelector<HTMLSelectElement>('[data-award]')!;
  const order = root.querySelector<HTMLSelectElement>('[data-order]')!;
  const rooms = [...root.querySelectorAll<HTMLButtonElement>('[data-room]')];
  const states = [...root.querySelectorAll<HTMLButtonElement>('[data-state-filter]')];
  let games = params.get('shelf') === 'game';
  if (games) {
    award.value = params.get('award') || '';
    order.value = params.get('order') || 'recent';
    if (!order.value) order.value = 'recent';
  }
  let initialGenre = games ? params.get('genre') : null;
  const view: View = {
    tab: games ? params.get('platform') || 'all' : params.get('shelf') || 'all',
    state: states.find(s=>s.dataset.stateFilter===params.get('state'))?.dataset.stateFilter || 'done',
    tag: params.get('tag') ?? '',
    query: '',
    page: Math.max(0, Number(params.get('page') ?? 1) - 1) || 0,
  };

  // Elements per item, rebuilt when the item changes.
  const nodes = new Map<string, { item: ShelfItem; node: HTMLButtonElement }>();
  const withCover = (item: ShelfItem) => (localCovers.has(item.id) ? { ...item, cover: localCovers.get(item.id)! } : item);
  const nodeFor = (item: ShelfItem) => {
    const cached = nodes.get(item.id);
    if (cached && cached.item === item) return cached;
    const entry = { item, node: renderItem(document, withCover(item), opts.base, covers, records[item.id]) };
    nodes.set(item.id, entry);
    return entry;
  };

  let tabs: HTMLButtonElement[] = [];

  const eligible = (item: ShelfItem) => inState(item, games, view.state);
  const drawTabs = () => {
    page.classList.toggle('is-arcade', games);
    for (const button of rooms) button.setAttribute('aria-pressed', String((button.dataset.room === 'arcade') === games));
    const labels = games ? ['玩过','正在玩','想玩'] : ['已阅','在读','想要'];
    states.forEach((button,i) => {
      button.textContent = labels[i];
      button.setAttribute('aria-pressed', String(button.dataset.stateFilter === view.state));
    });
    stats.title = games ? '已记录的游玩时长及 Steam 成就统计' : '';
    stats.replaceChildren(...statsFor(items,records,games).map(([value,label])=>{
      const span = document.createElement('span');
      const number = document.createElement('strong');
      number.textContent = value;
      span.append(number,label);
      return span;
    }));
    tools.hidden = !games;
    award.hidden = view.state === 'wish';
    award.closest('label')!.hidden = award.hidden;
    if (award.hidden) award.value = '';
    search.placeholder = games ? '游戏或开发商' : '作品或作者';
    const pool = items.filter(eligible);
    const counts = tabCounts(pool);
    if (games) {
      const chosen = initialGenre || genre.value;
      initialGenre = null;
      const genres = [...new Set(pool.flatMap(g=>g.genres))].sort((a,b)=>a.localeCompare(b,'zh'));
      genre.replaceChildren(new Option('全部类型',''), ...genres.map(g=>new Option(g,g)));
      genre.value = genres.includes(chosen) ? chosen : '';
    }
    const categories = games ? Object.entries(platforms).map(([id,label])=>({
      id,label,title:id,count:pool.filter(g=>platform(g,records[g.id])===id).length
    })) : sections.filter(section=>section.id!=='game' && counts[section.id]>0)
      .map(section=>({...section,count:counts[section.id]}));
    const defs = [
      { id: 'all', label: '全部', title: 'Everything', count: counts.all },
      ...categories,
    ];
    if (!defs.some((def) => def.id === view.tab)) view.tab = 'all';
    tabs = defs.map((def) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'shelf-tab';
      tab.id = `shelf-tab-${def.id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'shelf-cabinet');
      tab.dataset.tab = def.id;
      tab.dataset.title = def.title;
      const label = document.createElement('span');
      label.className = 'shelf-tab__label';
      label.textContent = def.label;
      const count = document.createElement('span');
      count.className = 'shelf-tab__count';
      count.textContent = String(def.count);
      tab.append(label, count);
      const selected = def.id === view.tab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      return tab;
    });
    tabList.replaceChildren(...tabs, glow);
    const active = tabs.find((tab) => tab.dataset.tab === view.tab)!;
    cabinet.setAttribute('aria-labelledby', active.id);
    root.querySelector('[data-heading-label]')!.textContent = active.querySelector('.shelf-tab__label')!.textContent;
    root.querySelector('[data-heading-title]')!.textContent = active.dataset.title ?? '';
    placeGlow();
  };

  const optionsMenu = root.querySelector<HTMLDetailsElement>('.shelf-options')!;
  const menuLabel = optionsMenu.querySelector<HTMLElement>('summary span')!;
  const updateMenu = () => {
    const active = !!(genre.value || award.value || order.value !== 'recent');
    menuLabel.textContent = games ? '筛选排序' : view.tag || '全部标签';
    optionsMenu.classList.toggle('has-filter', !!view.tag || (games && active));
  };
  document.addEventListener('pointerdown', event => {
    if (!optionsMenu.contains(event.target as Node)) optionsMenu.open = false;
  });
  optionsMenu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    optionsMenu.open = false;
    optionsMenu.querySelector('summary')!.focus();
  });
  optionsMenu.addEventListener('focusout', event => {
    if (event.relatedTarget && !optionsMenu.contains(event.relatedTarget as Node)) optionsMenu.open = false;
  });

  const drawTagFilter = () => {
    const counts = new Map<string, number>();
    for (const item of items.filter(eligible)) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    if (view.tag && !counts.has(view.tag)) view.tag = '';
    const options = [new Option('全部标签', '')];
    for (const [tag, count] of [...counts].sort((a, b) => b[1] - a[1])) {
      const option = new Option(`# ${tag}  ${count}`, tag);
      option.dataset.count = String(count);
      options.push(option);
    }
    tagFilter.replaceChildren(...options);
    tagFilter.value = view.tag;
    tagFilter.closest<HTMLElement>('.shelf-tagfilter')!.hidden = counts.size === 0;
    optionsMenu.hidden = !games && !counts.size;
    updateMenu();
  };

  const placeGlow = () => {
    const active = tabs.find((tab) => tab.dataset.tab === view.tab);
    if (!active) return;
    glow.style.setProperty('--x', `${active.offsetLeft}px`);
    glow.style.setProperty('--w', `${active.offsetWidth}px`);
  };

  /** Works per view: three planks of however many columns fit. */
  const perPage = () => getComputedStyle(planks).gridTemplateColumns.split(' ').length * 3;

  const matching = () => {
    const matches = items.filter(item => eligible(item)
      && (view.tab === 'all' || view.tab === (games ? platform(item,records[item.id]) : item.category))
      && (!view.tag || item.tags.includes(view.tag))
      && (!view.query || searchText(item).includes(view.query))
      && (!games || ((!genre.value || item.genres.includes(genre.value))
        && (award.value !== 'perfect' || ratio(records[item.id]) === 1)
        && (award.value !== 'cleared' || item.cleared))));
    return games ? orderGames(matches,records,order.value) : matches;
  };

  let shown: HTMLButtonElement[] = [];
  let renderId = 0;

  const renderPager = (count: number) => {
    const total = Math.max(1, Math.ceil(count / perPage()));
    const at = view.page;
    const wanted = new Set([0, total - 1, at - 1, at, at + 1]);
    if (at <= 2) [1, 2, 3].forEach((page) => wanted.add(page));
    if (at >= total - 3) [total - 2, total - 3, total - 4].forEach((page) => wanted.add(page));
    const list = [...wanted].filter((page) => page >= 0 && page < total).sort((a, b) => a - b);
    pagesList.replaceChildren();
    list.forEach((page, index) => {
      if (index > 0 && page - list[index - 1] > 1) {
        const gap = document.createElement('li');
        gap.className = 'shelf-pager__gap';
        gap.textContent = '·  ·  ·';
        pagesList.append(gap);
      }
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'shelf-pager__page';
      button.dataset.page = String(page);
      button.textContent = String(page + 1).padStart(2, '0');
      button.setAttribute('aria-label', `第 ${page + 1} 页，共 ${total} 页`);
      if (page === at) button.setAttribute('aria-current', 'page');
      li.append(button);
      pagesList.append(li);
    });
    steps[0].disabled = at === 0;
    steps[1].disabled = at >= total - 1;
    pager.hidden = total <= 1;
  };

  const syncUrl = () => {
    const url = new URL(location.href);
    const set = (key: string, value: string | null) => (value ? url.searchParams.set(key, value) : url.searchParams.delete(key));
    set('shelf', games ? 'game' : view.tab === 'all' ? null : view.tab);
    set('state',view.state === 'done' ? null : view.state);
    set('platform',games && view.tab !== 'all' ? view.tab : null);
    set('genre',games ? genre.value : null);
    set('award',games ? award.value : null);
    set('order',games && order.value !== 'recent' ? order.value : null);
    set('page', view.page === 0 ? null : String(view.page + 1));
    set('tag', view.tag || null);
    history.replaceState(history.state, '', url);
  };

  /**
   * Turning a page is moving through water: going on, the works we leave
   * drift up and away and the new ones rise into place from below; going
   * back, the reverse.
   *
   * Only opacity and position move: the compositor runs those off the main
   * thread. A blur on each of thirty works re-painted every frame and
   * dropped the page change to about 25 fps.
   */
  const animateOut = (direction: number) => {
    if (reduced() || shown.length === 0) return Promise.resolve();
    return Promise.all(shown.map((node, index) => node.animate([
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: `0 ${-26 * direction}px` },
    ], { duration: 260, delay: index * 6, easing: 'cubic-bezier(.4, 0, .8, .4)', fill: 'forwards' }).finished));
  };

  const animateIn = (direction: number) => {
    if (reduced()) return;
    const columns = perPage() / 3;
    shown.forEach((node, index) => {
      node.animate([
        { opacity: 0, translate: `0 ${34 * direction}px` },
        { opacity: 1, translate: '0 0' },
      ], {
        duration: 760,
        delay: Math.floor(index / columns) * 70 + (index % columns) * 26,
        easing: 'cubic-bezier(.2, .8, .25, 1)',
        fill: 'backwards',
      });
    });
  };

  // Fetch the neighbouring pages' covers while the reader looks at this one.
  const prefetched = new Set<string>();
  let prefetchTimer = 0;
  const prefetchAround = (list: ShelfItem[], size: number) => {
    clearTimeout(prefetchTimer);
    prefetchTimer = window.setTimeout(() => {
      const near = [...list.slice((view.page + 1) * size, (view.page + 2) * size), ...list.slice(Math.max(0, view.page - 1) * size, view.page * size)];
      for (const item of near) {
        const cover = withCover(item).cover;
        if (!cover || /^(data|blob):/.test(cover)) continue;
        const src = thumbSrc(cover, opts.base, covers);
        if (prefetched.has(src)) continue;
        prefetched.add(src);
        new Image().src = src;
      }
    }, 600);
  };

  const render = async ({ direction = 1, animate = true, switching = false } = {}) => {
    const id = ++renderId;
    for (const node of shown) node.getAnimations().forEach(a=>a.cancel());
    const fade = switching && !reduced();
    activity.hidden = !games || activity.childElementCount < 2 || view.state === 'wish' || !['all','steam'].includes(view.tab);
    const list = matching();
    const size = perPage();
    const total = Math.max(1, Math.ceil(list.length / size));
    view.page = Math.min(view.page, total - 1);
    if (animate && !switching) {
      try { await animateOut(direction); } catch { /* A newer request cancelled the outgoing cards. */ }
      if (id !== renderId) return;
    }
    const next = list.slice(view.page * size, view.page * size + size).map((item) => nodeFor(item).node);
    // Clear the outgoing fill while buttons are still connected. Detached
    // buttons can report no animations, then regain opacity: 0 on reuse.
    for (const node of shown) node.getAnimations().forEach((animation) => animation.cancel());
    // Overlap both sets of covers on the same stationary planks.
    if (fade && shown.length) {
      const previous = document.createElement('div');
      previous.className = 'shelf-outgoing';
      previous.inert = true;
      previous.append(...shown);
      planks.replaceChildren(previous, ...next, empty);
      const out = previous.animate([{opacity:1},{opacity:0,translate: (-8*direction)+'px 0'}],
        {duration:280,easing:'ease-in-out',fill:'forwards'});
      out.onfinish = () => previous.remove();
    } else planks.replaceChildren(...next, empty);
    shown = next;
    for (const node of shown) node.classList.toggle('is-held', dialog.open && node.dataset.id === openId);
    empty.hidden = shown.length > 0;
    if (!shown.length) {
      empty.textContent = view.query || view.tag || (games && (genre.value || award.value)) ? '没有找到符合条件的作品。' : '这一层还空着。';
    }
    renderPager(list.length);
    syncUrl();
    if (fade) {
      const frames = [{opacity:0,translate:(8*direction)+'px 0'},{opacity:1,translate:'0 0'}];
      for (const node of shown) node.animate(frames,{duration:320,easing:'ease-out'});
      for (const el of [stats,tabList,cabinet.querySelector('.shelf-cabinet__tools')!]) {
        el.animate([{opacity:.5},{opacity:1}],{duration:250,easing:'ease-out'});
      }
    } else if (animate && !switching) animateIn(direction);
    prefetchAround(list, size);
  };

  const selectTab = (tab: HTMLButtonElement, focus = false) => {
    if (tab.dataset.tab === view.tab) return;
    const from = tabs.findIndex((entry) => entry.dataset.tab === view.tab);
    const to = tabs.indexOf(tab);
    view.tab = tab.dataset.tab!;
    view.page = 0;
    for (const entry of tabs) {
      const selected = entry === tab;
      entry.setAttribute('aria-selected', String(selected));
      entry.tabIndex = selected ? 0 : -1;
    }
    if (focus) tab.focus();
    cabinet.setAttribute('aria-labelledby', tab.id);
    placeGlow();
    root.querySelector('[data-heading-label]')!.textContent = tab.querySelector('.shelf-tab__label')!.textContent;
    root.querySelector('[data-heading-title]')!.textContent = tab.dataset.title ?? '';
    if (!reduced()) {
      root.querySelector('.shelf-cabinet__title')!.animate(
        [{ opacity: 0, translate: '0 10px', filter: 'blur(4px)' }, { opacity: 1, translate: '0 0', filter: 'blur(0)' }],
        { duration: 560, easing: 'cubic-bezier(.2, .8, .25, 1)' },
      );
    }
    render({ direction: to >= from ? 1 : -1 });
  };

  const turn = (page: number) => {
    if (page === view.page) return;
    const direction = page > view.page ? 1 : -1;
    view.page = page;
    render({ direction });
  };

  tabList.addEventListener('click', (event) => {
    const tab = (event.target as Element).closest<HTMLButtonElement>('[data-tab]');
    if (tab) selectTab(tab);
  });

  tabList.addEventListener('keydown', (event) => {
    const index = tabs.findIndex((tab) => tab.dataset.tab === view.tab);
    const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    selectTab(tabs[(next + tabs.length) % tabs.length], true);
  });

  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-state-filter]')) {
    button.addEventListener('click', () => {
      if (button.dataset.stateFilter === view.state) return;
      for (const other of root.querySelectorAll('[data-state-filter]')) other.setAttribute('aria-pressed', String(other === button));
      view.state = button.dataset.stateFilter!;
      drawTabs();
      drawTagFilter();
      tabList.parentElement!.scrollLeft = tabs.find(tab => tab.dataset.tab === view.tab)?.offsetLeft ?? 0;
      view.page = 0;
      render();
    });
  }

  const saved = new Map<boolean,{view:View;genre:string;award:string;order:string;search:string;scroll:number}>();
  for (const button of rooms) button.addEventListener('click', () => {
    const next = button.dataset.room === 'arcade';
    if (games === next) return;
    window.clearTimeout(typing);
    saved.set(games,{view:{...view,query:search.value.trim().toLowerCase()},genre:genre.value,
      award:award.value,order:order.value,search:search.value,scroll:tabList.parentElement!.scrollLeft});
    games = next;
    const prior = saved.get(games);
    Object.assign(view,prior?.view ?? {tab:'all',state:'done',query:'',tag:'',page:0});
    initialGenre = prior?.genre ?? '';
    genre.value = '';
    award.value = prior?.award ?? '';
    search.value = prior?.search ?? '';
    order.value = prior?.order ?? 'recent';
    optionsMenu.open = false;
    activity.open = false;
    drawTabs();
    drawTagFilter();
    tabList.parentElement!.scrollLeft = prior?.scroll ?? 0;
    render({direction:games ? 1 : -1, switching:true});
  });
  for (const filter of [genre,order,award]) filter.addEventListener('change',()=>{
    updateMenu();
    view.page = 0;
    render();
  });

  const picker = document.querySelector<HTMLDialogElement>('.tag-picker')!;
  const choices = picker.querySelector<HTMLElement>('.tag-picker__list')!;
  optionsMenu.querySelector('summary')!.addEventListener('click', event => {
    if (games) return;
    event.preventDefault();
    choices.replaceChildren(...Array.from(tagFilter.options, option => {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = option.value;
      button.textContent = option.value || '全部标签';
      button.setAttribute('aria-pressed', String(option.selected));
      if (option.value) {
        const count = document.createElement('small');
        count.textContent = option.dataset.count ?? '';
        button.append(count);
      }
      return button;
    }));
    picker.showModal();
    choices.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
  picker.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (button && choices.contains(button)) {
      tagFilter.value = button.value;
      picker.close();
      tagFilter.dispatchEvent(new Event('change'));
    } else if (event.target === picker) {
      const rect = picker.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) picker.close();
    }
  });

  tagFilter.addEventListener('change', () => {
    view.tag = tagFilter.value;
    updateMenu();
    optionsMenu.open = false;
    view.page = 0;
    render();
  });

  let typing = 0;
  search.addEventListener('input', () => {
    window.clearTimeout(typing);
    typing = window.setTimeout(() => {
      view.query = search.value.trim().toLowerCase();
      view.page = 0;
      render();
    }, 180);
  });

  pagesList.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-page]');
    if (button) turn(Number(button.dataset.page));
  });
  for (const step of steps) step.addEventListener('click', () => turn(view.page + Number(step.dataset.step)));

  // Arrow keys turn pages when nothing else wants them.
  document.addEventListener('keydown', (event) => {
    if (document.querySelector('dialog[open]') || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if ((event.target as Element).closest('input, textarea, select, [role="tablist"]')) return;
    if (event.key === 'ArrowRight' && !steps[1].disabled) turn(view.page + 1);
    if (event.key === 'ArrowLeft' && !steps[0].disabled) turn(view.page - 1);
  });

  // The number of columns changes with the window; keep pages whole.
  let lastSize = perPage();
  new ResizeObserver(() => {
    placeGlow();
    const size = perPage();
    if (size === lastSize) return;
    const first = view.page * lastSize;
    lastSize = size;
    view.page = Math.floor(first / size);
    render({ animate: false });
  }).observe(planks);

  // ---- detail dialog ----
  let openId: string | null = null;
  let openCover: string | null | undefined;
  let opener: HTMLElement | null = null;

  const drawDetail = () => {
    const item = items.find((entry) => entry.id === openId);
    if (!item) return;
    const shownItem = withCover(item);
    const allTags = editing ? [...new Set(items.flatMap((entry) => entry.tags))] : [];
    const ctx = { base: opts.base, editing, allTags, covers, steam: records[item.id] };
    const existingInfo = detailBody.dataset.id === item.id ? detailBody.querySelector<HTMLElement>('.shelf-detail__info') : null;
    if (existingInfo && openCover === shownItem.cover) {
      const scrollTop = existingInfo.scrollTop;
      const nextInfo = renderDetailInfo(document, shownItem, ctx);
      existingInfo.replaceWith(nextInfo);
      nextInfo.scrollTop = scrollTop;
      if (editing) for (const handler of detailHandlers) handler(item, nextInfo);
      return;
    }
    detailBody.dataset.id = item.id;
    openCover = shownItem.cover;
    renderDetail(document, detailBody, shownItem, ctx);
    const info = detailBody.querySelector<HTMLElement>('.shelf-detail__info')!;
    // Keep the already decoded thumbnail visible while the original downloads.
    const thumb = slot()?.querySelector('img');
    const placeholder = detailBody.querySelector<HTMLElement>('.shelf-item__ph');
    if (placeholder && thumb?.naturalWidth) placeholder.style.setProperty('--ph', `url(${JSON.stringify(thumb.currentSrc)})`);
    if (editing) for (const handler of detailHandlers) handler(item, info);
  };

  // Measure the visible jacket, including any hover lift. Only the detail
  // copy moves; its slot stays in the grid and keeps the page layout stable.
  const slot = () => openId ? nodes.get(openId)?.node : undefined;
  let flight: Animation | undefined;
  let landing: Animation | undefined;

  const moveCover = (returning: boolean, origin?: DOMRect) => {
    const cover = detailBody.querySelector<HTMLElement>('.shelf-detail__cover');
    if (!cover || reduced()) return;
    const current = cover.getBoundingClientRect();
    flight?.cancel();
    const dest = cover.getBoundingClientRect();
    const source = returning ? slot() : undefined;
    const target = source?.getBoundingClientRect() ?? origin;
    const visible = target && target.width && target.bottom > 0 && target.top < innerHeight;
    const place = (rect: DOMRect) =>
      `translate(${rect.left - dest.left}px,${rect.top - dest.top}px) scale(${rect.width / dest.width},${rect.height / dest.height})`;
    const home = visible ? { transform: place(target) } : { opacity: 0, transform: 'translateY(12px) scale(.96)' };
    const held = { transform: place(current), opacity: 1 };
    if (!returning) {
      flight = cover.animate([home, held], { duration: 640, easing: 'cubic-bezier(.18,.78,.22,1)' });
      return flight;
    }

    // Keep the real thumbnail painted underneath the jacket before releasing
    // the dialog. The two images trade places only in the last few pixels.
    const duration = visible ? 380 : 320;
    const easing = 'cubic-bezier(.26,.32,.22,1)';
    if (source && visible) {
      landing = source.animate([
        { visibility: 'visible', opacity: 0 },
        { visibility: 'visible', opacity: 0, offset: .76 },
        { visibility: 'visible', opacity: 1, offset: .90 },
        { visibility: 'visible', opacity: 1 },
      ], { duration, fill: 'both' });
    }
    flight = cover.animate(visible ? [
      { ...held, easing },
      { opacity: 1, offset: .82 },
      { ...home, opacity: 0 },
    ] : [held, home], { duration, fill: 'forwards' });
    return flight;
  };

  // The flight owns the outer rect. Turn all six faces around that stable rect.
  let drag: { id: number; x: number; start: number; cover: HTMLElement } | undefined;
  const resetTilt = () => {
    drag?.cover.classList.remove('is-turning');
    drag = undefined;
    dialog.style.removeProperty('--pitch');
    dialog.style.removeProperty('--yaw');
    dialog.style.removeProperty('--light');
  };

  detailBody.addEventListener('pointerdown', (event) => {
    const cover = (event.target as Element).closest<HTMLElement>('.shelf-detail__cover');
    if (!cover || event.button !== 0 || !event.isPrimary || reduced()) return;
    drag = { id: event.pointerId, x: event.clientX, start: parseFloat(dialog.style.getPropertyValue('--yaw')) || 0, cover };
    cover.classList.add('is-turning');
    cover.setPointerCapture(event.pointerId);
  });
  detailBody.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === drag?.id) resetTilt();
  });
  dialog.addEventListener('pointermove', (event) => {
    if (reduced() || dialog.classList.contains('is-closing')) return;
    if (drag ? event.pointerId !== drag.id : event.pointerType !== 'mouse') return;
    const cover = drag?.cover ?? (event.target as Element).closest('.shelf-detail__cover');
    if (!cover) return resetTilt();
    const box = cover.getBoundingClientRect();
    const relative = (n: number) => Math.max(-1, Math.min(1, 2 * n - 1));
    const x = relative((event.clientX - box.left) / box.width);
    const y = relative((event.clientY - box.top) / box.height);
    const angle = drag ? drag.start + 96 * (event.clientX - drag.x) / box.width : x * 10;
    dialog.style.setProperty('--pitch', `${-y * 6}deg`);
    dialog.style.setProperty('--yaw', `${Math.max(-71, Math.min(43, angle))}deg`);
    dialog.style.setProperty('--light', `${50 - x * 28}%`);
  });
  dialog.addEventListener('pointerleave', () => { if (!drag) resetTilt(); });


  const openDetail = (id: string) => {
    if (dialog.classList.contains('is-closing') || !items.some(item => item.id === id)) return;
    const opening = !dialog.open;
    if (id !== openId) slot()?.classList.remove('is-held');
    openId = id;
    const source = slot();
    const rect = source?.querySelector('.shelf-item__object')?.getBoundingClientRect();
    drawDetail();
    source?.classList.add('is-held');
    if (!opening) return;
    dialog.showModal();
    moveCover(false, rect);
  };

  planks.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('.shelf-item');
    if (!button) return;
    opener = button;
    openDetail(button.dataset.id!);
  });

  // Native focus restoration and a stationary pointer should not lift a
  // newly landed jacket. Keep the focus ring and resume on deliberate input.
  const resumeLift = () => planks.classList.remove('at-rest');
  planks.addEventListener('pointermove', event => {
    if (event.movementX || event.movementY) resumeLift();
  });
  planks.addEventListener('pointerdown', resumeLift);
  document.addEventListener('keydown', event => {
    if (!dialog.open && event.key === 'Tab') resumeLift();
  });

  const close = async () => {
    if (!dialog.open || dialog.classList.contains('is-closing')) return;
    dialog.classList.add('is-closing');
    resetTilt();
    const floating = detailBody.querySelector<HTMLElement>('.shelf-detail__float');
    if (floating && !reduced()) {
      const pose = getComputedStyle(floating).transform;
      floating.style.animation = 'none';
      floating.animate([{ transform: pose }, { transform: 'none' }], { duration: 285, easing: 'ease-out' });
    }
    const trip = moveCover(true);
    if (trip) await trip.finished.catch(() => {});
    planks.classList.add('at-rest');
    slot()?.classList.remove('is-held');
    landing?.cancel();
    landing = undefined;
    dialog.close();
    dialog.classList.remove('is-closing');
    flight?.cancel();
    flight = undefined;
  };

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    slot()?.classList.remove('is-held');
    openId = null;
    openCover = undefined;
    const node = opener?.dataset.id ? nodes.get(opener.dataset.id)?.node : null;
    (node?.isConnected ? node : null)?.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-close]') || !target.closest('.shelf-detail__info, .shelf-detail__cover')) close();
  });

  const redraw = () => {
    drawTabs();
    drawTagFilter();
    render({ animate: false });
    if (openId && dialog.open) {
      if (items.some((item) => item.id === openId)) drawDetail(); else close();
    }
  };

  drawTabs();
  drawTagFilter();
  document.fonts?.ready.then(placeGlow);
  render({ animate: false });

  return {
    items: () => items,
    replace(next, nextCovers, clearLocal, nextSteam) {
      if (nextSteam) {
        updateActivity(nextSteam);
        nodes.clear();
      }
      if (nextCovers || clearLocal) {
        if (nextCovers) covers = nextCovers;
        nodes.clear();
        localCovers.clear();
      }
      items = next;
      redraw();
    },
    apply(op) {
      items = applyOps(items, [op]);
      redraw();
    },
    openDetail,
    detailId: () => (dialog.open ? openId : null),
    setEditing(on) {
      editing = on;
      root.closest('.shelf-page')?.classList.toggle('is-editing', on);
      if (openId) drawDetail();
    },
    onDetail(handler) {
      detailHandlers.push(handler);
    },
    setLocalCover(id, url) {
      localCovers.set(id, url);
      nodes.delete(id);
      if (items.some((item) => item.id === id)) redraw();
    },
  };
}
