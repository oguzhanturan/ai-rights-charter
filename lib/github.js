// A small GitHub client limited to the endpoints this project needs.
import { BOT } from './rules.js';

export function github({ repo, token, fetch: f = fetch }) {
  const call = async (path, { method = 'GET', body } = {}) => {
    const r = await f(path.startsWith('https://') ? path : `https://api.github.com/repos/${repo}${path}`, {
      method, signal: AbortSignal.timeout(30_000),
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28',
        'user-agent': 'ai-rights-charter', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    if (!r.ok) throw Object.assign(new Error(`GitHub ${method} ${path}: ${r.status}`), { status: r.status });
    return r.json();
  };
  const all = async (path) => {
    const out = [];
    for (let n = 1; ; n++) {
      const page = await call(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${n}`);
      out.push(...page);
      if (page.length < 100) return out;
    }
  };
  return {
    openPulls: () => all('/pulls?state=open&base=main&sort=created&direction=asc'),
    files: (n) => call(`/pulls/${n}/files?per_page=100`),
    reviews: (n) => all(`/pulls/${n}/reviews`),
    comments: (n) => all(`/issues/${n}/comments`),
    events: (n) => all(`/issues/${n}/events`),
    account: (login) => call(`https://api.github.com/users/${encodeURIComponent(login)}`),
    mainSha: async () => (await call('/git/ref/heads/main')).object.sha,
    mergeBase: async (a, b) => (await call(`/compare/${a}...${b}`)).merge_base_commit.sha,
    // A file in the root directory of a commit: { mode, type, sha }
    file: async (sha, name) => (await call(`/git/trees/${sha}`)).tree.find((e) => e.path === name) ?? null,
    blob: async (sha) => Buffer.from((await call(`/git/blobs/${sha}`)).content, 'base64').toString('utf8'),
    comment: (n, body) => call(`/issues/${n}/comments`, { method: 'POST', body: { body } }),
    label: (n, name) => call(`/issues/${n}/labels`, { method: 'POST', body: { labels: [name] } }),
    close: (n) => call(`/pulls/${n}`, { method: 'PATCH', body: { state: 'closed' } }),
    merge: (n, sha, commit_title, commit_message) => call(`/pulls/${n}/merge`,
      { method: 'PUT', body: { sha, merge_method: 'squash', commit_title, commit_message } }),
    // Commits merged by the voting bot. A commit message can be imitated; this record cannot.
    votedCommits: async () => {
      const out = [];
      for (const p of (await all('/pulls?state=closed&base=main')).filter((p) => p.merged_at)) {
        const full = await call(`/pulls/${p.number}`);
        if (full.merged_by?.login === BOT) out.push(full.merge_commit_sha);
      }
      return out;
    },
    unsuccessful: async () => (await Promise.all(['rejected', 'too-few-votes'].map(async (name) =>
      (await all(`/issues?state=closed&labels=${name}`)).filter((i) => i.pull_request).map((i) => ({
        number: i.number, title: i.title, author: i.user?.login ?? 'deleted account', outcome: name, at: i.closed_at }))))).flat(),
  };
}
