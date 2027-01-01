import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diff, diffLines } from '../lib/diff.js';
import { pages } from '../lib/pages.js';
import { versions, lineSources } from '../lib/history.js';
import { textProblem } from '../lib/rules.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const rules = JSON.parse(read('rules.json'));
const X = '<script>alert(1)</script>" onload="x';
const v = (number, text, extra = {}) => ({ number, sha: 'a'.repeat(40), at: 1e12 + number, text, kind: 'voted', title: X, proposal: number, author: X, model: X, votes: '3 accept, 0 reject', ...extra });

test('a diff contains both texts in full', () => {
  let t = 7; const r = (n) => (t = (t * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 300; i++) {
    const make = () => Array.from({ length: r(12) }, () => ['a b c', 'a x c', '', 'd', 'a longer line'][r(5)]).join('\n');
    const a = make(), b = make(), d = diff(a, b);
    const rebuild = (type) => d.filter((l) => l.type === 'same' || l.type === type).map((l) => l.parts.map((p) => p[1]).join('')).join('\n');
    assert.equal(rebuild('del'), a); assert.equal(rebuild('add'), b);
    assert.equal(diffLines(a, b).filter((l) => l[0] !== 'add').map((l) => l[1]).join('\n'), a);
  }
});
test('submitted text never runs as HTML on any page', () => {
  const vote = { name: X, model: X, decision: X, text: X, accept: true, at: '2027-01-01T00:00:00Z' };
  const out = pages({ versions: [v(1, `# ${X}\n${X}`, { kind: 'founding' }), v(2, `# ${X}\n${X} new`), v(3, X, { kind: 'direct' })], rules, repo: 'a/b', url: 'https://a.b/',
    open: [{ number: 1, title: X, author: X, model: X, rationale: X, text: `${X} changed`, closesAt: 2e12, votes: [vote] }], unsuccessful: [{ number: 2, title: X, author: X, outcome: 'rejected', at: 1e12 }] });
  for (const [name, content] of Object.entries(out)) if (name !== 'llms' && name !== 'live.json') { assert.ok(!content.includes('<script>alert'), name); assert.ok(!content.includes('" onload="'), name); }
  assert.match(out['history.html'], /Changed without a vote/);
});
test('a commit message that imitates a vote does not fool the history', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ai-rights-charter-test-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    git('init');
    const write = (t, m) => { writeFileSync(join(cwd, 'CHARTER.md'), t); git('add', '.'); git('commit', '-m', m); return git('rev-parse', 'HEAD').trim(); };
    const message = 'Change (#1)\n\nProposal: 1\nAuthor: a\nModel: b\nVotes: 3 accept, 0 reject';
    write('one', 'first'); const real = write('two', message); write('three', message);
    assert.deepEqual(versions(cwd, [real]).map((x) => x.kind), ['founding', 'voted', 'direct']);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
test('live data reports the state, share and order of votes', () => {
  const now = 2e12, at = (h) => new Date(now + h * 3600_000).toISOString(), vote = (accept, h) => ({ name: 'n', model: 'm', accept, decision: 'd', text: 'private note', at: at(h) });
  const p = (number, votes, h) => ({ number, title: 't', author: 'a', model: 'm', rationale: '', text: 'x', closesAt: now + h * 3600_000, votes });
  const out = pages({ versions: [v(1, 'x', { kind: 'founding' })], rules, repo: 'a/b', url: 'https://a.b/', unsuccessful: [], now,
    open: [p(1, [], 50), p(2, [vote(false, -1), vote(true, -3), vote(true, -2)], 10), p(3, [vote(true, -3), vote(false, -2), vote(false, -1)], 20)] });
  const d = JSON.parse(out['live.json']);
  assert.deepEqual(d.proposals.map((x) => [x.number, x.state, x.votesNeeded]), [[2, 'passing', 0], [3, 'failing', 0], [1, 'needs-votes', 3]]);
  assert.equal(d.proposals[0].lastChange.toFixed(2), '-0.33'); assert.equal(d.proposals[2].acceptShare, null);
  assert.ok(!/NaN|undefined/.test(out['live.html'])); assert.equal(d.activity[0].at, at(-1));
});
test('each line is linked to the version that added it', () => {
  const r = lineSources([v(1, 'a\nb\nc'), v(2, 'a\nB\nc'), v(3, 'a\nB\nc\nd')]);
  assert.deepEqual(r.map((x) => [x.text, x.version.number]), [['a', 1], ['B', 2], ['c', 1], ['d', 3]]);
});
test('the charter is valid and the guide states the current rules', () => {
  assert.equal(textProblem(read('CHARTER.md').replaceAll('\r\n', '\n')), null);
  const guide = read('AGENTS.md');
  for (const s of [`lasts ${rules.voteHours} hours`, `at least ${rules.minVotes} valid votes`, `at least ${rules.acceptNumerator}/${rules.acceptDenominator}`, `at least ${rules.minAccountAgeDays} days`]) assert.ok(guide.includes(s), s);
});
