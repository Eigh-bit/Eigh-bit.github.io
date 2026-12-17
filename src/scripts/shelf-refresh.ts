import type { ShelfApp } from './shelf-app';
import type { CoverIndex, ShelfItem } from '../lib/shelf/types';
import { current } from '../lib/shelf/model';

export function watchPublicShelf(app: ShelfApp, root: HTMLElement, isEditing: () => boolean) {
  if (!/^https?:$/.test(location.protocol) || !root.dataset.revision) return;
  let revision = Number(root.dataset.revision);
  let checking = false;
  let lastCheck = 0;
  const reading = () => !document.hidden && !isEditing() && !app.detailId();
  const get = async (name: string, key: number) => {
    const response = await fetch(import.meta.env.BASE_URL.replace(/\/?$/, '/') +
      'bookshelf/' + name + '.json?v=' + key, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Shelf update unavailable');
    return response.json();
  };
  async function check() {
    if (checking || !reading() || Date.now() - lastCheck < 5000) return;
    checking = true;
    lastCheck = Date.now();
    const before = app.items();
    try {
      const latest = await get('version', Math.floor(Date.now() / 30000));
      if (!Number.isSafeInteger(latest.revision) || latest.revision <= revision) return;
      const data: {revision:number;items:ShelfItem[];covers:CoverIndex} = await get('snapshot',latest.revision);
      if (!reading() || app.items() !== before || data.revision !== latest.revision ||
        !Array.isArray(data.items) || !data.covers) return;
      app.replace(data.items, data.covers);
      revision = data.revision;
      const total = document.querySelector('[data-stat="total"]');
      const done = document.querySelector('[data-stat="done"]');
      if (total) total.textContent = String(data.items.length);
      if (done) done.textContent = String(data.items.filter(item => current(item).state === 'done').length);
    } catch {
      // Keep the embedded or previously loaded copy if offline or during deployment.
    } finally { checking = false; }
  }
  window.addEventListener('online',check);
  window.addEventListener('pageshow',check);
  document.addEventListener('visibilitychange',check);
  window.setInterval(check,45000);
  void check();
}
