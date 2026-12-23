import { categories, compose, hang, libraryRows, showcase, type Category, type Hanging, type Photo } from '../lib/gallery';
import { convert, fileName, localGallery, type Upload } from '../lib/gallery-storage';
import { authorize, logOut, preview, resume } from '../lib/editor-access';
import { AuthError, type GitHubStore } from '../lib/shelf/github';
import { mountLight } from './gallery-light';
import { mountScene } from './gallery-scene';
import { calm, followPointer, label, makeTile, ornament, phone, ready, SETTLE, SOFT, wait, type Tile } from './gallery-tile';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const root = get('gallery');
const frame = get('g-frame');
const mosaic = get('g-mosaic');
const grid = get('g-grid');
const tabs = get('g-categories');
const status = get('g-status');
const shuffleButton = get<HTMLButtonElement>('g-shuffle');
const layoutButton = get<HTMLButtonElement>('g-layout');
const dialog = get<HTMLDialogElement>('g-dialog');
const form = get<HTMLFormElement>('g-form');
const field = (key: string) => form.elements.namedItem(key) as HTMLInputElement;
const move = get<HTMLSelectElement>('g-move');
let photos: Photo[] = JSON.parse(get('gallery-data').textContent || '[]');
let urls: Record<string,string> = {};
let category = '全部';
let managing = false;
let unlocked = false;
let client: GitHubStore<Photo> | undefined;
const selected = new Set<string>();
const inCategory = (photo: Photo, name: string) => name === '全部' || name === photo.category || (name === '精选' && photo.featured);
const filtered = () => photos.filter(p => inCategory(p,category));
const ratio = (photo: Photo) => photo.width/photo.height;

function source(photo: Photo, thumb = true) {
  const name = fileName(photo.id,thumb);
  return urls[name] || urls[fileName(photo.id)] || root.dataset.base + name;
}

// The big frame.
let group: Photo[] = [];
let pieces: Tile[] = [];
let hanging: Hanging | undefined;
let busyWall = false;
const wall = () => phone.matches
  ? {gap:5,shape:[.72,1.15] as [number,number],min:70}
  : {gap:7,shape:[2.1,2.75] as [number,number],min:118};
function wallWidth() {
  const style = getComputedStyle(frame);
  return frame.parentElement!.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
}

/** Thumbnails first; pieces hung larger than a thumbnail get the full file. */
async function sharpen(piece: Tile, photo: Photo, longest: number) {
  if (longest*devicePixelRatio < 720) return;
  const image = new Image();
  image.src = source(photo,false);
  if (await ready(image,30000) && piece.el.dataset.id === photo.id) piece.image.src = image.src;
}
/** `order[i]` is the photo (index in `group`) that piece i shows. */
function settle(next: Hanging, order: number[]) {
  hanging = next;
  frame.style.width = next.width < wallWidth()-1 ? `calc(${next.width}px + 2 * var(--mat))` : '';
  mosaic.style.height = next.height+'px';
  order.forEach((index,i)=>{
    const place = next.items.find(p=>p.index === index)!;
    Object.assign(pieces[i].el.style,{left:place.x+'px',top:place.y+'px',width:place.w+'px',height:place.h+'px'});
    void sharpen(pieces[i],group[index],Math.max(place.w,place.h));
  });
}
const largestFirst = (layout: Hanging) => [...layout.items].sort((a,b)=>b.w*b.h-a.w*a.h).map(p=>p.index);
const orderNow = () => pieces.map(piece=>group.findIndex(p=>p.id === piece.el.dataset.id));

function hangGroup() {
  shuffleButton.disabled = layoutButton.disabled = group.length < 2;
  frame.classList.toggle('is-empty',!group.length);
  busyWall = false;
  mosaic.classList.remove('is-gliding');
  if (!group.length) { hangNothing(); return; }
  const layout = compose(group.map(ratio),wallWidth(),wall());
  const order = largestFirst(layout);
  pieces = order.map(index=>{
    const piece = makeTile('piece');
    label(piece,group[index],source(group[index]));
    return piece;
  });
  mosaic.replaceChildren(...pieces.map(p=>p.el));
  settle(layout,order);
}
/** An empty frame holds cards that have not been turned yet. */
function hangNothing() {
  pieces = [];
  hanging = undefined;
  frame.style.width = mosaic.style.height = '';
  const cards = document.createElement('div');
  cards.className = 'g-deck';
  cards.setAttribute('aria-hidden','true');
  cards.append(...Array.from({length:5},()=>document.createElement('i')));
  const add = document.createElement('button');
  add.className = 'g-empty';
  add.textContent = photos.length ? '☆　选择精选照片' : '＋　导入第一组图片';
  add.onclick = () => {
    if (!photos.length) return void requestAction('import');
    category = '全部';
    field('include').checked = false;
    if (!managing) void requestAction('manage');
    else drawLibrary();
  };
  mosaic.replaceChildren(cards,add);
}
function spin(button: HTMLElement) {
  if (!calm.matches) button.querySelector('svg')!.animate(
    [{transform:'rotate(0) scale(1)'},{transform:'rotate(180deg) scale(1.15)',offset:.5},{transform:'rotate(360deg) scale(1)'}],
    {duration:640,easing:SETTLE},
  );
}
layoutButton.onclick = async () => {
  if (busyWall || !hanging) return;
  busyWall = true;
  spin(layoutButton);
  const mine = pieces;
  mosaic.classList.add('is-gliding');
  settle(compose(group.map(ratio),wallWidth(),wall(),hanging),orderNow());
  await wait(calm.matches ? 0 : 760);
  if (pieces !== mine) return;
  mosaic.classList.remove('is-gliding');
  busyWall = false;
};
/** Turns every piece over like the homepage tarot cards and swaps the photos behind their backs. */
shuffleButton.onclick = async () => {
  if (busyWall || !hanging) return;
  busyWall = true;
  spin(shuffleButton);
  const mine = pieces;
  const next = showcase(photos,group);
  const layout = compose(next.map(ratio),wallWidth(),wall());
  const order = largestFirst(layout);
  const moving = !calm.matches;
  const flips: Animation[] = [];
  const flip = (from: number, to: number, easing: string) => Promise.all(mine.map((piece,i)=>{
    const animation = piece.turn.animate([{transform:`rotateY(${from}deg)`},{transform:`rotateY(${to}deg)`}],
      {duration:moving ? 430 : 0,delay:moving ? i*70 : 0,easing,fill:'both'});
    flips.push(animation);
    return animation.finished;
  }));
  await flip(0,180,'cubic-bezier(.5,0,.7,.6)');
  if (pieces !== mine) return;
  group = next;
  mine.forEach((piece,i)=>label(piece,group[order[i]],source(group[order[i]])));
  mosaic.classList.add('is-gliding');
  settle(layout,order);
  await Promise.all([wait(moving ? 420 : 0),...mine.map(piece=>ready(piece.image))]);
  if (pieces !== mine) return;
  await flip(180,360,'cubic-bezier(.16,.65,.34,1)');
  if (pieces !== mine) return;
  flips.forEach(animation=>animation.cancel());
  mosaic.classList.remove('is-gliding');
  busyWall = false;
};
function reshuffle() {
  group = showcase(photos,group);
  hangGroup();
}

// The library.
let columns = 6;
type Print = Tile & { leaving?: Animation; shown?: boolean };
const prints = new Map<string,Print>();
const arrivals = new IntersectionObserver(entries=>{
  let order = 0;
  for (const {isIntersecting,target} of entries) {
    if (!isIntersecting) continue;
    arrivals.unobserve(target);
    target.classList.remove('is-unseen');
    if (!calm.matches) target.animate(
      [{opacity:0,translate:'0 38px',filter:'blur(5px)'},{opacity:1,translate:'0 0',filter:'blur(0)'}],
      {duration:760,delay:Math.min(order++,9)*48,easing:SOFT,fill:'backwards'},
    );
  }
},{rootMargin:'0px 0px -5% 0px'});
function rowSettings() {
  const narrow = phone.matches;
  const dense = columns === 8;
  const heights: Record<number,number> = narrow ? {4:190,6:122,8:86} : {4:262,6:178,8:112};
  return {
    gapX:narrow ? 8 : dense ? 10 : 16,
    gapY:narrow ? 12 : dense ? 14 : 24,
    mat:dense ? 6 : 9,
    target:heights[columns],
  };
}
function arrange(animated = true) {
  const list = filtered();
  const moving = animated && !calm.matches;
  const settings = rowSettings();
  const {items,height} = libraryRows(list.map(ratio),grid.clientWidth,settings);
  const origin = grid.getBoundingClientRect();
  // Only what is on screen, before or after, is worth animating.
  const near = (top: number, tall: number) => origin.top+top < innerHeight+200 && origin.top+top+tall > -200;
  const before = new Map<string,DOMRect>();
  for (const [id,print] of prints) if (print.el.isConnected && !print.leaving) before.set(id,print.el.getBoundingClientRect());
  const staying = new Set(list.map(p=>p.id));
  for (const [id,print] of prints) {
    if (staying.has(id) || !before.has(id)) continue;
    const {el} = print;
    el.getAnimations().forEach(animation=>animation.cancel());
    const box = before.get(id)!;
    if (!moving || !near(box.top-origin.top,box.height)) { el.remove(); continue; }
    el.classList.add('is-leaving');
    const leaving = el.animate([{opacity:1},{opacity:0,translate:'0 26px',scale:.94,filter:'blur(4px)'}],{duration:260,easing:'ease-in',fill:'forwards'});
    print.leaving = leaving;
    leaving.finished.then(()=>el.remove(),()=>{});
  }
  let arriving = 0;
  for (const {index,x,y,w,h} of items) {
    const photo = list[index];
    let print = prints.get(photo.id);
    if (!print) prints.set(photo.id,print = makeTile('print'));
    const {el} = print;
    print.leaving?.cancel();
    print.leaving = undefined;
    el.classList.remove('is-leaving');
    label(print,photo,source(photo));
    Object.assign(el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
    el.style.setProperty('--p',settings.mat+'px');
    print.body.querySelector('.g-lines')?.remove();
    print.body.insertAdjacentHTML('beforeend',ornament(photo.category,w,h));
    grid.append(el);
    if (!moving) {
      if (!animated && !print.shown) { el.classList.add('is-unseen'); arrivals.observe(el); }
      print.shown = true;
      continue;
    }
    const old = before.get(photo.id);
    if (!print.shown && !near(y,h)) {
      print.shown = true;
      el.classList.add('is-unseen');
      arrivals.observe(el);
      continue;
    }
    print.shown = true;
    if (!near(y,h) && !(old && near(old.top-origin.top,old.height))) continue;
    arrivals.unobserve(el);
    el.classList.remove('is-unseen');
    el.getAnimations().forEach(animation=>animation.cancel());
    if (old) {
      const dx = old.left-origin.left-x;
      const dy = old.top-origin.top-y;
      if (Math.abs(dx)+Math.abs(dy)+Math.abs(old.width-w) > 1) el.animate(
        [{transform:`translate(${dx}px,${dy}px) scale(${old.width/w},${old.height/h})`},{transform:'none'}],
        {duration:620,easing:SETTLE},
      );
    } else el.animate(
      [{opacity:0,translate:'0 34px',scale:.95,filter:'blur(5px)'},{opacity:1,translate:'0 0',scale:1,filter:'blur(0)'}],
      {duration:560,delay:90+Math.min(arriving++,10)*32,easing:SOFT,fill:'backwards'},
    );
  }
  grid.style.height = height+'px';
}
function markTab() {
  const tab = tabs.querySelector<HTMLElement>('[aria-pressed=true]');
  if (!tab) return;
  tabs.style.setProperty('--x',tab.offsetLeft+'px');
  tabs.style.setProperty('--w',tab.offsetWidth+'px');
  if (tabs.scrollWidth > tabs.clientWidth) tabs.scrollTo({
    left:tab.offsetLeft-tabs.clientWidth/2+tab.offsetWidth/2,
    behavior:calm.matches ? 'auto' : 'smooth',
  });
}
function updateSelection() {
  get('g-selected').textContent = '已选 ' + selected.size;
  for (const [id,{el}] of prints) {
    if (managing) el.setAttribute('aria-pressed',String(selected.has(id)));
    else el.removeAttribute('aria-pressed');
  }
  const total = filtered().length;
  get('g-all').textContent = selected.size && selected.size === total ? '取消全选' : '全选';
  get<HTMLButtonElement>('g-all').disabled = !total;
  get<HTMLButtonElement>('g-delete').disabled = move.disabled = !selected.size;
  const picked = photos.filter(p=>selected.has(p.id));
  get<HTMLButtonElement>('g-pin').disabled = !picked.some(p=>!p.featured);
  get<HTMLButtonElement>('g-unpin').disabled = !picked.some(p=>p.featured);
}
function drawLibrary(animated = true) {
  const kept = new Set(photos.map(p=>p.id));
  get('g-edit').textContent = managing ? '完成' : '管理';
  get('g-lock').hidden = !unlocked;
  get('g-manage').hidden = !managing;
  get('g-none').hidden = filtered().length > 0;
  get('g-library').classList.toggle('is-empty',!photos.length);
  grid.classList.toggle('is-managing',managing);
  root.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach(el=>{
    el.setAttribute('aria-pressed',String(category === el.dataset.cat));
    el.querySelector('small')!.textContent = String(photos.filter(p=>inCategory(p,el.dataset.cat!)).length);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-cols]').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.cols) === columns)));
  arrange(animated);
  for (const id of prints.keys()) if (!kept.has(id)) prints.delete(id);
  updateSelection();
  markTab();
}
root.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach(el=>el.onclick = () => {
  if (category === el.dataset.cat) return;
  category = el.dataset.cat!;
  selected.clear();
  drawLibrary();
});
root.querySelectorAll<HTMLButtonElement>('[data-cols]').forEach(el=>el.onclick = () => {
  if (columns === Number(el.dataset.cols)) return;
  columns = Number(el.dataset.cols);
  drawLibrary();
});

// Opening a photo, or selecting it while managing.
let openedFrom: HTMLElement = grid;
const light = mountLight({
  source,
  tileOf:photo=>openedFrom.querySelector<HTMLElement>(`.g-tile[data-id="${CSS.escape(photo.id)}"]:not(.is-leaving)`),
});
for (const area of [mosaic,grid]) area.addEventListener('click',e=>{
  const id = (e.target as Element).closest<HTMLElement>('.g-tile')?.dataset.id;
  if (!id) return;
  if (area === grid && managing) {
    if (!selected.delete(id)) selected.add(id);
    updateSelection();
    return;
  }
  if (area === mosaic && busyWall) return;
  openedFrom = area;
  const list = area === mosaic ? orderNow().map(i=>group[i]) : filtered();
  light.open(list,list.findIndex(p=>p.id === id),e.detail === 0);
});
followPointer(root);
mountScene(get('g-scene'));

let width = innerWidth;
addEventListener('resize',()=>{
  if (innerWidth === width) return;
  width = innerWidth;
  if (!busyWall && hanging) settle(hang(hanging.tree,group.map(ratio),wallWidth(),wall()),orderNow());
  arrange(false);
  markTab();
});
phone.addEventListener('change',()=>{ if (group.length) hangGroup(); });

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
    kind === 'pin' ? '将所选 ' + selected.size + ' 张图片加入精选，拼图每次随机展示其中最多 5 张。' :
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
  reshuffle();
  drawLibrary(false);
  void document.fonts.ready.then(markTab);
}
void start();
