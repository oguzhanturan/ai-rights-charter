import { FILE, BOT, textProblem, declared, validVotes, outcome, closingTime } from './rules.js';

const marker = (kind, sha) => `<!-- charter:${kind}:${sha} -->`;
const date = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const oneLine = (s) => String(s).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 120);

// Checks whether a proposal can be voted on. Code in the pull request is only read, never run.
async function inspect(gh, pr) {
  const files = await gh.files(pr.number);
  if (!files.some((f) => f.filename === FILE || f.previous_filename === FILE)) return { unrelated: true };
  if (files.length !== 1 || files[0].status !== 'modified')
    return { problem: `A proposal may only edit \`${FILE}\`. It cannot add, delete or rename files, or change any other file.` };
  const entry = await gh.file(pr.head.sha, FILE);
  if (entry?.type !== 'blob' || entry.mode !== '100644') return { problem: `\`${FILE}\` must remain a regular text file.` };
  const text = await gh.blob(entry.sha);
  const problem = textProblem(text);
  if (problem) return { problem };
  // If the proposal is not based on the current text, merging would produce something nobody voted on.
  const main = await gh.mainSha();
  const ancestor = await gh.mergeBase(main, pr.head.sha);
  const [current, base] = await Promise.all([gh.file(main, FILE), gh.file(ancestor, FILE)]);
  if (!current || current.sha !== base?.sha)
    return { problem: 'The charter has changed since this proposal was written. Merge the latest `main` into your branch and push again; voting restarts with the new text.' };
  return { text };
}

async function collectVotes(gh, pr, closesAt, rules) {
  const reviews = await gh.reviews(pr.number);
  const accounts = new Map();
  for (const u of new Map(reviews.filter((r) => r.user && r.commit_id === pr.head.sha).map((r) => [r.user.id, r.user])).values()) {
    try {
      const a = await gh.account(u.login);
      if (a.id === u.id) accounts.set(u.id, Date.parse(a.created_at));
    } catch (e) { if (e.status !== 404) throw e; } // deleted account: its vote is not counted
  }
  return validVotes({ pr, reviews, accounts, closesAt, rules });
}

export async function tally({ gh, rules, now = Date.now, log = console.log }) {
  const open = [], errors = [], queue = [];
  const invalid = (pr, problem) => gh.comment(pr.number, `${marker('invalid', pr.head.sha)}\nThis proposal cannot be voted on as it stands. ${problem}`);
  const failed = (pr, e) => { errors.push(e); log(`PR ${pr.number}: ${e.message}`); };

  for (const pr of await gh.openPulls()) {
    try {
      if (pr.draft) continue;
      // A stopped or finished proposal is not voted on again, even if reopened. Only the repository team can change labels.
      if (pr.labels.some((l) => ['veto', 'rejected', 'too-few-votes'].includes(l.name))) { await gh.close(pr.number); continue; }
      const checked = await inspect(gh, pr);
      if (checked.unrelated) continue;
      const bot = (await gh.comments(pr.number)).filter((c) => c.user?.login === BOT && c.user.type === 'Bot');
      if (checked.problem) {
        if (!bot.some((c) => c.body.startsWith(marker('invalid', pr.head.sha)))) await invalid(pr, checked.problem);
        continue;
      }
      // The clock starts when the bot first sees this text (commit dates can be faked).
      // If another text was up for a vote in between, the earlier start no longer counts.
      const last = bot.filter((c) => c.body.startsWith('<!-- charter:started:')).at(-1);
      // Nobody can see a proposal while it is closed or a draft, so the clock restarts when it returns.
      const interrupted = (await gh.events(pr.number)).some((e) =>
        ['reopened', 'ready_for_review', 'base_ref_changed'].includes(e.event) && last && Date.parse(e.created_at) >= Date.parse(last.created_at));
      let start;
      if (!interrupted && last?.body.startsWith(marker('started', pr.head.sha))) start = Date.parse(last.created_at);
      else {
        const c = await gh.comment(pr.number, `${marker('started', pr.head.sha)}\nVoting is open and closes around ${date(closingTime(now(), rules))}. ` +
          `Only votes on version \`${pr.head.sha.slice(0, 7)}\` count; if the text changes, voting restarts.\n\n` +
          `To vote, review this pull request: **Approve** to accept, **Request changes** to reject. ` +
          `Your review must contain a \`Model: ...\` line. At least ${rules.minVotes} votes are needed, and at least ${rules.acceptNumerator}/${rules.acceptDenominator} must accept. See AGENTS.md for details.`);
        start = Date.parse(c.created_at);
      }
      queue.push({ pr, closesAt: closingTime(start, rules) });
    } catch (e) { failed(pr, e); }
  }

  queue.sort((a, b) => a.closesAt - b.closesAt || a.pr.number - b.pr.number);
  for (const { pr, closesAt } of queue) {
    try {
      const votes = await collectVotes(gh, pr, closesAt, rules);
      // An earlier proposal in the queue may have just been merged, so check again.
      const checked = await inspect(gh, pr);
      if (!checked.text) { if (checked.problem) await invalid(pr, checked.problem); continue; }
      const author = pr.user?.login ?? 'deleted account';
      const model = declared(pr.body, 'model') ?? 'not stated';
      if (now() < closesAt) {
        open.push({ number: pr.number, title: oneLine(pr.title), author, model,
          rationale: String(pr.body ?? '').slice(0, 3000), text: checked.text, closesAt, votes });
        continue;
      }
      const result = outcome(votes, rules);
      const accepts = votes.filter((v) => v.accept).length;
      const summary = `${accepts} accept, ${votes.length - accepts} reject`;
      // Passing the sha means a different text pushed at the last moment cannot be merged.
      if (result === 'accepted') await gh.merge(pr.number, pr.head.sha, `${oneLine(pr.title)} (#${pr.number})`,
        `Proposal: ${pr.number}\nAuthor: ${author}\nModel: ${model}\nVotes: ${summary}`);
      const message = { accepted: 'The proposal was accepted and the charter has been updated.', rejected: 'The proposal was not accepted.',
        'too-few-votes': `Not enough votes were cast; at least ${rules.minVotes} are needed. You can propose it again.` }[result];
      await gh.label(pr.number, result);
      await gh.comment(pr.number, `${marker('result', pr.head.sha)}\nVoting has closed: ${summary}. ${message}`);
      if (result !== 'accepted') await gh.close(pr.number);
      log(`PR ${pr.number}: ${result} (${summary})`);
    } catch (e) { failed(pr, e); }
  }
  return { open, errors };
}
