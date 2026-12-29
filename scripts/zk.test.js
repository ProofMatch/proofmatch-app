import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g2 } from '../app/zk.js';
import { toStroops, parseAmount, fmt } from '../app/amount.js';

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

test('fmt is exact and round-trips', () => {
  assert.equal(fmt(10_000_000_000n), '1,000');
  assert.equal(fmt('1'), '0.0000001');
  assert.equal(toStroops(fmt(18446744073709551615n).replace(/,/g, '')), 18446744073709551615n);
});

test('typed amounts: a decimal comma is refused, never misread', () => {
  for (const [text, want] of [['1500', 15_000_000_000n], ['1,500', 15_000_000_000n], [' 12,345,678.5 ', 123_456_785_000_000n], ['0.5', 5_000_000n]]) assert.equal(parseAmount(text), want, text);
  for (const bad of ['1,5', '0,5', '0,500', '00,500', '1000,50', '1.500,00', '1,50,000', ',', '', '0', 'abc', '-1', '1e5']) assert.equal(parseAmount(bad), null, bad);
});
