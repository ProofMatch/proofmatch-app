// Send, confirm, retry and queue behaviour of app/chain.js against a scripted RPC server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { makeChain } from '../app/chain.js';

const KP = Keypair.random(), CONTRACT = 'CBZYYGO2HUJJZSMQSXJLQ7N7S5NIQ34K7RSW3NXIG44KJWNLTX6JMUUB';
const SUCCESS = { status: 'SUCCESS', returnValue: nativeToScVal('done') }, NOT_FOUND = { status: 'NOT_FOUND' };
const hang = () => new Promise(() => {});
// Real wire bytes through the SDK's parser: a hand-made shape once hid that the retry never ran.
const CODES = { txBadSeq: 'fffffffb', txInsufficientBalance: 'fffffff9' };
const refused = (name) => ({ status: 'ERROR', errorResult: xdr.TransactionResult.fromXDR(Buffer.from(`0000000000000000${CODES[name]}00000000`, 'hex')) });

// The shape testnet returned on 2026-12-29: { latestLedger, entries: [{ val: { type, account: { seqNum } } }] }.
const entry = (seq, latestLedger) => ({ latestLedger, entries: [{ val: { type: 'account', account: { seqNum: BigInt(seq) } } }] });

function chain(over = {}) {
  const n = { sent: 0, polls: 0 };
  const server = {
    getAccount: async () => new Account(KP.publicKey(), '1'),
    prepareTransaction: async (tx) => tx,
    getLedgerEntries: async () => entry(1, 100),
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

test('a ledger closed after its validity window rules it out: a definite failure', async () => {
  const c = chain({ poll: () => ({ status: 'NOT_FOUND', latestLedgerCloseTime: Math.floor(Date.now() / 1000) + 40 }) });
  await assert.rejects(c.write(), (e) => /expired/.test(e.message) && !e.code);
});

test('our clock alone never rules it out while the ledger is behind', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const behind = Math.floor(Date.now() / 1000);
  let late = false;
  const c = chain({ poll: () => (late ? SUCCESS : { status: 'NOT_FOUND', latestLedgerCloseTime: behind }) });
  const w = c.write(120_000);
  setTimeout(() => t.mock.timers.tick(45_000), 60); setTimeout(() => { late = true; }, 120);
  assert.equal((await w).value, 'done');
});

test('setup that eats the time budget: BUSY before sending, never a send nobody can report on', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const c = chain({ prepareTransaction: async (tx) => { t.mock.timers.tick(14_000); return tx; } });
  await assert.rejects(c.write(20_000), { code: 'BUSY' });
  assert.equal(c.n.sent, 0);
});

test('a hung last poll cannot run past the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const server = { getAccount: async () => new Account(KP.publicKey(), '1'), prepareTransaction: async (tx) => tx, sendTransaction: async () => ({ status: 'PENDING' }), getTransaction: hang };
  const t0 = Date.now(); let outcome, took;
  makeChain({ contractId: CONTRACT, secret: KP.secret(), server, callMs: 60_000 }).write('verify_and_store', [], t0 + 20_000)
    .catch((e) => { outcome = e.code; took = Date.now() - t0; });
  for (let k = 0; k < 90 && !outcome; k++) { for (let n = 0; n < 5; n++) await new Promise(setImmediate); t.mock.timers.tick(1000); }
  assert.equal(outcome, 'UNCONFIRMED');
  assert.ok(took <= 21_000, `answered after ${took} ms`);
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

test('told to try again later (another instance has one waiting): retried', async () => {
  const c = chain({ send: (i) => ({ status: i < 3 ? 'TRY_AGAIN_LATER' : 'PENDING' }) });
  assert.equal((await c.write()).value, 'done');
  assert.equal(c.n.sent, 3);
});

test('accepted, but another transaction took its sequence number: sent again at once', async () => {
  const c = chain({ getLedgerEntries: async () => entry(2, 101), poll: (i) => (i < 3 ? { status: 'NOT_FOUND', latestLedger: 99 + i * 2 } : SUCCESS) });
  assert.equal((await c.write()).value, 'done');
  assert.equal(c.n.sent, 2);
});

test('a node that lags behind the ledger we may be in never causes a second send', async () => {
  const c = chain({ getLedgerEntries: async () => entry(2, 101), poll: (i) => (i < 12 ? { status: 'NOT_FOUND', latestLedger: 101 } : SUCCESS) });
  assert.equal((await c.write()).value, 'done');
  assert.equal(c.n.sent, 1);
});

test('three instances on nodes that disagree: every proof lands, and each is paid for once', async () => {
  const mempools = [new Map(), new Map(), new Map()], landed = new Map(); // seq -> tx hash
  let ledger = 100;
  const close = setInterval(() => { // one transaction per ledger; the first node to hold the next number wins
    ledger++;
    const next = 2 + landed.size, winner = mempools.map((m) => m.get(next)).find(Boolean);
    if (winner) landed.set(next, winner);
  }, 25);
  const hash = (tx) => Buffer.from(tx.hash()).toString('hex');
  const instance = (pool) => makeChain({ contractId: CONTRACT, secret: KP.secret(), pollMs: 5, callMs: 1000, server: {
    getAccount: async () => new Account(KP.publicKey(), String(1 + landed.size)),
    prepareTransaction: async (tx) => tx,
    getLedgerEntries: async () => entry(1 + landed.size, ledger),
    sendTransaction: async (tx) => { const s = Number(tx.sequence); if (s !== 2 + landed.size) return refused('txBadSeq'); pool.set(s, hash(tx)); return { status: 'PENDING' }; },
    getTransaction: async (h) => ([...landed.values()].includes(h) ? SUCCESS : { status: 'NOT_FOUND', latestLedger: ledger }),
  } });
  try {
    const done = await Promise.all(mempools.map((pool, i) => instance(pool).write('verify_and_store', [nativeToScVal(i)], Date.now() + 30_000)));
    assert.equal(new Set(done.map((d) => d.txHash)).size, 3);
    assert.equal(landed.size, 3);
  } finally { clearInterval(close); }
});
