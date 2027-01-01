for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  const label = b.textContent, source = document.getElementById(b.dataset.copy);
  try { await navigator.clipboard.writeText(source.textContent); b.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren(source); b.textContent = 'Selected, press Ctrl+C'; }
  setTimeout(() => { b.textContent = label; }, 2500);
});
