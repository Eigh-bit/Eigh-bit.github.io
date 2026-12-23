// The full-size view. A photo flies out of its place on the wall, leaves the
// empty frame behind, and flies back into it on closing.
import type { Photo } from '../lib/gallery';
import { calm, clamp, ornament, phone, ready, SETTLE } from './gallery-tile';

interface Options {
  source(photo: Photo, thumb: boolean): string;
  /** The tile a photo currently hangs in, if it is on the page. */
  tileOf(photo: Photo): HTMLElement | null;
}

export function mountLight({source,tileOf}: Options) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const box = get<HTMLDialogElement>('g-light');
  const stage = get('g-stage');
  const plate = get('g-plate');
  const full = get<HTMLImageElement>('g-full');
  const view = full.parentElement!;
  const aura = get('g-aura');
  const strip = get('g-strip');
  const [title,count] = get('g-caption').children;
  let list: Photo[] = [];
  let at = 0;
  let flight: Animation | undefined;
  let closing = false;
  let turn = 0;
  let held: HTMLElement | null = null;
  let byKeyboard = false;
  let zoom = 1;
  let panX = 0;
  let panY = 0;

  function hold(tile: HTMLElement | null) {
    held?.classList.remove('is-held');
    held = tile;
    held?.classList.add('is-held');
  }
  function size() {
    const photo = list[at];
    const mat = phone.matches ? 10 : 14;
    const width = innerWidth*(phone.matches ? .94 : .8)-2*mat;
    const height = innerHeight*(phone.matches ? .6 : .7)-2*mat;
    const ratio = photo.width/photo.height;
    const h = Math.min(height,width/ratio);
    plate.style.width = h*ratio+2*mat+'px';
    plate.style.height = h+2*mat+'px';
    plate.style.padding = mat+'px';
    plate.querySelector('.g-lines')?.remove();
    plate.insertAdjacentHTML('beforeend',ornament(photo.category,h*ratio+2*mat,h+2*mat));
  }
  function setZoom(value: number, x = panX, y = panY) {
    zoom = clamp(value,1,4);
    const roomX = view.clientWidth*(zoom-1)/2;
    const roomY = view.clientHeight*(zoom-1)/2;
    panX = clamp(x,-roomX,roomX);
    panY = clamp(y,-roomY,roomY);
    full.style.transform = `translate(${panX}px,${panY}px) scale(${zoom})`;
    box.classList.toggle('is-zoomed',zoom > 1.01);
  }
  async function sharpen(photo: Photo) {
    const image = new Image();
    image.src = source(photo,false);
    // The thumbnail stays if the large file is not published yet.
    if (await ready(image,30000) && list[at] === photo) full.src = image.src;
  }
  function show() {
    const photo = list[at];
    const thumb = source(photo,true);
    full.src = thumb;
    full.alt = `${photo.category} ${at+1}`;
    void sharpen(photo);
    title.textContent = photo.category;
    count.textContent = `${at+1} / ${list.length}`;
    aura.style.backgroundImage = `url("${thumb}")`;
    size();
    setZoom(1,0,0);
    hold(tileOf(photo));
    Array.from(strip.children,(el,i)=>el.setAttribute('aria-current',String(i === at)));
    const current = strip.children[at] as HTMLElement;
    strip.scrollTo({left:current.offsetLeft-strip.clientWidth/2+current.offsetWidth/2,behavior:calm.matches ? 'auto' : 'smooth'});
  }
  function fly(back: boolean, from?: DOMRect) {
    const picture = view.getBoundingClientRect();
    const frame = plate.getBoundingClientRect();
    const visible = from && from.width && from.bottom > 0 && from.top < innerHeight;
    const far = visible ? {
      transform:`translate(${from.left+from.width/2-frame.left-frame.width/2}px,${from.top+from.height/2-frame.top-frame.height/2}px) scale(${from.width/picture.width})`,
      opacity:1,
    } : {transform:'translateY(14px) scale(.96)',opacity:0};
    const near = {transform:'none',opacity:1};
    return plate.animate(back ? [near,far] : [far,near],{
      duration:calm.matches ? 0 : back ? 440 : 640,
      easing:back ? 'cubic-bezier(.4,0,.25,1)' : SETTLE,
      fill:back ? 'forwards' : 'none',
    });
  }
  const faceOf = (tile: HTMLElement | null) => tile?.querySelector('.g-face')?.getBoundingClientRect();

  function open(photos: Photo[], index: number, keyboard: boolean) {
    if (box.open) return;
    list = photos;
    at = index;
    byKeyboard = keyboard;
    const from = faceOf(tileOf(list[at]));
    strip.replaceChildren(...list.map((photo,i)=>{
      const button = document.createElement('button');
      const image = new Image();
      image.loading = 'lazy';
      image.alt = '';
      image.src = source(photo,true);
      button.dataset.go = String(i);
      button.setAttribute('aria-label',`${photo.category} ${i+1}`);
      button.style.aspectRatio = String(clamp(photo.width/photo.height,.6,1.8));
      button.append(image);
      return button;
    }));
    box.showModal();
    show();
    flight = fly(false,from);
  }
  async function close() {
    if (!box.open || closing) return;
    closing = true;
    box.classList.add('is-closing');
    setZoom(1,0,0);
    stage.style.cssText = '';
    const tile = tileOf(list[at]);
    const spot = tile?.getBoundingClientRect();
    if (spot && (spot.bottom < 60 || spot.top > innerHeight-60)) tile!.scrollIntoView({block:'center',behavior:'instant'});
    flight?.cancel();
    flight = fly(true,faceOf(tile));
    await flight.finished.catch(()=>{});
    box.close();
    hold(null);
    flight.cancel();
    box.classList.remove('is-closing');
    closing = false;
    if (byKeyboard) tile?.focus({preventScroll:true});
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  async function step(delta: number) {
    if (closing || list.length < 2) return;
    const mine = ++turn;
    flight?.finish();
    if (!calm.matches) await plate.animate(
      [{transform:'none',opacity:1},{transform:`translateX(${-Math.sign(delta)*70}px) rotateY(${Math.sign(delta)*14}deg)`,opacity:0}],
      {duration:150,easing:'ease-in'},
    ).finished.catch(()=>{});
    if (mine !== turn || closing) return;
    at = (at+delta+list.length)%list.length;
    show();
    if (!calm.matches) flight = plate.animate(
      [{transform:`translateX(${Math.sign(delta)*90}px) rotateY(${-Math.sign(delta)*16}deg)`,opacity:0},{transform:'none',opacity:1}],
      {duration:460,easing:SETTLE},
    );
  }

  box.addEventListener('cancel',e=>{ e.preventDefault(); void close(); });
  box.addEventListener('keydown',e=>{
    byKeyboard = true;
    if (e.key === 'ArrowRight') void step(1);
    if (e.key === 'ArrowLeft') void step(-1);
  });
  box.addEventListener('pointerdown',()=>{ byKeyboard = false; });
  box.addEventListener('click',e=>{
    const target = e.target as Element;
    const button = target.closest('button');
    if (!button) {
      if (!target.closest('#g-stage,#g-caption,#g-strip')) void close();
    } else if (button.id === 'g-prev') void step(-1);
    else if (button.id === 'g-next') void step(1);
    else if (button.id === 'g-close') void close();
    else if (button.dataset.go && Number(button.dataset.go) !== at) void step(Number(button.dataset.go)-at);
  });

  // One pointer turns pages or pans; two pinch.
  const fingers = new Map<number,PointerEvent>();
  let drag: { x: number; y: number; panX: number; panY: number; moved: number } | null = null;
  let pinch: { gap: number; zoom: number } | null = null;
  const gap = () => {
    const [a,b] = [...fingers.values()];
    return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  };
  stage.addEventListener('pointerdown',e=>{
    if (e.button || closing) return;
    fingers.set(e.pointerId,e);
    stage.setPointerCapture(e.pointerId);
    if (fingers.size === 2) {
      drag = null;
      plate.style.translate = '';
      pinch = {gap:gap(),zoom};
    } else if (fingers.size === 1) drag = {x:e.clientX,y:e.clientY,panX,panY,moved:0};
  });
  stage.addEventListener('pointermove',e=>{
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId,e);
    if (pinch && fingers.size === 2) { setZoom(pinch.zoom*gap()/pinch.gap); return; }
    if (drag) {
      const dx = e.clientX-drag.x;
      const dy = e.clientY-drag.y;
      drag.moved = Math.max(drag.moved,Math.hypot(dx,dy));
      if (zoom > 1.01) setZoom(zoom,drag.panX+dx,drag.panY+dy);
      else plate.style.translate = `${dx*.55}px 0`;
      return;
    }
    if (e.pointerType !== 'mouse' || calm.matches || closing || zoom > 1.01) return;
    const area = stage.getBoundingClientRect();
    const x = clamp((e.clientX-area.left)/area.width,0,1)*2-1;
    const y = clamp((e.clientY-area.top)/area.height,0,1)*2-1;
    stage.style.setProperty('--yaw',x*8+'deg');
    stage.style.setProperty('--pitch',-y*5+'deg');
    stage.style.setProperty('--light',50-x*34+'%');
  });
  stage.addEventListener('pointerleave',()=>{
    for (const name of ['--yaw','--pitch','--light']) stage.style.removeProperty(name);
  });
  function release(e: PointerEvent) {
    fingers.delete(e.pointerId);
    if (pinch) { if (fingers.size < 2) pinch = null; return; }
    if (!drag) return;
    const {x,moved} = drag;
    const dx = e.clientX-x;
    drag = null;
    if (zoom > 1.01) return;
    const from = plate.style.translate;
    plate.style.translate = '';
    if (e.type === 'pointerup' && Math.abs(dx) > 60) void step(dx < 0 ? 1 : -1);
    else if (moved > 3 && !calm.matches) plate.animate([{translate:from},{translate:'0 0'}],{duration:320,easing:SETTLE});
  }
  stage.addEventListener('pointerup',release);
  stage.addEventListener('pointercancel',release);
  stage.addEventListener('dblclick',e=>{
    const area = stage.getBoundingClientRect();
    if (zoom > 1.01) setZoom(1,0,0);
    else setZoom(2.4,(area.left+area.width/2-e.clientX)*1.4,(area.top+area.height/2-e.clientY)*1.4);
  });
  box.addEventListener('wheel',e=>{
    e.preventDefault();
    if ((e.target as Element).closest('#g-strip')) strip.scrollLeft += e.deltaY+e.deltaX;
    else setZoom(zoom*Math.exp(-e.deltaY*.0016));
  },{passive:false});
  addEventListener('resize',()=>{ if (box.open) { size(); setZoom(1,0,0); } });

  return {open};
}
