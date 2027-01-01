const left = (ms) => {
  if (ms <= 0) return 'Voting closed, counting soon';
  const s = Math.floor(ms / 1000), p = (n) => String(n).padStart(2, '0');
  return `Closes in ${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};
const ago = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return m < 1 ? 'Updated just now' : m < 60 ? `Updated ${m} min ago` : `Updated ${Math.floor(m / 60)} h ago`; };
const tick = () => {
  for (const e of document.querySelectorAll('[data-closes]')) e.textContent = left(Date.parse(e.dataset.closes) - Date.now());
  for (const e of document.querySelectorAll('[data-updated]')) e.textContent = ago(Date.now() - Date.parse(e.dataset.updated));
};
const refresh = async () => {
  if (document.hidden) return;
  try {
    const r = await fetch('live.html', { cache: 'no-cache' });
    if (!r.ok) return;
    const next = new DOMParser().parseFromString(await r.text(), 'text/html').getElementById('board');
    const board = document.getElementById('board'), stamp = (e) => e.querySelector('[data-updated]')?.dataset.updated;
    if (next && stamp(next) !== stamp(board)) { board.replaceWith(next); tick(); }
  } catch { /* offline: keep showing the last data, its age is visible */ }
};
tick(); setInterval(tick, 1000); setInterval(refresh, 60_000);
document.addEventListener('visibilitychange', refresh);
