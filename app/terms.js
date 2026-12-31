// The whole agreement travels in the link, so the server stores nothing:
// 32 bytes worker | 8 amount per step | 1 steps | 4 period | 8 salt | the job, UTF-8. Base64url.
import { randomBytes } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';

export const MIN_PERIOD = 60, MAX_PERIOD = 30 * 86_400, MAX_STEPS = 50; // as the contract enforces them

// Shown on a page people trust with money: plain words only, no links, no control or bidi characters.
export function cleanNote(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return s && [...s].length <= 60 && /^[\p{L}\p{M}\p{N} #&'’,.()-]*$/u.test(s) && !/[^\s.]\.[^\s.]/.test(s) ? s : null;
}

export function encode({ worker, amount, steps, period, note, salt = randomBytes(8) }) {
  const head = Buffer.alloc(21);
  head.writeBigUInt64BE(amount, 0); head.writeUInt8(steps, 8); head.writeUInt32BE(period, 9); Buffer.from(salt).copy(head, 13);
  return Buffer.concat([StrKey.decodeEd25519PublicKey(worker), head, Buffer.from(note)]).toString('base64url');
}

// null for anything we would not have written ourselves: one agreement has exactly one link.
export function decode(code) {
  const b = Buffer.from(code, 'base64url');
  if (b.length < 54 || b.length > 300) return null;
  const t = { worker: StrKey.encodeEd25519PublicKey(b.subarray(0, 32)), amount: b.readBigUInt64BE(32), steps: b[40], period: b.readUInt32BE(41), salt: b.subarray(45, 53), note: b.subarray(53).toString() };
  const good = t.amount > 0n && t.steps >= 1 && t.steps <= MAX_STEPS && t.period >= MIN_PERIOD && t.period <= MAX_PERIOD && cleanNote(t.note) === t.note && encode(t) === code;
  return good ? t : null;
}
