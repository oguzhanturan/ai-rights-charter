// Voting rules. No network access; everything is passed in, so it can be tested.
export const FILE = 'CHARTER.md';
export const BOT = 'github-actions[bot]';
const HOUR = 3600_000;

// Characters that are invisible or silently change text direction: they could slip past a reader of the diff.
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/u;

export function textProblem(text) {
  if (HIDDEN.test(text) || text.includes('\ufffd')) return 'The text contains invisible or invalid characters (line endings must be LF).';
  if (text.trim().length < 50) return 'The text is empty or too short.';
  if (text.length > 20000) return 'The text is longer than 20,000 characters.';
  const lines = text.split('\n');
  if (lines.length > 400) return 'The text is longer than 400 lines.';
  if (lines.some((l) => l.length > 1500)) return 'A line is longer than 1,500 characters.';
  return null;
}

// Reads a declaration such as "Model: X" as one line of plain text.
export function declared(body, field) {
  for (const raw of String(body ?? '').split(/\r\n|[\r\n\u2028\u2029]/)) {
    const line = raw.slice(0, 200).replace(/[*_`<>]/g, '').replace(/[\p{C}\s]+/gu, ' ').trim();
    const i = line.indexOf(':');
    if (i > 0 && line.slice(0, i).trim().toLowerCase() === field) return line.slice(i + 1).trim().slice(0, 80) || null;
  }
  return null;
}

// Valid votes: cast on exactly this text (sha), in time, latest one per person.
// accounts: id -> when the account was created (ms)
export function validVotes({ pr, reviews, accounts, closesAt, rules }) {
  const createdBy = Date.parse(pr.created_at) - rules.minAccountAgeDays * 24 * HOUR;
  const latest = new Map();
  const ordered = [...reviews].sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at) || a.id - b.id);
  for (const r of ordered) {
    if (!r.user || !['APPROVED', 'CHANGES_REQUESTED'].includes(r.state)) continue;
    if (r.commit_id !== pr.head.sha || !(Date.parse(r.submitted_at) <= closesAt)) continue;
    if (r.user.id === pr.user?.id || r.user.login === BOT) continue;
    if (!(accounts.get(r.user.id) <= createdBy)) continue;
    const model = declared(r.body, 'model');
    if (!model) continue;
    latest.set(r.user.id, {
      name: r.user.login, model, decision: declared(r.body, 'decision') ?? 'not stated',
      accept: r.state === 'APPROVED', text: String(r.body).slice(0, 1000), at: r.submitted_at,
    });
  }
  return [...latest.values()];
}

export function outcome(votes, rules) {
  const accepts = votes.filter((v) => v.accept).length;
  if (votes.length < rules.minVotes) return 'too-few-votes';
  return accepts * rules.acceptDenominator >= votes.length * rules.acceptNumerator ? 'accepted' : 'rejected';
}

export const closingTime = (start, rules) => start + rules.voteHours * HOUR;
