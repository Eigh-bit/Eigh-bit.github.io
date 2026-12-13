// Ocean page transitions, shared by the homepage, the space pages and the
// academic site. Load synchronously in <head> so it runs before first paint.
//
// Sets <html data-enter="dive"> when sinking into a page, or "surface" when
// rising back to the homepage from anywhere else on the site, then adds a
// water veil and a field of bubbles that ocean-transit.css animates.
(() => {
  const script = document.currentScript;
  if (!script) return;

  // This file lives at the site root, so its folder is the homepage path.
  const home = new URL('./', script.src).pathname;
  const isHomePath = (path) => path === home || path === `${home}index.html`;
  const section = (path) => path.slice(home.length).split('/')[0];

  let from = '';
  try { from = navigation.activation?.from?.url || ''; } catch {}
  if (!from) from = document.referrer;

  let fromPath = null;
  try {
    const url = new URL(from);
    if (url.origin === location.origin && url.pathname.startsWith(home)) fromPath = url.pathname;
  } catch {}

  const here = location.pathname;
  const isHome = isHomePath(here);
  const navigationType = performance.getEntriesByType('navigation')[0]?.type;
  if (navigationType === 'reload' || (!fromPath && section(here) === 'bookshelf')) return;

  // Moving between pages of the same section (inside the academic site, say)
  // is not a change of depth: no transition.
  if (!isHome && fromPath && !isHomePath(fromPath) && section(fromPath) === section(here)) return;

  const direction = isHome && fromPath && !isHomePath(fromPath) ? 'surface' : 'dive';
  const root = document.documentElement;
  root.dataset.enter = direction;

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Deterministic bubble field (same every load), from a small seeded PRNG.
  let seed = 0x5eab0b;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (min, max) => min + (max - min) * random();

  const bubbles = [];
  for (let i = 0; i < 38; i += 1) {
    const roll = random();
    // Mostly mid-sized bubbles, some small distant ones, a few large near ones.
    const size = roll < .14 ? between(34, 56) : roll < .5 ? between(18, 32) : between(8, 17);
    const far = size < 15;
    const style = [
      `--x:${between(-2, 98).toFixed(1)}vw`,
      `--size:${size.toFixed(1)}px`,
      `--depth:${between(0, 46).toFixed(1)}vh`,
      `--sway:${between(-34, 34).toFixed(0)}px`,
      // Bigger bubbles rise faster.
      `--duration:${Math.round(2150 - size * 16 + between(-150, 150))}ms`,
      `--delay:${Math.round(between(0, 520))}ms`,
      `--peak:${far ? .55 : .92}`,
      `--blur:${far ? 1.2 : 0}px`,
    ].join(';');
    bubbles.push(`<span class="ocean-transit__bubble" style="${style}"></span>`);
  }

  const layer = document.createElement('div');
  layer.className = 'ocean-transit';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = `<span class="ocean-transit__veil"></span>${bubbles.join('')}`;
  root.appendChild(layer);
  setTimeout(() => layer.remove(), 3000);
})();
