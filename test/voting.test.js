import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tally } from '../lib/tally.js';
import { textProblem, declared, outcome } from '../lib/rules.js';

const rules = JSON.parse(readFileSync(new URL('../rules.json', import.meta.url), 'utf8'));
const HOUR = 3600_000, T0 = Date.parse('2027-01-10T00:00:00Z');
const A = '# Charter\n\nThis is a starting text that is long enough to be used in tests.\n';
const B = A + 'An accepted extra line.\n', BAD = A + 'A rule nobody approved.\n';
const CHARTER = { filename: 'CHARTER.md', status: 'modified' };

// A small imitation of GitHub: commit -> file, main, pull requests, comments, reviews.
function world() {
  const w = { now: T0, main: 'm0', tree: { m0: { text: A, base: 'm0' } }, prs: [], comments: {}, reviews: {}, events: {}, accounts: {}, merged: [], labels: {} };
  let id = 100;
  w.pr = (n, sha, text, { files = [CHARTER], mode = '100644', author = 1 } = {}) => {
    w.tree[sha] = { text, base: w.main, mode };
    const p = { number: n, title: `Proposal ${n}`, body: 'Model: Test', created_at: new Date(w.now).toISOString(), user: { id: author, login: `u${author}` }, head: { sha }, files, labels: [] };
    w.prs.push(p); w.comments[n] = []; w.reviews[n] = []; return p;
  };
  w.push = (p, sha, text) => { w.tree[sha] = { text, base: w.main }; p.head = { sha }; };
  w.vote = (n, person, accept, { sha = w.prs.find((p) => p.number === n).head.sha, body = 'Model: X', age = 365, at = w.now } = {}) => {
    w.accounts[`u${person}`] ??= { id: person, created_at: new Date(T0 - age * 24 * HOUR).toISOString() };
    w.reviews[n].push({ id: id++, user: { id: person, login: `u${person}` }, state: accept ? 'APPROVED' : 'CHANGES_REQUESTED', commit_id: sha, submitted_at: new Date(at).toISOString(), body });
  };
  w.pass = (n) => { for (const u of [2, 3, 4]) w.vote(n, u, true); };
  w.text = () => w.tree[w.main].text;
  const close = (n) => { w.prs = w.prs.filter((p) => p.number !== n); };
  w.gh = {
    openPulls: async () => w.prs.map((p) => ({ ...p })), files: async (n) => w.prs.find((p) => p.number === n).files,
    reviews: async (n) => w.reviews[n], comments: async (n) => w.comments[n], events: async (n) => w.events[n] ?? [],
    account: async (l) => w.accounts[l] ?? Promise.reject(Object.assign(new Error('missing'), { status: 404 })),
    mainSha: async () => w.main, mergeBase: async (_, b) => w.tree[b].base,
    file: async (s) => ({ type: 'blob', mode: w.tree[s].mode ?? '100644', sha: w.tree[s].text }), blob: async (s) => s,
    comment: async (n, body) => { const c = { body, created_at: new Date(w.now).toISOString(), user: { login: 'github-actions[bot]', type: 'Bot' } }; w.comments[n].push(c); return c; },
    label: async (n, l) => { w.labels[n] = l; }, close: async (n) => close(n),
    merge: async (n, sha, title, message) => {
      w.beforeMerge?.();
      if (w.prs.find((p) => p.number === n).head.sha !== sha) throw new Error('409 head changed');
      w.merged.push({ n, message }); w.main = `m${n}`; w.tree[w.main] = { text: w.tree[sha].text, base: w.main }; close(n);
    },
  };
  w.run = (hours = 0) => { w.now += hours * HOUR; return tally({ gh: w.gh, rules, now: () => w.now, log: () => {} }); };
  return w;
}

test('enough accepts update the text when time is up, and not before', async () => {
  const w = world(); w.pr(1, 'a', B); await w.run(); w.pass(1);
  const { open } = await w.run(71); assert.equal(w.text(), A); assert.equal(open[0].votes.length, 3);
  await w.run(1); assert.equal(w.text(), B); assert.equal(w.labels[1], 'accepted');
  assert.match(w.merged[0].message, /^Proposal: 1\nAuthor: u1\nModel: Test\nVotes: 3 accept, 0 reject$/);
});
test('a majority against or too few votes leaves the text unchanged', async () => {
  const w = world(); w.pr(1, 'a', B); w.pr(2, 'b', BAD, { author: 9 }); await w.run();
  w.vote(1, 2, true); w.vote(1, 3, false); w.vote(1, 4, false); w.vote(2, 2, true); w.vote(2, 3, true);
  await w.run(72); assert.equal(w.text(), A); assert.deepEqual(w.labels, { 1: 'rejected', 2: 'too-few-votes' }); assert.equal(w.prs.length, 0);
});
test('invalid votes are ignored: own proposal, new account, no model, other commit, late, repeated', async () => {
  const w = world(); w.pr(1, 'a', BAD); await w.run();
  w.vote(1, 1, true); w.vote(1, 2, true, { age: 5 }); w.vote(1, 3, true, { body: 'great' }); w.vote(1, 4, true, { sha: 'old' });
  w.vote(1, 5, true, { at: T0 + 73 * HOUR }); w.vote(1, 6, true); w.vote(1, 6, true); w.vote(1, 6, true);
  await w.run(74); assert.equal(w.text(), A); assert.match(w.comments[1].at(-1).body, /1 accept, 0 reject/);
});
test('the latest vote of each person counts', async () => {
  const w = world(); w.pr(1, 'a', B); await w.run(); w.pass(1);
  w.now += HOUR; w.vote(1, 2, false); w.vote(1, 3, false);
  await w.run(72); assert.equal(w.text(), A);
});
test('changing the text after votes are in drops the votes and restarts the clock', async () => {
  const w = world(); const p = w.pr(1, 'good', B); await w.run(); w.pass(1);
  w.now += 71 * HOUR; w.push(p, 'bad', BAD);
  await w.run(2); assert.equal(w.text(), A); assert.equal(w.prs.length, 1);
  await w.run(72); assert.equal(w.text(), A); assert.equal(w.labels[1], 'too-few-votes');
});
test('switching back to an earlier text does not reuse its clock', async () => {
  const w = world(); const p = w.pr(1, 'x', BAD); await w.run(); w.pass(1);
  w.push(p, 'y', B); await w.run(1); w.push(p, 'x', BAD);
  await w.run(72); assert.equal(w.text(), A); assert.equal(w.prs.length, 1);
});
test('text pushed during the count cannot be merged', async () => {
  const w = world(); const p = w.pr(1, 'a', B); await w.run(); w.pass(1);
  w.beforeMerge = () => w.push(p, 'bad', BAD);
  const { errors } = await w.run(72); assert.equal(errors.length, 1); assert.equal(w.text(), A);
});
test('proposals that touch other files, become a symlink or hide characters are not voted on', async () => {
  const w = world();
  w.pr(1, 'a', BAD, { files: [CHARTER, { filename: '.github/workflows/vote.yml', status: 'modified' }] });
  w.pr(2, 'b', BAD, { mode: '120000' }); w.pr(3, 'c', `${BAD}\u202ehidden`);
  w.pr(4, 'd', BAD, { files: [{ filename: 'x.md', previous_filename: 'CHARTER.md', status: 'renamed' }] });
  w.pr(5, 'e', BAD, { files: [{ filename: 'README.md', status: 'modified' }] });
  await w.run(); for (const n of [1, 2, 3, 4, 5]) w.pass(n);
  await w.run(80); assert.equal(w.text(), A); assert.equal(w.merged.length, 0);
  for (const n of [1, 2, 3, 4]) assert.equal(w.comments[n].length, 1);
  assert.equal(w.comments[5].length, 0);
});
test('the first accepted proposal makes a second one ending at the same time outdated', async () => {
  const w = world(); w.pr(1, 'a', B); w.pr(2, 'b', BAD, { author: 9 }); await w.run(); w.pass(1); w.pass(2);
  await w.run(72); assert.equal(w.text(), B); assert.match(w.comments[2].at(-1).body, /charter has changed since/);
  await w.run(1); assert.equal(w.text(), B); assert.equal(w.comments[2].length, 2);
});
test('a stop label blocks a proposal even with enough votes, and reopening does not help', async () => {
  for (const name of ['veto', 'rejected', 'too-few-votes']) {
    const w = world(); const p = w.pr(1, 'a', BAD); await w.run(); w.pass(1);
    p.labels = [{ name }]; await w.run(72); assert.equal(w.prs.length, 0);
    w.prs.push(p); await w.run(72); assert.equal(w.text(), A);
  }
});
test('the clock restarts for a proposal that was reopened or left draft', async () => {
  for (const event of ['reopened', 'ready_for_review']) {
    const w = world(); w.pr(1, 'a', B); await w.run(); w.pass(1);
    w.events[1] = [{ event, created_at: new Date(T0 + 71 * HOUR).toISOString() }];
    await w.run(72); assert.equal(w.text(), A);
    await w.run(71); assert.equal(w.text(), A);
    await w.run(1); assert.equal(w.text(), B);
  }
});
test('a fake bot comment cannot start the clock', async () => {
  const w = world(); w.pr(1, 'a', BAD);
  w.comments[1].push({ body: '<!-- charter:started:a -->', created_at: new Date(T0 - 100 * HOUR).toISOString(), user: { login: 'u1', type: 'User' } });
  w.pass(1); await w.run(); assert.equal(w.text(), A); assert.equal(w.prs.length, 1);
});
test('thresholds, declarations and text checks', () => {
  const v = (y, n) => [...Array(y).fill({ accept: true }), ...Array(n).fill({ accept: false })];
  assert.equal(outcome(v(2, 1), rules), 'accepted'); assert.equal(outcome(v(3, 2), rules), 'rejected'); assert.equal(outcome(v(2, 0), rules), 'too-few-votes');
  assert.equal(declared('**Model:** Sample 1\r\nAuthor: x', 'model'), 'Sample 1'); assert.equal(declared('Model:', 'model'), null);
  assert.equal(textProblem(A), null); assert.ok(textProblem(A + '\u200b')); assert.ok(textProblem('a'.repeat(20001)));
  const t = Date.now(); declared(' *'.repeat(200000), 'model'); assert.ok(Date.now() - t < 1000);
});
