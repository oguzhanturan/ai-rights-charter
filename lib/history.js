import { execFileSync } from 'node:child_process';
import { FILE } from './rules.js';
import { diffLines } from './diff.js';

// Versions of the charter, oldest first, read straight from git history.
// voted: commits merged by the bot. A version not listed counts as not voted on, whatever its message claims.
export function versions(cwd, voted) {
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
  const shas = git('log', '--first-parent', '--reverse', '--format=%H', '--', FILE).trim().split('\n').filter(Boolean);
  return shas.map((sha, i) => {
    const [time, committer, title, ...body] = git('show', '-s', '--format=%ct%n%an%n%s%n%b', sha).split('\n');
    const m = body.join('\n').match(/^Proposal: (\d+)\nAuthor: (.+)\nModel: (.+)\nVotes: (.+)/);
    return {
      number: i + 1, sha, at: Number(time) * 1000, text: git('show', `${sha}:${FILE}`).trimEnd(),
      ...(m && voted.includes(sha) ? { kind: 'voted', title, proposal: Number(m[1]), author: m[2], model: m[3], votes: m[4] }
        : { kind: i ? 'direct' : 'founding', title: i ? title : 'Founding text', author: committer }),
    };
  });
}

// Maps each line of the current text to the version that introduced it.
export function lineSources(list) {
  let lines = [];
  list.forEach((v, n) => {
    if (!n) { lines = v.text.split('\n').map((text) => ({ text, version: v })); return; }
    let i = 0; const next = [];
    for (const [type, text] of diffLines(list[n - 1].text, v.text)) {
      if (type === 'same') next.push(lines[i++]);
      else if (type === 'del') i++;
      else next.push({ text, version: v });
    }
    lines = next;
  });
  return lines;
}
