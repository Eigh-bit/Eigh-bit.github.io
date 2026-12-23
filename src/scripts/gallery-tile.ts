// What every hung photo is made of: the line-drawn frame of its category,
// the picture, the glare that follows the pointer, and a small name plate.
import type { Category, Photo } from '../lib/gallery';

export const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const phone = matchMedia('(max-width: 700px)');
export const SETTLE = 'cubic-bezier(.18,.78,.22,1)';
export const SOFT = 'cubic-bezier(.2,.8,.2,1)';
export const clamp = (value: number, low: number, high: number) => Math.max(low,Math.min(high,value));
export const wait = (ms: number) => new Promise<void>(done=>setTimeout(done,ms));

/** Resolves once the image can be painted, fails or runs out of time; true when it can. */
export function ready(image: HTMLImageElement, ms = 1200) {
  return Promise.race([image.decode().then(()=>true,()=>false),wait(ms).then(()=>false)]);
}

const star = (x: number, y: number, r: number) =>
  `M${x} ${y-r}l${r*.2} ${r*.8} ${r*.8} ${r*.2}-${r*.8} ${r*.2}-${r*.2} ${r*.8}-${r*.2}-${r*.8}-${r*.8}-${r*.2} ${r*.8}-${r*.2}z`;

/** Drawn at the real size, so neither the lines nor the stars ever stretch. */
export function ornament(category: Category, width: number, height: number) {
  const w = Math.round(width);
  const h = Math.round(height);
  const right = w-1;
  const bottom = h-1;
  const x = w/2;
  const y = h/2;
  let half: string;
  let gold: string;
  if (category === '动漫') {
    half = `M1 ${y-9}V11Q1 1 11 1H${x-26}M${x-19} 1Q${x-10} 5 ${x-7} 1M${x+7} 1Q${x+10} 5 ${x+19} 1M${x+26} 1H${right-10}Q${right} 1 ${right} 11V${y-22}`;
    gold = star(x,1,8)+star(x,bottom,8);
  } else if (category === '生活') {
    half = `M1 ${h*.3}V1H${w*.3}M1 ${h*.38}V${h*.62}M5 ${h*.2}V5H${w*.2}M${w*.7} 1H${right}V${h*.3}M${w*.38} 1H${w*.62}`;
    gold = star(1,h*.68,5)+star(right,h*.32,5)+`M${x-5} 1l5-3 5 3-5 3zM${x-5} ${bottom}l5-3 5 3-5 3z`;
  } else if (category === '截图') {
    half = `M1 ${h*.28}V13L13 1H${w*.45}M5 ${h*.22}V15L15 5H${w*.3}M${w*.55} 1H${right-12}L${right} 13V${h*.42}`;
    gold = `M1 1H8L1 8zM${right} ${bottom}H${right-7}L${right} ${bottom-7}z`+star(right,h*.48,5)+star(1,h*.52,5);
  } else {
    half = `M1 ${h*.45}V12Q12 12 12 1H${w*.46}M5 ${h*.4}V16M16 5H${w*.4}M${w*.54} 1H${right-11}Q${right-11} 12 ${right} 12V${h*.4}`;
    gold = star(5,5,5)+star(right-4,5,5)+star(5,bottom-4,5)+star(right-4,bottom-4,5);
  }
  return `<svg class="g-lines" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path pathLength="1" d="${half}"/>`
    + `<path pathLength="1" d="${half}" transform="rotate(180 ${x} ${y})"/><path class="g-gold" d="${gold}"/></svg>`;
}

function part(tag: string, className: string, parent: HTMLElement) {
  const el = document.createElement(tag);
  el.className = className;
  parent.append(el);
  return el;
}

export interface Tile { el: HTMLButtonElement; body: HTMLElement; turn: HTMLElement; face: HTMLElement; image: HTMLImageElement; name: HTMLElement }

export function makeTile(kind: 'piece' | 'print'): Tile {
  const el = document.createElement('button');
  el.className = 'g-tile g-'+kind;
  const body = part('span','g-body',el);
  const turn = part('span','g-turn',body);
  const face = part('span','g-face',turn);
  const image = part('img','',face) as HTMLImageElement;
  image.draggable = false;
  image.decoding = 'async';
  if (kind === 'print') image.loading = 'lazy';
  part('span','g-glare',face);
  if (kind === 'piece') part('span','g-reverse',turn);
  return {el,body,turn,face,image,name:part('span','g-name',el)};
}

export function label(tile: Tile, photo: Photo, src: string) {
  tile.el.dataset.id = photo.id;
  tile.name.textContent = photo.category+(photo.featured ? ' ★' : '');
  tile.image.alt = photo.category+(photo.featured ? ' · 精选' : '');
  tile.el.setAttribute('aria-label','查看 '+tile.image.alt);
  if (tile.image.getAttribute('src') !== src) tile.image.src = src;
}

/** Lift, tilt and glare under a mouse. */
export function followPointer(root: HTMLElement) {
  root.addEventListener('pointermove',e=>{
    if (e.pointerType !== 'mouse' || calm.matches) return;
    const el = (e.target as Element).closest<HTMLElement>('.g-tile');
    if (!el) return;
    const box = el.getBoundingClientRect();
    const x = clamp((e.clientX-box.left)/box.width,0,1);
    const y = clamp((e.clientY-box.top)/box.height,0,1);
    el.style.setProperty('--ry',(x-.5)*11+'deg');
    el.style.setProperty('--rx',(.5-y)*9+'deg');
    el.style.setProperty('--gx',x*100+'%');
    el.style.setProperty('--gy',y*100+'%');
  });
  root.addEventListener('pointerout',e=>{
    const el = (e.target as Element).closest<HTMLElement>('.g-tile');
    if (!el || el.contains(e.relatedTarget as Node | null)) return;
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
  });
}
