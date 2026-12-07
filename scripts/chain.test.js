import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scValToNative } from '@stellar/stellar-sdk';
import { proofScVal, u64 } from '../app/chain.js';

test('proofScVal is a symbol-keyed map a,b,c with 96/192/96-byte values', () => {
  const n = scValToNative(proofScVal({ a: '11'.repeat(96), b: '22'.repeat(192), c: '33'.repeat(96) }));
  assert.deepEqual(Object.keys(n), ['a', 'b', 'c']);
  assert.deepEqual([n.a.length, n.b.length, n.c.length], [96, 192, 96]);
  assert.equal(n.b[0], 0x22);
});

test('u64 keeps full 64-bit precision', () => {
  assert.equal(scValToNative(u64(18446744073709551615n)), 18446744073709551615n);
});
