import { growLeaf, memoryTree, water, STAR, shorten, node } from './memory-tree';
import { editFiles, attachTo, fileList, fileCount, localNotes, fileChanges } from './memory-files';
import { filePath } from '../lib/memory-files';
import { matchesMemory, change, parts, type Memory } from '../lib/memory';
import { type GitHubStore, AuthError } from '../lib/shelf/github';
import { authorize, logOut, preview, resume } from '../lib/editor-access';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const view = byId('mem-view');
const refreshTree = memoryTree(view);
water();
const query = byId<HTMLInputElement>('query');
const status = byId('mem-status');
const dialog = byId<HTMLDialogElement>('mem-dialog');
const form = byId<HTMLFormElement>('mem-form');
const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
let unlocked = false;
const key = 'memory-preview-v1';
let items: Memory[] = JSON.parse(byId('mem-data').textContent || '[]');
if (preview) {
  try { items = JSON.parse(localStorage.getItem(key) || 'null') ?? items; } catch {}
  status.textContent = '仅保存在本机';
}
let store: GitHubStore<Memory> | undefined;
let selected: Memory | undefined;
let action: 'new' | 'edit' | 'delete' = 'new';
let busy = false;

function header(item: Memory) {
  const row = node('div','mem-title');
  row.append(node('h2','',item.title));
  if (item.attachments?.length) row.append(fileCount(item.attachments));
  return row;
}

const expanded = new Set<string>();

function memoryDate(item: Memory) {
  const time = node('time','mem-date');
  time.dateTime = item.date;
  time.append(node('b','',item.date.slice(8)),item.date.slice(0,7).replace('-', '.'));
  return time;
}

function content(entry: Memory) {
  const body = node('div','mem-body');
  for (const paragraph of entry.body.split(/\r?\n\s*\r?\n/)) {
    const p = node('p');
    for (const part of parts(paragraph)) {
      if (!part.href) {
        p.append(part.text.replace(/^[ \t]+(?=[，。！；？、])/,'\u2060'));
        continue;
      }
      const host = new URL(part.href).hostname;
      const label = host === 'pan.quark.cn' ? '打开网盘' : host;
      const solo=paragraph.trim()===part.text;
      const link = node('a','',solo?label+' ↗':part.text);
      link.setAttribute('aria-label',label+' '+part.href);
      link.title = part.href;
      link.href = part.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      p.append(link);
      if(solo)p.append(node('span','address',part.text));
    }
    body.append(p);
  }
  if (entry.attachments?.length) body.append(fileList(entry.attachments));
  return body;
}

function leaf(item: Memory, index: number) {
  const row = node('article','mem-row');
  row.dataset.tone = String(index % 6);
  const starred = item.tags.includes(STAR);
  row.classList.toggle('starred',starred);
  const heading = node('h2');
  const toggle = node('button','mem-card');
  heading.append(toggle);

  const fold = node('div','mem-fold');
  fold.id = 'fold-' + index;
  toggle.setAttribute('aria-controls',fold.id);
  row.append(heading,fold);
  growLeaf(row,item.id);

  function reveal(show: boolean) {
    row.classList.toggle('expanded',show);
    fold.inert = !show;
    toggle.setAttribute('aria-expanded',String(show));
    if (show) expanded.add(item.id);
    else expanded.delete(item.id);
  }
  reveal(expanded.has(item.id));
  toggle.onclick = () => { reveal(!expanded.has(item.id)); pulse(row); };
  row.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&expanded.has(item.id)){reveal(false);toggle.focus({preventScroll:true});}
  });
  return row;
}

function renderRows(list: Memory[]) {
  const term = query.value.trim();
  let count = 0;
  const fragment = document.createDocumentFragment();
  list.forEach((item,i) => {
    if (term && !matchesMemory(item,term)) return;
    fragment.append(leaf(item,i));
    count++;
  });
  const countText = (term ? '找到 ' : '共 ') + count + ' 条';
  byId('mem-count').textContent = countText;
  if (!count) fragment.append(node('p','mem-empty',term ? '没有匹配的记忆，换个关键词试试。' : '还没有留下记忆。'));
  view.replaceChildren(fragment);
  refreshTree(items,!!term);
  decorateResults(term);
}

function render() {
  const id = location.hash.slice(1);
  const list = [...items].sort((a,b) => b.date.localeCompare(a.date));
  byId('mem-search').hidden = !!id;
  if (id) { view.replaceChildren(); refreshTree(items); }
  const current = list.find(m => m.id === id);
  document.title = (current ? current.title + ' · ' : '') + '记忆 Memory | Shiyao Chen';
  if (id) {
    const back = node('a','mem-back','←  返回列表');
    back.href = '#';
    view.append(back);
    if (!current) { view.append(node('p','mem-empty','这条记忆已移走。')); return; }
    const article = node('article','mem-detail');
    const bar = node('div','mem-bar');

    for (const kind of ['edit','delete'] as const) {
      const btn = node('button','',kind === 'edit' ? '编辑' : '删除');
      btn.onclick = () => open(kind,current);
      bar.append(btn);
    }
    const index = list.indexOf(current);
    bar.prepend(back);
    const title = header(current);
    title.querySelector('h2')?.replaceWith(node('h1','',current.title));
    const page = node('section','leaf');
    const rail = node('aside','folio');
    rail.append(memoryDate(current));
    const prose = node('div','prose');
    prose.append(content(current));
    prose.append(node('div','endmark','✦'));
    page.append(rail,prose);
    article.append(bar,title,page);
    if (list.length > 1) {
      const nav = node('nav','turn');
      nav.setAttribute('aria-label','切换记忆');
      for (const step of [-1,1]) {
        const adjacent = list[index + step];
        if (!adjacent) continue;
        const link = node('a',step > 0 ? 'older' : 'newer');
        link.href = '#' + adjacent.id;
        link.append(node('small','',step > 0 ? '下一篇  →' : '←  上一篇'),node('span','',adjacent.title));
        nav.append(link);
      }
      article.append(nav);
    }
    view.append(article);
    decorateDetail(article);
  } else {
    renderRows(list);
  }
}

async function open(kind: typeof action, entry?: Memory) {
  selected = entry;
  action = kind;
  form.reset();
  editFiles(entry?.attachments);
  byId('mem-error').textContent = '';
  if (!unlocked && (store = resume<Memory>('memory'))) {
    unlocked = true;
    byId('lock').hidden = false;
  }
  const auth = !unlocked;
  for (const [name,visible] of [['mem-auth',auth],['mem-fields',!auth && kind !== 'delete']] as const) {
    const group = byId<HTMLFieldSetElement>(name);
    group.hidden = group.disabled = !visible;
  }
  byId('mem-help').textContent = '请输入编辑密码。登录后这台设备 30 天内无需再输。';
  byId('mem-action').textContent = auth ? '解锁编辑' : kind === 'delete' ? '删除「' + entry?.title + '」？' : kind === 'edit' ? '编辑记忆' : '写记忆';
  byId('confirm').textContent = auth ? '解锁' : kind === 'delete' ? '确认删除' : preview ? '保存到本机' : '保存并公开发布';
  const now = new Date();
  input('date').value = entry?.date ?? new Date(now.getTime() - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  input('heading').value = entry?.title ?? '';
  input('body').value = entry?.body ?? '';
  input('star').checked = entry?.tags.includes(STAR) ?? false;
  dialog.showModal();
}

form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  form.inert = true;
  byId('mem-error').textContent = '处理中…';
  try {
    if (!unlocked) {
      store = await authorize<Memory>('memory', input('pin').value);
      unlocked = true;
      byId('lock').hidden = false;
      dialog.close();
      await open(action, selected);
      return;
    }
    const next = action === 'delete' ? undefined : {
      id: selected?.id ?? crypto.randomUUID(), title: input('heading').value.trim(),
      date: input('date').value, tags: selected?.tags.filter(tag => tag !== STAR) ?? [], body: input('body').value.trim()
    };
    if (next && (!next.title || !next.body)) throw new Error('请输入标题和正文。');
    if (next && input('star').checked && !next.tags.includes(STAR)) next.tags.push(STAR);
    if (next) attachTo(next);
    const files = fileChanges(selected,next);
    if (preview) {
      const updated = change(items,selected,next);
      try { await localNotes(updated,files.removed); }
      catch { throw new Error('浏览器无法保存，请检查此页面的本地存储权限及剩余空间。'); }
      items = updated;
    } else if (store) {
      const latest = await store.read();
      const updated = change(latest.items,selected,next);
      await store.commit(updated,await files.uploads(),'Update memory journal',latest.head,
        files.removed.map(id => 'public/' + filePath(id)));
      items = updated;
      status.textContent = '已提交，等待发布';
    }
    files.remember();
    dialog.close();
    if (selected && !next) expanded.delete(selected.id);
    if(action==='new'){query.value='';listPosition=0;}
    location.hash = next?.id ?? '';
    render();
  } catch (error) {
    if (error instanceof AuthError) {
      logOut();
      unlocked = false;
      store = undefined;
      byId('lock').hidden = true;
    }
    byId('mem-error').textContent = error instanceof AuthError ? '登录已过期，请关闭后重新输入密码。' :
      error instanceof Error ? error.message : '保存失败，请重试。';
  } finally {
    busy = false;
    form.inert = false;
  }
};
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.onclose = () => { input('pin').value = ''; if (!dialog.open) editFiles(); };
byId('dismiss').onclick = () => dialog.close();
byId('write').onclick = () => open('new');
byId('lock').onclick = () => { logOut(); unlocked = false; store = undefined; byId('lock').hidden = true; status.textContent = '已锁定'; };
let listPosition = 0;
const reduce = matchMedia('(prefers-reduced-motion:reduce)');
const svgNS = 'http://www.w3.org/2000/svg';
const normalized = (value: string) => value.normalize('NFKC').toLowerCase();
function hits(text: string) {
  const terms = normalized(query.value).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const s = normalized(text),
    all: [number, number][] = [];
  for (const term of terms) {
    let pos = 0;
    while ((pos = s.indexOf(term, pos)) >= 0) {
      all.push([pos, pos + term.length]);
      pos += term.length;
    }
  }
  const result: [number, number][] = [];
  for (const pair of all.sort((a, b) => a[0] - b[0])) {
    const prev = result.at(-1);
    if (prev && prev[1] >= pair[0]) prev[1] = Math.max(pair[1], prev[1]);
    else result.push(pair);
  }
  return result;
}
function highlight(element: Element | null) {
  if (!element) return;
  const txt = element.textContent || '',
    ranges = hits(txt);
  if (!ranges.length) return;
  const svg = element.namespaceURI === svgNS;
  let cursor = 0;
  element.replaceChildren();
  for (const [a, b] of ranges) {
    const tag = svg ? document.createElementNS(svgNS, 'tspan') : node('mark');
    if (svg) tag.setAttribute('fill', '#ffdf90');
    tag.textContent = txt.slice(a, b);
    element.append(txt.slice(cursor, a), tag);
    cursor = b;
  }
  element.append(txt.slice(cursor));
}
function decorateResults(term: string) {
  byId('mem-search').classList.toggle('searching', !!term);
  if (!term) return;
  for (const row of view.querySelectorAll<HTMLElement>('.mem-row')) {
    const note = items.find((d) => d.id === row.dataset.key);
    if (!note) continue;
    let file = note.attachments?.find((a) => hits(a.name).length);
    const sample = file?.name || (!hits(note.title).length && hits(note.body).length ? note.body : '');
    for (const svg of row.querySelectorAll('.inscription')) {
      const rest = svg.querySelector('.rest')!,
        title = rest.querySelector('text')!,
        phone = svg.classList.contains('small');
      if (sample) {
        const txt = sample.replace(/\s+/g, ' ').trim(),
          start = hits(txt)[0]?.[0] || 0;
        const offset = Math.max(0, start - (phone ? 4 : 9));
        const line = shorten(
          (file ? '附件 · ' : '') + (offset ? '…' : '') + txt.slice(offset),
          phone ? 16 : 30,
        );
        const detail = document.createElementNS(svgNS, 'text');
        for (const key of ['x', 'font-family', 'font-weight'])
          detail.setAttribute(key, title.getAttribute(key)!);
        const center = +title.getAttribute('y')! - (phone ? 15 : 14);
        title.setAttribute('y', String(center - (phone ? 8 : 5)));
        title.setAttribute('font-size', String(phone ? 41 : 35));
        detail.setAttribute('y', String(center + (phone ? 45 : 36)));
        detail.setAttribute('font-size', String(phone ? 31 : 23));
        detail.setAttribute('fill', '#c9dfd6');
        detail.classList.add('excerpt');
        detail.textContent = line;
        rest.querySelectorAll(':scope > :not(:first-child)').forEach((el) => el.remove());
        rest.append(detail);
        highlight(detail);
        row.querySelector('.mem-card')?.setAttribute('aria-description', sample.slice(offset, offset + 100));
      }
      highlight(title);
      highlight(svg.querySelector('.awake text'));
      svg.querySelectorAll(':scope > text').forEach(highlight);
    }
  }
}
function decorateDetail(el: HTMLElement) {
  if (!query.value.trim()) return;
  el.querySelectorAll('.mem-title h1,.downloads button span,.mem-body p a,.address').forEach(highlight);
  for (const para of el.querySelectorAll('.mem-body p')) {
    for (const child of [...para.childNodes]) {
      if (child.nodeType !== 3 || !hits(child.textContent || '').length) continue;
      const span = node('span', '', child.textContent || '');
      highlight(span);
      child.replaceWith(span);
    }
  }
}
function pulse(row: Element) {
  if (reduce.matches) return;
  const light = row.querySelector('.halo');
  light?.animate([{ scale: 1 }, { scale: 1.32, opacity: 1, offset: 0.36 }, { scale: 1 }], {
    duration: 480,
    easing: 'ease-out',
  });
}
let lastOpened = '',
  wasKeyboard = false;
history.scrollRestoration = 'manual';
query.addEventListener('input', (e) => {
  if (!(e as InputEvent).isComposing) render();
});
query.addEventListener('compositionend', () => render());
byId('mem-search').addEventListener('click', (e) => {
  if (e.target === byId('mem-search')) query.focus();
});
view.addEventListener('click', (e) => {
  const more = (e.target as Element).closest('.mem-full');
  if (more) {
    listPosition = window.scrollY;
    lastOpened = more.closest<HTMLElement>('.mem-row')!.dataset.key || '';
    wasKeyboard = !e.detail;
  }
});
function step(direction: number) {
  const a = view.querySelector<HTMLAnchorElement>(direction > 0 ? '.turn .older' : '.turn .newer');
  if (a) location.hash = a.hash;
}
document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || dialog.open) return;
  if (e.key === 'Escape' && location.hash) {
    e.preventDefault();
    location.hash = '';
    return;
  }
  if (location.hash) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    }
    return;
  }
  if (e.key === '/' && e.target !== query) {
    e.preventDefault();
    query.focus();
    query.select();
    return;
  }
  if (e.key === 'Escape' && e.target === query) {
    e.preventDefault();
    if (query.value) {
      query.value = '';
      render();
    } else query.blur();
    return;
  }
  if (e.key === 'Enter' && e.target === query) {
    const row = view.querySelector('.mem-row'),
      btn = row?.querySelector<HTMLButtonElement>('.mem-card');
    if (!row || !btn) return;
    e.preventDefault();
    query.blur();
    btn.focus({ preventScroll: true });
    if (!row.classList.contains('expanded')) btn.click();
    row.scrollIntoView({ block: 'nearest', behavior: reduce.matches ? 'instant' : 'smooth' });
    return;
  }
  if ((e.target as Element).closest('.mem-card') && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
    e.preventDefault();
    const row = (e.target as Element).closest('.mem-row')!;
    const next = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
    next?.querySelector<HTMLButtonElement>('.mem-card')?.focus();
  }
});
let finger: Touch | null = null;
view.addEventListener(
  'touchstart',
  (e) => {
    finger =
      location.hash && e.touches.length === 1 && !(e.target as Element).closest('button,a')
        ? e.touches[0]
        : null;
  },
  { passive: true },
);
view.addEventListener(
  'touchend',
  (e) => {
    if (!finger || !location.hash) return;
    const x = finger.clientX,
      dx = e.changedTouches[0].clientX - x,
      dy = e.changedTouches[0].clientY - finger.clientY;
    finger = null;
    if (
      x > 30 &&
      x < innerWidth - 30 &&
      Math.abs(dx) > 86 &&
      Math.abs(dy) < 38 &&
      !getSelection()?.toString()
    )
      step(dx < 0 ? 1 : -1);
  },
  { passive: true },
);
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo({ top: location.hash ? 0 : listPosition, behavior: 'instant' });
  if (!location.hash) {
    const row = [...view.querySelectorAll<HTMLElement>('.mem-row')].find((a) => a.dataset.key === lastOpened);
    if (row) {
      if (wasKeyboard)
        (
          row.querySelector<HTMLElement>('.mem-full:last-child') ||
          row.querySelector<HTMLButtonElement>('.mem-card')
        )?.focus({ preventScroll: true });
      pulse(row);
    }
  } else if (wasKeyboard) {
    const title = view.querySelector<HTMLElement>('.mem-title h1');
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
  }
});

if (preview) {
  byId('file-help').textContent = '仅保存在当前浏览器，不会发布。最多 3 个附件，合计 5 MB。';
  localNotes()
    .then((saved) => {
      if (saved) items = saved;
    })
    .catch(() => {
      status.textContent = '当前浏览器不支持本地保存';
    })
    .finally(render);
} else render();
