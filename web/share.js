// Share sheet on phones, clipboard elsewhere.
export function wireShare(button, getUrl) {
  const label = navigator.share ? 'Share link' : 'Copy link';
  button.textContent = label;
  button.hidden = false;
  button.onclick = async () => {
    const url = getUrl();
    if (navigator.share) { try { return await navigator.share({ title: 'ProofMatch proof', url }); } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); button.textContent = 'Copied ✓'; } catch { button.textContent = 'Copy the link by hand'; }
    setTimeout(() => { button.textContent = label; }, 2500);
  };
}
