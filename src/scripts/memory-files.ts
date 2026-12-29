import { binaryBase64, filePath, fileSize, removedFiles, validateFiles, type Attachment } from '../lib/memory-files';
import { preview } from '../lib/editor-access';
import type { Memory } from '../lib/memory';

const picker = document.querySelector<HTMLInputElement>('#mem-files')!;
const chosen = document.getElementById('mem-chosen')!;
const error = document.getElementById('mem-error')!;
let draft: Attachment[] = [];
const added = new Map<string,File>();
const recent = new Map<string,Blob>();
const clip = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m20 11-9 9a6 6 0 0 1-8.5-8.5L12 2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8L14 6"/></svg>';

export function fileCount(files: Attachment[]) {
  const badge = document.createElement('span');
  badge.className = 'file-count';
  badge.innerHTML = clip;
  badge.append(String(files.length));
  badge.title = files.length + ' 个附件';
  badge.setAttribute('aria-label',badge.title);
  return badge;
}

function paintDraft() {
  chosen.replaceChildren();
  const bytes = draft.reduce((sum, file) => sum + file.size, 0);
  document.getElementById('file-usage')!.textContent = draft.length ? draft.length + ' 个 · ' + fileSize(bytes) : '';
  for (const file of draft) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = file.name + ' · ' + fileSize(file.size);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.setAttribute('aria-label','移除 ' + file.name);
    remove.onclick = () => {
      draft = draft.filter(f => f.id !== file.id);
      added.delete(file.id);
      error.textContent = '';
      paintDraft();
    };
    row.append(label,remove);
    chosen.append(row);
  }
}

export function editFiles(files: Attachment[] = []) {
  draft = [...files];
  added.clear();
  picker.value = '';
  paintDraft();
}
picker.onchange = () => {
  const files = Array.from(picker.files ?? []);
  picker.value = '';
  const meta = files.map(f => ({ id: crypto.randomUUID(), name: f.name, size: f.size }));
  try {
    validateFiles([...draft,...meta]);
    meta.forEach((f,i) => added.set(f.id,files[i]));
    draft.push(...meta);
    error.textContent = '';
    paintDraft();
  } catch (e) { error.textContent = (e as Error).message; }
};

export function attachTo(item: Memory) {
  validateFiles(draft);
  if (draft.length) item.attachments = [...draft];
}

export function fileChanges(before?: Memory, after?: Memory) {
  const removed = removedFiles(before?.attachments,after?.attachments);
  const fresh = (after?.attachments ?? []).filter(f => added.has(f.id));
  return {
    removed,
    uploads: () => Promise.all(fresh.map(async f => ({
      path: 'public/' + filePath(f.id), base64: await binaryBase64(added.get(f.id)!)
    }))),
    remember() {
      for (const id of removed) recent.delete(id);
      for (const f of fresh) recent.set(f.id,added.get(f.id)!);
    }
  };
}

// Standalone file previews keep notes and blobs in one local transaction.
async function localStore<T>(key: string, items?: Memory[], removed: string[] = []) {
  return new Promise<T | undefined>((resolve,reject) => {
    const request = indexedDB.open('memory-journal-preview',1);
    request.onupgradeneeded = () => request.result.createObjectStore('journal');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('journal',items ? 'readwrite' : 'readonly');
      const store = tx.objectStore('journal');
      const read = store.get(key);
      if (items) {
        for (const [id,file] of added) store.put(file,id);
        for (const id of removed) store.delete(id);
        store.put(items,key);
      }
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
export const localNotes = (items?: Memory[], removed?: string[]) => localStore<Memory[]>('notes',items,removed);

export async function download(file: Attachment) {
  const path = filePath(file.id);
  let blob = recent.get(file.id);
  if (!blob && preview) blob = await localStore<Blob>(file.id);
  if (!blob && !preview) {
    const res = await fetch(import.meta.env.BASE_URL.replace(/\/?$/, '/') + path);
    if (res.ok) blob = await res.blob();
  }
  if (!blob || blob.size !== file.size) throw new Error('附件暂不可用，请等待发布后重试。');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([blob],{ type:'application/octet-stream' }));
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),60000);
}

export function fileList(files: Attachment[]) {
  const section = document.createElement('section');
  section.className = 'downloads';
  section.setAttribute('aria-label','附件');
  const message = document.createElement('span');
  message.setAttribute('role','status');
  for (const file of files) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = clip + '<span></span><small></small><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/></svg>';
    button.querySelector('span')!.textContent = file.name;
    button.querySelector('small')!.textContent = fileSize(file.size);
    button.setAttribute('aria-label','下载 ' + file.name);
    button.onclick = async () => {
      button.disabled = true;
      message.textContent = '正在准备下载…';
      try { await download(file); message.textContent = ''; }
      catch { message.textContent = '附件暂不可用，请稍后重试。'; }
      finally { button.disabled = false; }
    };
    section.append(button);
  }
  section.append(message);
  return section;
}
