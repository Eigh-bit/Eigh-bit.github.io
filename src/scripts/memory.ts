import { growLeaf, memoryTree, water, STAR, topic, node } from './memory-tree';
import { editFiles, attachTo, fileList, fileCount, localNotes, fileChanges } from './memory-files';
import { filePath } from '../lib/memory-files';
import { matchesMemory, change, parseTags, parts, type Memory } from '../lib/memory';
import { type GitHubStore, AuthError } from '../lib/shelf/github';
import { authorize, logOut, preview, resume } from '../lib/editor-access';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const view = byId('mem-view');
const refreshTree = memoryTree(view);
water();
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
  status.textContent = '仅保存在本机';
}
let store: GitHubStore<Memory> | undefined;
let selected: Memory | undefined;
let action: 'new' | 'edit' | 'delete' = 'new';
let busy = false;

function header(item: Memory) {
  const row = node('div','mem-title');
  row.append(node('h2','',item.title));
  for (const tag of item.tags) row.append(node('span','mem-tag',tag));
  if (item.attachments?.length) row.append(fileCount(item.attachments));
  return row;
}

let category = '';
const expanded = new Set<string>();

function filters(list: Memory[]) {
  const group = byId('mem-filters');
  const counts = new Map<string, number>();
  for (const entry of list) {
    const key = topic(entry);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (!counts.has(category)) category = '';
  group.replaceChildren();
  for (const [key,count] of [['',list.length] as const, ...counts]) {
    const button = node('button');
    button.append(node('span','',key || '全部'),node('small','',String(count)));
    button.setAttribute('aria-label',(key||'全部')+'，'+count+' 条');
    if(key.length>8)button.title=key;
    button.setAttribute('aria-pressed',String(category === key));
    button.onclick = () => {
      category = key;
      for (const b of group.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b === button));
      renderRows(list);
    };
    group.append(button);
  }
}

function memoryDate(item: Memory) {
  const time = node('time','mem-date');
  time.dateTime = item.date;
  time.append(node('b','',item.date.slice(8)),item.date.slice(0,7).replace('-', '.'));
  return time;
}

function content(entry: Memory, compact = false) {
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
  toggle.onclick = () => reveal(!expanded.has(item.id));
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
    if (category && topic(item) !== category) return;
    if (term && !matchesMemory(item,term)) return;
    fragment.append(leaf(item,i));
    count++;
  });
  const countText = (term ? '找到 ' : '共 ') + count + ' 条';
  byId('mem-count').textContent = countText;
  if (!count) fragment.append(node('p','mem-empty',term ? '没有匹配的记忆，换个关键词试试。' : '还没有留下记忆。'));
  view.replaceChildren(fragment);
  refreshTree(items,!!term || !!category);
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
  } else {
    filters(list);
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
  input('tags').value = entry?.tags.filter(t => t !== STAR).join('，') ?? '';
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
      date: input('date').value, tags: parseTags(input('tags').value), body: input('body').value.trim()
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
    if(action==='new'){category='';query.value='';listPosition=0;}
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
  if ((event.target as Element).closest('.mem-full')) listPosition = window.scrollY;
});
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, location.hash ? 0 : listPosition);
});
if (preview) {
  byId('file-help').textContent = '仅保存在当前浏览器，不会发布。最多 3 个附件，合计 5 MB。';
  localNotes().then(saved => { if (saved) items = saved; })
    .catch(() => { status.textContent = '当前浏览器不支持本地保存'; }).finally(render);
} else render();
