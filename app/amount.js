// Exact decimal <-> stroops (7 dp). No floats anywhere near the threshold boundary. Shared by server and browser.
const MAX_U64 = (1n << 64n) - 1n;

export function toStroops(s) {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(s).trim());
  if (!m) throw new Error('amount must be a non-negative decimal with at most 7 places');
  const v = BigInt(m[1]) * 10_000_000n + BigInt((m[2] || '').padEnd(7, '0'));
  if (v > MAX_U64) throw new Error('amount exceeds 64 bits');
  return v;
}

export function fmt(stroops) {
  const s = BigInt(stroops), f = (s % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return (s / 10_000_000n).toLocaleString('en-US') + (f ? '.' + f : '');
}

// What a person typed -> stroops, or null. Commas count only as thousands separators: reading "1,5" as 15, or "0,500" as 500, would
// publish the wrong amount for good.
export function parseAmount(text) {
  const s = String(text).trim();
  if (s.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) return null;
  try { return toStroops(s.replace(/,/g, '')) || null; } catch { return null; }
}
