// Reads and writes shelf.json in the site repository through the GitHub
// REST API, using the owner's fine-grained token. Every save is one commit
// made with the Git Data API, so cover images and the JSON land together.

import type { ShelfItem } from './types.ts';

export interface RepoRef { owner: string; repo: string; branch: string; path: string }

export const defaultRef: RepoRef = {
  owner: 'Eigh-bit',
  repo: 'Eigh-bit.github.io',
  branch: 'main',
  path: 'src/data/shelf.json',
};

export class AuthError extends Error {
  constructor(message = '令牌无效或没有写入权限') { super(message); this.name = 'AuthError'; }
}

export class ConflictError extends Error {
  constructor(message = '远端已有新的提交') { super(message); this.name = 'ConflictError'; }
}

export type RunState = 'pending' | 'success' | 'failure' | null;

const API = 'https://api.github.com';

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
  private token: string;
  private fetchImpl: typeof fetch;
  private ref: RepoRef;

  constructor(token: string, fetchImpl?: typeof fetch, ref: RepoRef = defaultRef) {
    this.token = token;
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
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
        authorization: `Bearer ${this.token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    if (response.status === 401 || response.status === 403) throw new AuthError();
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

  /** Checks the token can push to the repository and returns the account name. */
  async verify(): Promise<{ login: string }> {
    const repo = await this.json<{ permissions?: { push?: boolean } }>('GET', this.repoUrl);
    if (!repo.permissions?.push) throw new AuthError('令牌没有这个仓库的写入权限');
    const user = await this.json<{ login: string }>('GET', `${API}/user`).catch((error) => {
      if (error instanceof AuthError) throw error;
      return { login: this.ref.owner };
    });
    return { login: user.login };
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
    const tree: { path: string; mode: '100644'; type: 'blob'; sha: string | null }[] = [];
    for (const path of remove) tree.push({ path, mode: '100644', type: 'blob', sha: null });
    for (const entry of entries) {
      tree.push({ path: entry.path, mode: '100644', type: 'blob', sha: (await blob(entry.base64)).sha });
    }
    const parentCommit = await this.json<{ tree: { sha: string } }>('GET', `${this.repoUrl}/git/commits/${parent}`);
    const newTree = await this.json<{ sha: string }>('POST', `${this.repoUrl}/git/trees`, { base_tree: parentCommit.tree.sha, tree });
    const commit = await this.json<{ sha: string }>('POST', `${this.repoUrl}/git/commits`, { message, tree: newTree.sha, parents: [parent] });
    await this.json('PATCH', `${this.repoUrl}/git/refs/heads/${this.ref.branch}`, { sha: commit.sha, force: false });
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
