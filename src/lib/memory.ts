import type { Attachment } from './memory-files.ts';
export type Memory = { id: string; title: string; date: string; tags: string[]; body: string; attachments?: Attachment[] };

export function parseTags(value: string) {
  return [...new Set(value.split(/[,，、\n]/).map(t => t.trim()).filter(Boolean))];
}

export function parts(text: string) {
  const result: { text: string; href?: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"“”‘’《》【】。，；！、？：（）]+|(?<![\w@.])www\.[^\s<>"“”‘’《》【】。，；！、？：（）]+/gi)) {
    let raw = match[0].replace(/[.,:;!?'…]+$/u, '');
    while (raw.endsWith(')') && raw.split(')').length > raw.split('(').length) raw = raw.slice(0, -1);
    try {
      const url = new URL(/^www\./i.test(raw) ? 'https://' + raw : raw);
      if (url.username || url.password || !url.hostname) continue;
      result.push({ text: text.slice(last, match.index) }, { text: raw, href: url.href });
      last = match.index + raw.length;
    } catch { /* Leave incomplete URLs as text. */ }
  }
  result.push({ text: text.slice(last) });
  return result;
}

export function change(items: Memory[], before: Memory | undefined, next: Memory | undefined) {
  if (before && JSON.stringify(items.find(m => m.id === before.id)) !== JSON.stringify(before))
    throw new Error('这条记忆已在别处修改，请保留草稿，刷新后再编辑。');
  const rest = items.filter(m => m.id !== before?.id);
  return next ? [next, ...rest] : rest;
}

export function matchesMemory(entry: Memory, query: string) {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase();
  const text = normalize([entry.title, ...entry.tags, entry.body, entry.date, ...(entry.attachments ?? []).map(f => f.name)].join(' '));
  return normalize(query).trim().split(/\s+/).every(word => text.includes(word));
}
