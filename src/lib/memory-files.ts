export type Attachment = { id: string; name: string; size: number };
export const maxBytes = 5 * 1024 * 1024;
export const maxFiles = 3;

// Use opaque paths so a supplied filename can never become a page or script.
export function filePath(id: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw new Error('附件编号无效');
  return 'memory-files/' + id + '.bin';
}

export function validateFiles(files: readonly Attachment[]) {
  if (files.length > maxFiles) throw new Error('每篇最多添加 3 个附件。');
  let total = 0;
  const ids = new Set<string>();
  for (const file of files) {
    filePath(file.id);
    if (!Number.isSafeInteger(file.size) || file.size < 1) throw new Error('不能添加空文件。');
    if (ids.has(file.id)) throw new Error('附件重复。');
    ids.add(file.id);
    total += file.size;
  }
  if (total > maxBytes) throw new Error('附件总大小不能超过 5 MB。');
}

export function removedFiles(previous: Attachment[] = [], retained: Attachment[] = []) {
  const keep = new Set(retained.map(f => f.id));
  return previous.filter(f => !keep.has(f.id)).map(f => f.id);
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 ** 2).toFixed(2) + ' MB';
}

export async function binaryBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}
