import test from 'node:test';
import assert from 'node:assert/strict';
import { binaryBase64, filePath, maxBytes, removedFiles, validateFiles } from './memory-files.ts';
import { matchesMemory } from './memory.ts';

const make = (size: number) => ({ id:crypto.randomUUID(),name:'海边手记.pdf',size });
test('Attachment limits apply across existing and newly chosen files', () => {
  validateFiles([make(maxBytes - 2),make(1),make(1)]);
  assert.throws(() => validateFiles([make(maxBytes),make(1)]),/5 MB/);
  assert.throws(() => validateFiles([1,2,3,4].map(make)),/3 个/);
  assert.throws(() => validateFiles([make(0)]),/空文件/);
});
test('Removing a file or deleting the entry keeps unrelated files intact', () => {
  const a = make(5), b = make(3);
  assert.deepEqual(removedFiles([a,b],[b]),[a.id]);
  assert.deepEqual(removedFiles([a,b]),[a.id,b.id]);
  assert.deepEqual(removedFiles(),[]);
  assert.notEqual(filePath(a.id),filePath(b.id));
  assert.throws(() => filePath('../index.html'));
  assert.ok(matchesMemory({id:'1',title:'一',body:'二',date:'',tags:[],attachments:[a]},'手记.PDF'));
});
test('Binary payload survives base64 conversion at a chunk boundary', async () => {
  const bytes = Uint8Array.from({length:32771},(_,i)=>i%256);
  assert.equal(await binaryBase64(new Blob([bytes])),Buffer.from(bytes).toString('base64'));
});
