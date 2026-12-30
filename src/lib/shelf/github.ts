import { editorFetch } from './route.ts';
// Reads and writes shelf.json in the site repository through the GitHub
// REST API, relayed by the Cloudflare Worker (workers/shelf-proxy), which adds
// the owner's token. The browser sends only its login session. Every save is
// one commit made with the Git Data API, so cover images and the JSON land together.

import type { ShelfItem } from './types.ts';
import { PROXY_BASE } from './config.ts';

export interface RepoRef { owner: string; repo: string; branch: string; path: string }

export const defaultRef: RepoRef = {
  owner: 'Eigh-bit',
  repo: 'Eigh-bit.github.io',
  branch: 'main',
  path: 'src/data/shelf.json',
};

export class AuthError extends Error {
  constructor(message = '登录已过期，请重新输入密码') { super(message); this.name = 'AuthError'; }
}

export class ConflictError extends Error {
  constructor(message = '远端已有新的提交') { super(message); this.name = 'ConflictError'; }
}

export type RunState = 'pending' | 'success' | 'failure' | null;

const API = `${PROXY_BASE}/github`;

/** Base64 of the UTF-8 bytes of `text`. btoa alone throws on CJK and emoji. */
export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** shelf.json as committed; same layout as scripts/migrate-shelf.mjs so diffs stay small. */
export function serialiseShelf(items: readonly unknown[]): string {
  return `${JSON.stringify(items, null, 1)}\n`;
}

export class GitHubStore<Item = ShelfItem> {
  private session: string;
  private fetchImpl: typeof fetch;
  private ref: RepoRef;
  private trees = new Map<string, string>();

  constructor(session: string, fetchImpl?: typeof fetch, ref: RepoRef = defaultRef) {
    this.session = session;
    this.fetchImpl = fetchImpl ?? editorFetch;
    this.ref = ref;
  }

  private get repoUrl(): string {
    return `${API}/repos/${this.ref.owner}/${this.ref.repo}`;
  }

  private async request(method: string, url: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<Response> {
    const response = await this.fetchImpl(url, {
      method,
      headers: {
        accept,
        authorization: `Bearer ${this.session}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    if (response.status === 401) throw new AuthError();
    if (response.status === 502) {
      const text = await response.clone().text().catch(() => '');
      if (text.includes('github-token')) throw new Error('Worker 里的 GitHub 令牌无效或已过期，需要更新。');
      throw new Error('暂时连不上 GitHub，请稍后再试。');
    }
    return response;
  }

  private async json<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await this.request(method, url, body);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      if (response.status === 409 || (response.status === 422 && /fast.forward/i.test(text))) throw new ConflictError();
      throw new Error(`GitHub ${method} ${response.status}: ${text.slice(0, 200)}`);
    }
    return response.json() as Promise<T>;
  }

  /** The branch head and the shelf as of that commit. */
  async read(): Promise<{ items: Item[]; head: string }> {
    const ref = await this.json<{ object: { sha: string } }>('GET', `${this.repoUrl}/git/ref/heads/${this.ref.branch}`);
    const head = ref.object.sha;
    const response = await this.request('GET', `${this.repoUrl}/contents/${this.ref.path}?ref=${head}`, undefined, 'application/vnd.github.raw+json');
    if (!response.ok) throw new Error(`GitHub GET contents ${response.status}`);
    return { items: JSON.parse(await response.text()) as Item[], head };
  }

  /** Commits shelf.json plus extra binary files on top of `parent`; returns the new commit sha. */
  async commit(items: Item[], files: { path: string; base64: string }[], message: string, parent: string, remove: string[] = []): Promise<string> {
    const blob = (content: string) => this.json<{ sha: string }>('POST', `${this.repoUrl}/git/blobs`, { content, encoding: 'base64' });
    const entries = [{ path: this.ref.path, base64: encodeUtf8Base64(serialiseShelf(items)) }, ...files];
    const cachedTree = this.trees.get(parent);
    const [blobs, baseTree] = await Promise.all([
      Promise.all(entries.map((entry) => blob(entry.base64))),
      cachedTree
        ? Promise.resolve(cachedTree)
        : this.json<{ tree: { sha: string } }>('GET', `${this.repoUrl}/git/commits/${parent}`).then((c) => {
          this.trees.set(parent, c.tree.sha);
          return c.tree.sha;
        }),
    ]);
    const tree: { path: string; mode: '100644'; type: 'blob'; sha: string | null }[] = [];
    for (const path of remove) tree.push({ path, mode: '100644', type: 'blob', sha: null });
    entries.forEach((entry, i) => {
      tree.push({ path: entry.path, mode: '100644', type: 'blob', sha: blobs[i].sha });
    });
    const newTree = await this.json<{ sha: string }>('POST', `${this.repoUrl}/git/trees`, { base_tree: baseTree, tree });
    const commit = await this.json<{ sha: string }>('POST', `${this.repoUrl}/git/commits`, { message, tree: newTree.sha, parents: [parent] });
    await this.json('PATCH', `${this.repoUrl}/git/refs/heads/${this.ref.branch}`, { sha: commit.sha, force: false });
    this.trees.set(commit.sha, newTree.sha);
    return commit.sha;
  }

  /** State of the deploy workflow run for a commit; null while GitHub has not queued it yet. */
  async runState(sha: string): Promise<RunState> {
    const data = await this.json<{ workflow_runs: { status: string; conclusion: string | null }[] }>(
      'GET', `${this.repoUrl}/actions/runs?head_sha=${sha}`,
    );
    const runs = data.workflow_runs ?? [];
    if (!runs.length) return null;
    if (runs.some((run) => run.status !== 'completed')) return 'pending';
    return runs.every((run) => run.conclusion === 'success' || run.conclusion === 'skipped') ? 'success' : 'failure';
  }
}
