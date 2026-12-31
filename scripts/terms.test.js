import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, scValToNative } from '@stellar/stellar-sdk';
import { cleanNote, decode, encode } from '../app/terms.js';
import { termsScVal } from '../app/chain.js';
import { fmt, parseAmount } from '../app/amount.js';

const T = { worker: Keypair.random().publicKey(), amount: 5_000_000_000n, steps: 5, period: 604_800, note: 'Logo for José, deal 42' };

test('a link carries the whole agreement', () => {
  const { salt, ...got } = decode(encode(T));
  assert.deepEqual(got, T); assert.equal(salt.length, 8);
  assert.notEqual(encode(T), encode(T), 'the same job twice is two agreements');
  const max = { ...T, amount: (1n << 64n) - 1n, steps: 50, period: 2_592_000, note: '𠮷'.repeat(60) };
  assert.equal(decode(encode(max)).note, max.note); assert.ok(encode(max).length <= 400);
});

test('one agreement has one link: anything we would not have written is refused', () => {
  const code = encode(T), raw = Buffer.from(code, 'base64url');
  const swap = (at, bytes) => { const b = Buffer.from(raw); Buffer.from(bytes).copy(b, at); return b.toString('base64url'); };
  for (const bad of ['', 'x', code.slice(0, 60), code + '=', code + '!', swap(32, Buffer.alloc(8)), swap(40, [0]), swap(40, [51]), swap(41, [0, 0, 0, 59]), swap(41, [255, 255, 255, 255]), swap(53, '<b>'), swap(53, ' '), swap(53, [0xff]), Buffer.concat([raw, Buffer.alloc(300, 'a')]).toString('base64url')]) assert.equal(decode(bad), null, bad.slice(0, 90));
});

test('the contract gets the terms with sorted keys and exact values', () => {
  const t = decode(encode(T)), n = scValToNative(termsScVal(t));
  assert.deepEqual(Object.keys(n), ['amount', 'note', 'period', 'salt', 'steps', 'worker']);
  assert.deepEqual([n.amount, n.note, n.period, n.steps, n.worker], [T.amount, T.note, 604_800n, 5, T.worker]);
});

test('jobs: plain words only, never empty', () => {
  assert.equal(cleanNote('  Logo   for Dana '), 'Logo for Dana');
  for (const bad of ['', '   ', undefined, 5, 'see evil.com', 'http://x', '<b>', 'a\u202Eb', 'a\u200Bb', 'a\nb\u0007', '💸', 'x@y', 'x'.repeat(61)]) assert.equal(cleanNote(bad), null, String(bad));
});

test('amounts: exact, and never guessed', () => {
  assert.equal(parseAmount('1,500.5'), 15_005_000_000n); assert.equal(fmt(15_005_000_000n), '1,500.5');
  for (const bad of ['1,5', '0,500', '0', '-1', '1e3', '', '0.00000001', '1844674407371']) assert.equal(parseAmount(bad), null, bad);
});
