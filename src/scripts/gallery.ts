import { categories, layoutWeights, photoRows, mosaic, showcase, type Category, type Photo, type Tile } from '../lib/gallery';
import { convert, fileName, localGallery, type Upload } from '../lib/gallery-storage';
import { authorize, logOut, preview, resume } from '../lib/editor-access';
import { AuthError, type GitHubStore } from '../lib/shelf/github';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const root = get('gallery');
const stage = get('g-mosaic');
const grid = get('g-grid');
const status = get('g-status');
const light = get<HTMLDialogElement>('g-light');
const dialog = get<HTMLDialogElement>('g-dialog');
const form = get<HTMLFormElement>('g-form');
const field = (key: string) => form.elements.namedItem(key) as HTMLInputElement;
const move = get<HTMLSelectElement>('g-move');
const mobile = matchMedia('(max-width: 640px)');
const small = matchMedia('(max-width: 960px)');
let photos: Photo[] = JSON.parse(get('gallery-data').textContent || '[]');
let urls: Record<string,string> = {};
let category = '全部';
let viewing: Photo[] = [];
let position = 0;
let managing = false;
let unlocked = false;
let client: GitHubStore<Photo> | undefined;
const selected = new Set<string>();
const filtered = () => photos.filter(p => category === '全部' || category === p.category || (category === '精选' && p.featured));
let group: Photo[] = [];
let weights: number[] = [];

function source(photo: Photo, thumb = true) {
  const name = fileName(photo.id,thumb);
  return urls[name] || urls[fileName(photo.id)] || root.dataset.base + name;
}
function show(delta: number) {
  position = (position + delta + viewing.length) % viewing.length;
  const photo = viewing[position];
  const full = get<HTMLImageElement>('g-full');
  full.src = source(photo,false);
  full.alt = photo.category + ' ' + (position+1);
  get('g-caption').textContent = photo.category + '　' + (position+1) + ' / ' + viewing.length;
}
get('g-prev').onclick = () => show(-1);
get('g-next').onclick = () => show(1);
get('g-close').onclick = () => light.close();
light.onclick = e => { if (e.target === light) light.close(); };
light.onkeydown = e => {
  if (e.key === 'ArrowRight') show(1);
  if (e.key === 'ArrowLeft') show(-1);
};
let touch = 0;
light.ontouchstart = e => { touch = e.touches[0].clientX; };
light.ontouchend = e => {
  const dx = e.changedTouches[0].clientX-touch;
  if (Math.abs(dx)>55) show(dx < 0 ? 1 : -1);
};

function button(list: Photo[], i: number, hero: boolean) {
  const item = list[i];
  const el = document.createElement('button');
  const image = new Image();
  image.alt = item.category + ' · ' + (i+1);
  if (!hero) image.loading = 'lazy';
  image.decoding = 'async';
  image.src = source(item, !hero || list.length > 3);
  if (hero && list.length <= 3) image.onerror = () => { image.onerror = null; image.src = source(item); };
  el.append(image);
  if (!hero && item.featured) {
    el.className = 'g-star';
    image.alt += ' · 精选';
  }
  if (!hero && managing) {
    el.dataset.id = item.id;
    el.setAttribute('aria-pressed',String(selected.has(item.id)));
    el.onclick = () => {
      if (selected.has(item.id)) selected.delete(item.id); else selected.add(item.id);
      updateSelection();
    };
  } else {
    el.onclick = () => { viewing = list; position = i; show(0); light.showModal(); };
  }
  return el;
}

function reshuffle() {
  group = showcase(photos,group);
  weights = layoutWeights(group.length);
  drawStage();
}
get('g-shuffle').onclick = reshuffle;
get('g-layout').onclick = () => {
  weights = layoutWeights(group.length);
  drawStage();
};

function drawStage() {
  const list = group;
  get<HTMLButtonElement>('g-shuffle').disabled = get<HTMLButtonElement>('g-layout').disabled = list.length < 2;
  if (!list.length) {
    const add = document.createElement('button');
    add.className = 'g-empty';
    add.textContent = photos.length ? '☆　选择精选照片' : '＋　导入第一组图片';
    add.onclick = () => {
      if (!photos.length) return requestAction('import');
      category = '全部';
      field('include').checked = false;
      if (!managing) void requestAction('manage');
      else drawLibrary();
    };
    stage.replaceChildren(add);
    return;
  }
  const target = mobile.matches ? 1.14 : small.matches ? 2.05 : 2.85;
  function build(t: Tile): HTMLElement {
    if ('index' in t) return button(list,t.index,true);
    const box = document.createElement('div');
    const f = t.share;
    const tracks = f+'fr '+(1-f)+'fr';
    if (t.across) box.style.gridTemplateColumns = tracks;
    else box.style.gridTemplateRows = tracks;
    box.append(build(t.a),build(t.b));
    return box;
  }
  stage.replaceChildren(build(mosaic(list.map(p=>p.width/p.height),target,weights)));
}
mobile.addEventListener('change',drawStage);
small.addEventListener('change',drawStage);

function updateSelection() {
  get('g-selected').textContent = '已选 ' + selected.size;
  grid.querySelectorAll<HTMLButtonElement>('button[data-id]').forEach(btn=>{
    btn.setAttribute('aria-pressed',String(selected.has(btn.dataset.id!)));
  });
  get('g-all').textContent = selected.size && selected.size === filtered().length ? '取消全选' : '全选';
  get<HTMLButtonElement>('g-delete').disabled = move.disabled = !selected.size;
  const picked = photos.filter(p=>selected.has(p.id));
  get<HTMLButtonElement>('g-pin').disabled = !picked.some(p=>!p.featured);
  get<HTMLButtonElement>('g-unpin').disabled = !picked.some(p=>p.featured);
}
function arrange(list = filtered()) {
  const density = Number(getComputedStyle(grid).getPropertyValue('--cols'));
  const rows = photoRows(list,density);
  let index = 0;
  const lines = rows.map((row,i) => {
    const line = document.createElement('div');
    line.className = 'g-line';
    let sum = 0;
    for (const photo of row) {
      const ratio = photo.width/photo.height;
      sum += ratio;
      const cell = button(list,index++,false);
      cell.style.aspectRatio = photo.width+' / '+photo.height;
      cell.style.flex = ratio+' 1 0px';
      line.append(cell);
    }
    if (i === rows.length-1 && sum < density*.83) {
      const spacer = document.createElement('span');
      spacer.style.flex = (density-sum)+' 1 0px';
      line.append(spacer);
    }
    return line;
  });
  grid.replaceChildren(...lines);
  if (!list.length) grid.textContent = '暂无图片';
}
mobile.addEventListener('change',()=>arrange());
small.addEventListener('change',()=>arrange());

function drawLibrary() {
  const list = filtered();
  get('g-total').textContent = String(list.length).padStart(2,'0');
  get('g-edit').textContent = managing ? '完成' : '管理';
  get('g-lock').hidden = !unlocked;
  get('g-manage').hidden = !managing;
  root.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach(el=>el.setAttribute('aria-pressed',String(category === el.dataset.cat)));
  arrange(list);
  updateSelection();
}
root.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach(el=>el.onclick = () => {
  category = el.dataset.cat!;
  selected.clear();
  drawLibrary();
});
function columns(n: string) {
  grid.dataset.size = n;
  root.querySelectorAll<HTMLButtonElement>('[data-cols]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.cols === n)));
}
root.querySelectorAll<HTMLButtonElement>('[data-cols]').forEach(el=>el.onclick = () => { columns(el.dataset.cols!); arrange(); });
get('g-all').onclick = () => {
  const list = filtered();
  if (selected.size === list.length) selected.clear(); else list.forEach(p => selected.add(p.id));
  updateSelection();
};
get('g-lock').onclick = () => {
  logOut();
  unlocked = managing = false;
  client = undefined;
  selected.clear();
  status.textContent = '已锁定';
  drawLibrary();
};

const actions = {import:'批量导入',manage:'管理图片',pin:'加入精选',unpin:'取消精选',move:'移动分类',delete:'删除图片'};
type Action = keyof typeof actions;
let action: Action = 'import';
let busy = false;
let destination: Category;
let objectUrls: string[] = [];
function release() {
  objectUrls.forEach(url=>URL.revokeObjectURL(url));
  objectUrls = [];
  get('g-thumbs').replaceChildren();
}
field('images').onchange = () => {
  release();
  const files = Array.from(field('images').files || []);
  for (const file of files.slice(0,10)) {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    objectUrls.push(img.src);
    get('g-thumbs').append(img);
  }
  get('g-help').textContent = '已选 ' + files.length + ' 张，按文件选择顺序导入。';
};
async function requestAction(kind: Action) {
  action = kind;
  if (!unlocked && (client = resume<Photo>('gallery'))) {
    unlocked = true;
    get('g-lock').hidden = false;
  }
  if (unlocked && kind === 'manage') {
    managing = !managing;
    selected.clear();
    drawLibrary();
    return;
  }
  release();
  form.reset();
  for (const [name,visible] of [['g-auth',!unlocked],['g-files',unlocked && action==='import']] as const) {
    const group = get<HTMLFieldSetElement>(name);
    group.disabled = group.hidden = !visible;
  }
  field('category').value = category === '全部' || category === '精选' ? categories[0] : category;
  field('include').checked = category === '精选' || !photos.length;
  get('g-action').textContent = unlocked ? actions[action] : '解锁编辑';
  get('g-help').textContent = !unlocked ? '请输入编辑密码。登录后这台设备 30 天内无需再输。' :
    kind === 'import' ? '支持 JPG、PNG、WebP 和 AVIF。大图最长边 2560 像素。' :
    kind === 'unpin' ? '将所选照片移出精选，仍保留在图片库。' :
    kind === 'pin' ? '将所选 ' + selected.size + ' 张图片加入精选，拼图将随机展示其中最多 9 张。' :
    kind === 'move' ? '将所选 ' + selected.size + ' 张图片移至「' + destination + '」。' :
    '确认从图库和拼图中删除所选 ' + selected.size + ' 张图片？';
  get('g-confirm').textContent = !unlocked ? '解锁' : preview ? '确认并保存到本机' : '确认并公开发布';
  get('g-error').textContent = '';
  if (!dialog.open) dialog.showModal();
}
get('g-edit').onclick = () => requestAction('manage');
get('g-import').onclick = () => requestAction('import');
get('g-pin').onclick = () => requestAction('pin');
get('g-unpin').onclick = () => requestAction('unpin');
get('g-delete').onclick = () => requestAction('delete');
move.onchange = () => {
  if (!move.value) return;
  destination = move.value as Category;
  move.value = '';
  requestAction('move');
};
get('g-cancel').onclick = () => dialog.close();
dialog.oncancel = e => { if (busy) e.preventDefault(); };
dialog.onclose = () => { release(); form.reset(); };

async function save() {
  const additions: Photo[] = [];
  const uploads: Upload[] = [];
  const remove: string[] = [];
  if (action === 'import') {
    const files = Array.from(field('images').files || []);
    if (!files.length) throw new Error('请选择图片。');
    for (const [i,file] of files.entries()) {
      get('g-error').textContent = '处理图片 ' + (i+1) + ' / ' + files.length;
      const result = await convert(file,field('category').value as Category);
      additions.push({...result.photo,featured:field('include').checked});
      uploads.push(...result.files);
    }
  }
  get('g-error').textContent = preview ? '保存中…' : '正在提交到 GitHub，请勿关闭页面…';
  const latest = await client?.read();
  const current = latest?.items ?? photos;
  if (latest && action !== 'import' && JSON.stringify(current)!==JSON.stringify(photos))
    throw new Error('图库已在其他地方更新，请刷新后再操作。');
  const next = [...additions];
  for (const photo of current) {
    const chosen = selected.has(photo.id);
    if (chosen && action === 'delete') {
      if (!/^[a-z0-9-]+$/i.test(photo.id)) throw new Error('图片编号不正确。');
      remove.push('public/'+fileName(photo.id),'public/'+fileName(photo.id,true));
    } else if (chosen && action === 'move') next.push({...photo,category:destination});
    else if (chosen && (action === 'pin' || action === 'unpin')) next.push({...photo,featured:action==='pin'});
    else next.push(photo);
  }
  if (preview) {
    const updated = {...urls};
    for (const file of uploads) updated[file.path.slice(7)] = 'data:image/webp;base64,' + file.base64;
    for (const path of remove) delete updated[path.slice(7)];
    await localGallery({photos:next,urls:updated});
    urls = updated;
  } else if (client && latest) {
    await client.commit(next,uploads,'Update gallery: '+action,latest.head,remove);
    for (const file of uploads) urls[file.path.slice(7)] = 'data:image/webp;base64,' + file.base64;
  } else throw new Error('请重新解锁。');
  photos = next;
  if (action === 'import') category = '全部';
  if (action === 'move') category = destination;
  selected.clear();
  status.textContent = preview ? '已保存到本机' : '已提交，等待发布';
  reshuffle();
  drawLibrary();
}
form.onsubmit = async e => {
  e.preventDefault();
  if (busy) return;
  busy = form.inert = true;
  try {
    if (!unlocked) {
      get('g-error').textContent = '正在解锁…';
      client = await authorize<Photo>('gallery',field('pin').value);
      unlocked = true;
      get('g-lock').hidden = false;
      if (action === 'manage') dialog.close();
      await requestAction(action);
    } else {
      await save();
      dialog.close();
    }
  } catch (error) {
    if (error instanceof AuthError) {
      logOut();
      unlocked = managing = false;
      client = undefined;
      get('g-lock').hidden = true;
    }
    get('g-error').textContent = error instanceof AuthError ? '登录已过期，请关闭后重新输入密码。' :
      error instanceof Error ? error.message : '操作失败，请重试。';
  } finally { busy = form.inert = false; }
};

async function start() {
  if (preview) {
    status.textContent = '本地预览';
    const saved = await localGallery().catch(()=>undefined);
    if (saved) { photos = saved.photos; urls = saved.urls; }
    else urls = JSON.parse(get('gallery-examples').textContent || '{}');
  }
  columns('6');
  reshuffle();
  drawLibrary();
}
void start();
