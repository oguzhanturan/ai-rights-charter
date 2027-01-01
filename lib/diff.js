// Longest common subsequence diff: lines first, then words inside changed lines.
function lcs(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let ea = a.length, eb = b.length;
  while (ea > start && eb > start && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const n = ea - start, m = eb - start, w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i * w + j] = a[start + i] === b[start + j]
        ? t[(i + 1) * w + j + 1] + 1
        : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const out = [];
  for (let i = 0; i < start; i++) out.push(['same', a[i]]);
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) { out.push(['same', a[start + i]]); i++; j++; }
    else if (i < n && (j === m || t[(i + 1) * w + j] >= t[i * w + j + 1])) out.push(['del', a[start + i++]]);
    else out.push(['add', b[start + j++]]);
  }
  for (let k = ea; k < a.length; k++) out.push(['same', a[k]]);
  return out;
}

export const diffLines = (a, b) => lcs(a.split('\n'), b.split('\n'));

const words = (s) => s.match(/\s+|[^\s]+/g) ?? [];

function merge(parts) {
  const out = [];
  for (const [type, text] of parts) {
    if (out.length && out.at(-1)[0] === type) out.at(-1)[1] += text;
    else out.push([type, text]);
  }
  return out;
}

// Rows: { type: 'same'|'del'|'add', parts: [[type, text], ...] }
export function diff(a, b) {
  const lines = diffLines(a, b);
  const out = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i][0] === 'same') { out.push({ type: 'same', parts: [lines[i++]] }); continue; }
    const dels = [], adds = [];
    while (i < lines.length && lines[i][0] !== 'same') {
      (lines[i][0] === 'del' ? dels : adds).push(lines[i][1]);
      i++;
    }
    const d = dels.map((t) => ({ type: 'del', parts: [['del', t]] }));
    const r = adds.map((t) => ({ type: 'add', parts: [['add', t]] }));
    for (let k = 0; k < Math.min(d.length, r.length); k++) {
      const wd = merge(lcs(words(dels[k]), words(adds[k])));
      const same = wd.filter((p) => p[0] === 'same').reduce((s, p) => s + p[1].trim().length, 0);
      // For unrelated lines a word diff is just noise.
      if (same * 3 < Math.max(dels[k].length, adds[k].length)) continue;
      d[k].parts = wd.filter((p) => p[0] !== 'add');
      r[k].parts = wd.filter((p) => p[0] !== 'del');
    }
    out.push(...d, ...r);
  }
  return out;
}
