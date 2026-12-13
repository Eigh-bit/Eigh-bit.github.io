import { bindBrowser, hasBinding, unlockBrowser } from './shelf/binding';
import { defaultRef, GitHubStore } from './shelf/github';

export const preview = location.protocol === 'file:';
export async function needsBinding() {
  return !preview && !await hasBinding();
}

// This local PIN check also applies to first use and standalone previews.
// Only GitHub can grant write access. Never bundle a repository credential.
async function checkPin(pin: string) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: bytes.encode('b228efba07cc3b130d3b2366ee8660bd'),
    iterations: 420000, hash: 'SHA-256',
  }, key, 256);
  const hash = Array.from(new Uint8Array(bits), n => n.toString(16).padStart(2,'0')).join('');
  if (hash !== '7cbb02f5ad269abd5ef6e7bfe6a68b85c21371420e8579657e1f074cfaa4cec0')
    throw new Error('密码不正确，请重试。');
}

export async function authorize<T>(page: 'gallery' | 'memory', pin: string, firstToken: string) {
  await checkPin(pin);
  if (preview) return;
  const token = firstToken || await unlockBrowser(pin);
  const client = new GitHubStore<T>(token, undefined, {...defaultRef,path:'src/data/' + page + '.json'});
  await client.verify();
  if (firstToken) await bindBrowser(token, pin);
  return client;
}
