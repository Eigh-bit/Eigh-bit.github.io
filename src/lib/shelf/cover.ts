import { editorFetch } from './route.ts';
// Turns a picked, pasted or linked image into the shelf's cover format:
// a 240 px wide webp, as base64 for the commit and a data URL to show
// until the deploy serves the file.

import { PROXIED_IMAGE_HOSTS, PROXY_BASE } from './config.ts';

export interface Cover { base64: string; dataUrl: string }

async function fetchImage(url: string): Promise<Blob> {
  const parsed = new URL(url);
  const viaProxy = PROXY_BASE && PROXIED_IMAGE_HOSTS.test(parsed.hostname);
  const target = viaProxy ? `${PROXY_BASE}/image?url=${encodeURIComponent(parsed.href)}` : parsed.href;
  let response: Response;
  try {
    response = await editorFetch(target, { mode: 'cors' });
  } catch {
    throw new Error('无法读取这张图片（对方网站不允许），请先下载再上传');
  }
  if (!response.ok) throw new Error(`读取图片失败（${response.status}）`);
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('这个链接不是图片');
  return blob;
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取失败'));
    reader.readAsDataURL(blob);
  });
}

export async function toWebpCover(source: Blob | string, width = 240, quality = 0.82): Promise<Cover> {
  const blob = typeof source === 'string' ? await fetchImage(source) : source;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('无法识别这张图片');
  }
  const height = Math.max(1, Math.round((width * bitmap.height) / bitmap.width));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  if (!out) throw new Error('图片转换失败');
  const dataUrl = await readAsDataUrl(out);
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), dataUrl };
}
