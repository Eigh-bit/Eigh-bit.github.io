import type { Photo,Category } from './gallery';

export const fileName = (id: string, small = false) => 'media/gallery/' + id + (small ? '-thumb' : '') + '.webp';
export type Upload = {path: string; base64: string};

export async function convert(file: File, category: Category) {
  if (!['image/png','image/jpeg','image/webp','image/avif'].includes(file.type))
    throw new Error('不支持的格式：' + file.name);
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const id = crypto.randomUUID();
    function encode(edge: number, small: boolean) {
      const scale = Math.min(1,edge / Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL('image/webp', small ? .83 : .94);
      if (!data.startsWith('data:image/webp;base64,')) throw new Error('此浏览器无法转换图片，请使用最新版 Chrome 或 Edge。');
      return {path:'public/'+fileName(id,small),base64:data.split(',')[1]};
    }
    const photo: Photo = {id,category,width:bitmap.width,height:bitmap.height,featured:false};
    return {photo, files:[encode(2560,false),encode(640,true)]};
  } finally { bitmap.close(); }
}

// Standalone file previews persist their own images, never a GitHub token.
export type LocalGallery = { photos: Photo[]; urls: Record<string,string> };
export async function localGallery(value?: LocalGallery) {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const req = indexedDB.open('eigh-bit-gallery-preview',1);
    req.onupgradeneeded = () => req.result.createObjectStore('preview');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<LocalGallery | undefined>((resolve,reject)=>{
      const tx = db.transaction('preview',value ? 'readwrite' : 'readonly');
      const store = tx.objectStore('preview');
      const read = value ? null : store.get('gallery');
      if (value) store.put(value,'gallery');
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
