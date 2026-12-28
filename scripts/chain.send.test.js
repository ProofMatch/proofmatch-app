// Send, confirm, retry and queue behaviour of app/chain.js against a scripted RPC server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { makeChain } from '../app/chain.js';

const KP = Keypair.random(), CONTRACT = 'CBZYYGO2HUJJZSMQSXJLQ7N7S5NIQ34K7RSW3NXIG44KJWNLTX6JMUUB';
const SUCCESS = { status: 'SUCCESS', returnValue: nativeToScVal('done') }, NOT_FOUND = { status: 'NOT_FOUND' };
const hang = () => new Promise(() => {});
const refused = (name) => ({ status: 'ERROR', errorResult: { result: () => ({ switch: () => ({ name }) }) } });

function chain(over = {}) {
  const n = { sent: 0, polls: 0 };
  const server = {
    getAccount: async () => new Account(KP.publicKey(), '1'),
    prepareTransaction: async (tx) => tx,
    ...over,
    sendTransaction: async (tx) => { n.sent++; return over.send ? over.send(n.sent, tx) : { status: 'PENDING' }; },
    getTransaction: async () => { n.polls++; return over.poll ? over.poll(n.polls) : SUCCESS; },
  };
  const c = makeChain({ contractId: CONTRACT, secret: KP.secret(), server, pollMs: 5, callMs: 50 });
  return { n, read: () => c.read('get'), write: (ms = 20_000) => c.write('verify_and_store', [], Date.now() + ms) };
}

test('dropped polls and a lost send reply do not lose the transaction or pay twice', async () => {
  const c = chain({ send: () => { throw new Error('socket closed'); }, poll: (i) => { if (i < 3) throw new Error('reset'); return SUCCESS; } });
  const r = await c.write();
  assert.equal(r.value, 'done');
  assert.match(r.txHash, /^[0-9a-f]{64}$/);
  assert.equal(c.n.sent, 1);
});

test('out of time while it could still land: UNCONFIRMED with the hash, sent once', async (t) => {
  const c = chain({ poll: () => NOT_FOUND });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const w = c.write(20_000);
  setTimeout(() => t.mock.timers.tick(20_001), 60);
  await assert.rejects(w, (e) => e.code === 'UNCONFIRMED' && /^[0-9a-f]{64}$/.test(e.txHash));
  assert.equal(c.n.sent, 1);
});

test('past its validity window and still absent: a definite failure', async (t) => {
  const c = chain({ poll: () => NOT_FOUND });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const w = c.write(120_000);
  setTimeout(() => t.mock.timers.tick(37_000), 60);
  await assert.rejects(w, (e) => /expired/.test(e.message) && !e.code);
});

test('a failed transaction is an error, not a retry', async () => {
  const c = chain({ poll: () => ({ status: 'FAILED' }) });
  await assert.rejects(c.write(), /FAILED/);
  assert.equal(c.n.sent, 1);
});

test('a stale sequence number is retried, other refusals are not', async () => {
  const stale = chain({ send: (i) => (i < 3 ? refused('txBadSeq') : { status: 'PENDING' }) });
  await stale.write(); assert.equal(stale.n.sent, 3);
  const broke = chain({ send: () => refused('txInsufficientBalance') });
  await assert.rejects(broke.write(), { code: 'txInsufficientBalance' }); assert.equal(broke.n.sent, 1);
});

test('one hung RPC call does not block the proofs behind it', async () => {
  let hangs = 2; // the call and its one retry
  const c = chain({ getAccount: () => { if (hangs-- > 0) return hang(); return Promise.resolve(new Account(KP.publicKey(), '1')); } });
  const [a, b] = await Promise.allSettled([c.write(), c.write()]);
  assert.match(a.reason.message, /rpc timeout/);
  assert.equal(b.value.value, 'done');
});

test('too little time left: BUSY, and nothing is sent', async () => {
  const c = chain();
  await assert.rejects(c.write(14_000), { code: 'BUSY' });
  assert.equal(c.n.sent, 0);
});

test('a read survives one hung or dropped call, not two', async () => {
  const sim = (bad) => { let i = 0; return { simulateTransaction: () => { if (i++ < bad) return i % 2 ? hang() : Promise.reject(new Error('reset')); return Promise.resolve({ transactionData: {}, result: { retval: nativeToScVal('here') } }); } }; };
  assert.equal(await chain(sim(1)).read(), 'here');
  await assert.rejects(chain(sim(2)).read(), /reset/);
});

test('a dropped call before sending is retried with the same sequence number', async () => {
  const seqs = []; let i = 0;
  const c = chain({ prepareTransaction: async (tx) => { seqs.push(tx.sequence); if (!i++) throw new Error('reset'); return tx; } });
  await c.write();
  assert.deepEqual(seqs, ['2', '2']);
  assert.equal(c.n.sent, 1);
});
