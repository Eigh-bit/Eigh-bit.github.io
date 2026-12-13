/** The repository credential stays on the browser that was authorised. */
interface Binding {
  device: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
}

const bytes = new TextEncoder();

async function access(mode: IDBTransactionMode, value?: Binding): Promise<Binding | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('shelf-editor-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('credentials');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('credentials', mode);
      const store = tx.objectStore('credentials');
      const read = mode === 'readonly' ? store.get('owner') : null;
      if (mode === 'readwrite') {
        if (value) store.put(value, 'owner');
        else store.delete('owner');
      }
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function derive(password: string, device: CryptoKey, salt: Binding['salt']) {
  const material = await crypto.subtle.sign('HMAC', device, bytes.encode(password));
  const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export const hasBinding = async () => Boolean(await access('readonly'));
export const forgetBinding = () => access('readwrite');

export async function bindBrowser(token: string, password: string) {
  const device = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, device, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes.encode(token));
  await access('readwrite', { device, salt, iv, ciphertext });
}

export async function unlockBrowser(password: string) {
  const binding = await access('readonly');
  if (!binding) throw new Error('请先绑定这台设备。');
  const { device, salt, iv, ciphertext } = binding;
  const key = await derive(password, device, salt);
  try {
    const token = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder().decode(token);
  } catch {
    throw new Error('密码不正确，请重试。');
  }
}
