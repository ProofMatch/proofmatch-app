import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toStroops, g2 } from '../app/zk.js';

test('toStroops is exact', () => {
  assert.equal(toStroops('123.4567891'), 1234567891n);
  assert.equal(toStroops('0.0000001'), 1n);
  assert.equal(toStroops('1000'), 10_000_000_000n);
  assert.throws(() => toStroops('1.23456789'));
  assert.throws(() => toStroops('-1'));
  assert.throws(() => toStroops('1e5'));
  assert.throws(() => toStroops('99999999999999'));
});

test('g2 orders c1 before c0', () => {
  const h = g2([['1', '2'], ['3', '4'], ['1', '0']]);
  assert.equal(h.length, 384);
  assert.equal(BigInt('0x' + h.slice(0, 96)), 2n);
  assert.equal(BigInt('0x' + h.slice(96, 192)), 1n);
});
