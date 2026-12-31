// Share sheet on phones, clipboard elsewhere.
export function wireShare(button, getUrl) {
  const label = navigator.share ? 'Share link' : 'Copy link';
  button.textContent = label;
  button.onclick = async () => {
    if (navigator.share) { try { return await navigator.share({ title: 'Lock my payment on ProofMatch', url: getUrl() }); } catch (e) { if (e.name === 'AbortError') return; } }
    copy(button, getUrl());
  };
}
export async function copy(button, text) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; const live = document.getElementById('live'); if (live) live.textContent = 'Copied'; } catch { prompt('Copy this:', text); return; }
  setTimeout(() => { button.textContent = label; const live = document.getElementById('live'); if (live?.textContent === 'Copied') live.textContent = ''; }, 2500);
}
