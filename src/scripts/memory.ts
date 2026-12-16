import { editFiles, attachTo, fileList, fileCount, localNotes, fileChanges } from './memory-files';
import { filePath } from '../lib/memory-files';
import { matchesMemory, change, parseTags, parts, type Memory } from '../lib/memory';
import { type GitHubStore, AuthError } from '../lib/shelf/github';
import { authorize, logOut, preview, resume } from '../lib/editor-access';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const view = byId('mem-view');
const query = byId<HTMLInputElement>('query');
query.addEventListener('input', render);
const status = byId('mem-status');
const dialog = byId<HTMLDialogElement>('mem-dialog');
const form = byId<HTMLFormElement>('mem-form');
const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
let unlocked = false;
const key = 'memory-preview-v1';
let items: Memory[] = JSON.parse(byId('mem-data').textContent || '[]');
if (preview) {
  try { items = JSON.parse(localStorage.getItem(key) || 'null') ?? items; } catch {}
  status.textContent = '本地预览';
}
let store: GitHubStore<Memory> | undefined;
let selected: Memory | undefined;
let action: 'new' | 'edit' | 'delete' = 'new';
let busy = false;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function header(item: Memory) {
  const row = node('div','mem-title');
  row.append(node('h2','',item.title));
  for (const tag of item.tags) row.append(node('span','mem-tag',tag));
  if (item.attachments?.length) row.append(fileCount(item.attachments));
  return row;
}

function art(index: number) {
  const el = node('span','mem-art');
  el.setAttribute('aria-hidden','true');
  const shapes = [
    '<path d="M29 80L115 64L178 80L137 108L66 106Z" fill="#8ccbe9"/><path d="M29 80L89 93L137 108L66 106Z" fill="#d8f8ff"/><path d="M89 93L112 43L141 85Z" fill="#eefcff"/><path d="M112 43L114 89L141 85Z" fill="#a4d6ff"/><path d="M89 93L178 80L137 108Z" fill="#6397c8"/><path d="M29 80L89 93L99 71Z" fill="#5284ac"/>',
    '<path d="M16 68L98 78L55 17L128 64L173 36L151 78L111 87L79 113Z" fill="#c5ccff"/><path d="M55 17L113 91L128 64Z" fill="#f4faff"/><path d="M16 68L113 91L79 113Z" fill="#96aaea"/><path d="M79 113L98 83L113 91Z" fill="#6383c5"/><path d="M113 91L173 36L151 78Z" fill="#dbe7ff"/><path d="M151 78L173 36L192 53L170 49Z" fill="#98afe2"/>',
    '<path d="M22 75L65 43L118 42L158 67L191 35L181 70L193 100L158 77L87 104Z" fill="#96dace"/><path d="M22 75L89 76L65 43Z" fill="#efffff"/><path d="M65 43L118 42L89 76Z" fill="#b5fbef"/><path d="M89 76L158 67L118 42Z" fill="#79b5c3"/><path d="M89 76L87 104L158 77L158 67Z" fill="#548fa4"/><path d="M22 75L87 104L89 76Z" fill="#88c6d7"/><path d="M158 67L191 35L181 70Z" fill="#cefff9"/><path d="M92 76L130 105L117 77Z" fill="#c6fff6"/>'
  ];
  // The SVG contains only static artwork, never journal text.
  el.innerHTML = '<svg viewBox="0 0 210 140"><g fill="currentColor"><path d="M15 94l11 4-7 6zm40 21l18 1-8 4zm111-95l9-7-2 12zM37 46l-9-17 16 9zm132 70 27-8-16 12z"/><path opacity=".4" d="M18 121h124l-41 2zm65 6h100l-67 2zm-6 6h52l-27 1z"/></g>' + shapes[index % 3] + '</svg>';
  const echo = el.querySelector('svg')!.cloneNode(true) as SVGElement;
  echo.classList.add('echo');
  el.append(echo);
  return el;
}

function memoryDate(item: Memory) {
  const time = node('time','mem-date');
  time.dateTime = item.date;
  time.append(node('b','',item.date.slice(8)),item.date.slice(0,7).replace('-', ' . '));
  return time;
}

// Keep the illustrated corners at a fixed size on long entries.
const pageSize = new ResizeObserver(entries => {
  for (const {target,contentRect} of entries)
    target.classList.toggle('long', contentRect.height > contentRect.width * .82);
});

function render() {
  pageSize.disconnect();
  const id = location.hash.slice(1);
  const list = [...items].sort((a,b) => b.date.localeCompare(a.date));
  byId('mem-search').hidden = !!id;
  view.replaceChildren();
  const current = list.find(m => m.id === id);
  document.title = (current ? current.title + ' · ' : '') + '记忆 Memory | Shiyao Chen';
  if (id) {
    const back = node('a','mem-back','←  全部记忆');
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
    rail.append(memoryDate(current),art(index));
    const prose = node('div','prose');
    const body = node('div','mem-body');
    for (const paragraph of current.body.split(/\r?\n\s*\r?\n/)) {
      const p = node('p');
      for (const part of parts(paragraph)) {
        if (!part.href) {
          p.append(part.text.replace(/^[ \t]+(?=[，。！；？、])/,'\u2060'));
          continue;
        }
        const a = node('a','',part.text);
        a.href = part.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        p.append(a);
      }
      body.append(p);
    }
    prose.append(body);
    if (current.attachments?.length) prose.append(fileList(current.attachments));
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
    pageSize.observe(page);
  } else {
    const term = query.value.trim();
    let count = 0;
    list.forEach((item,i) => {
      if (term && !matchesMemory(item, term)) return;
      count++;
      const card = node('a','mem-card');
      card.href = '#' + item.id;
      const time = memoryDate(item);
      const copy = node('div','mem-copy');
      copy.append(header(item),node('p','',item.body.replace(/\s+/g,' ').slice(0,320)));
      card.append(time,copy,art(i));
      const row = node('div', 'mem-row');
      row.dataset.tone = String(i % 3);
      const remove = node('button', 'mem-remove');
      remove.setAttribute('aria-label', '删除记忆：' + item.title);
      remove.title = '删除记忆';
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>';
      remove.onclick = () => open('delete',item);
      row.append(card,remove);
      view.append(row);
    });
    byId('mem-count').textContent = (term ? '找到 ' : '共 ') + count + ' 条';
    if (!count) view.append(node('p','mem-empty',term ? '没有匹配的记忆，换个关键词试试。' : '还没有留下记忆。'));
  }
}

async function open(kind: typeof action, entry?: Memory) {
  selected = entry;
  action = kind;
  form.reset();
  editFiles(entry?.attachments);
  byId('mem-error').textContent = '';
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
  input('tags').value = entry?.tags.join('，') ?? '';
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
      date: input('date').value, tags: parseTags(input('tags').value), body: input('body').value.trim()
    };
    if (next && (!next.title || !next.body)) throw new Error('请输入标题和正文。');
    if (next) attachTo(next);
    const files = fileChanges(selected,next);
    if (preview) {
      const updated = change(items,selected,next);
      await localNotes(updated,files.removed);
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
view.addEventListener('click', event => {
  if ((event.target as Element).closest('.mem-card')) listPosition = window.scrollY;
});
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, location.hash ? 0 : listPosition);
});
if (preview) {
  byId('file-help').textContent = '最多 3 个，合计 5 MB。预览文件仅保存在当前浏览器。';
  localNotes().then(saved => { if (saved) items = saved; })
    .catch(() => { status.textContent = '当前浏览器不支持本地保存'; }).finally(render);
} else render();
