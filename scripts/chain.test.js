// app/chain.js against a scripted RPC server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Asset, Contract, Keypair, Networks, Operation, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { makeChain, termsScVal } from '../app/chain.js';
import { decode, encode } from '../app/terms.js';

const OURS = 'CBRTFKNLHKJN6EBDC353IHZ3SBL3UBRD6UV3D4APRD34BKLOGTBYU3BL', OTHER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const A = Keypair.random(), W = Keypair.random();
const terms = decode(encode({ worker: W.publicKey(), amount: 10n, period: 60, note: 'Job' }));
const chain = (server) => makeChain({ contractId: OURS, server, pollMs: 5, callMs: 50, waitMs: 200 });
const signed = (op) => { const t = new TransactionBuilder(new Account(A.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(300).build(); t.sign(A); return t.toXDR(); };
const ours = signed(new Contract(OURS).call('lock', termsScVal(terms)));
const entry = (kp) => ({ val: { type: 'account', account: { accountId: kp.xdrAccountId(), seqNum: 7n } } });

test('relays only calls to our contract', async () => {
  let sent = 0; const c = chain({ sendTransaction: async () => { sent++; return { status: 'PENDING' }; } });
  for (const bad of [signed(new Contract(OTHER).call('lock')), signed(Operation.payment({ destination: W.publicKey(), asset: Asset.native(), amount: '1' })), 'junk', '']) await assert.rejects(c.submit(bad), { code: 'not_ours' });
  assert.equal(sent, 0);
});

test('a refusal on-chain is reported with its hash, not as an error', async () => {
  const r = await chain({ sendTransaction: async () => ({ status: 'PENDING' }), getTransaction: async () => ({ status: 'FAILED' }) }).submit(ours);
  assert.equal(r.result, 'refused'); assert.match(r.hash, /^[0-9a-f]{64}$/);
});

test('a lost send reply and dropped polls still end in the real outcome', async () => {
  let i = 0;
  const r = await chain({ sendTransaction: async () => { throw new Error('reset'); }, getTransaction: async () => { if (i++ < 3) throw new Error('reset'); return { status: 'SUCCESS' }; } }).submit(ours);
  assert.equal(r.result, 'done');
});

test('slow or hung network: pending, never "failed"', async () => {
  for (const getTransaction of [async () => ({ status: 'NOT_FOUND' }), () => new Promise(() => {})]) assert.equal((await chain({ sendTransaction: async () => ({ status: 'PENDING' }), getTransaction }).submit(ours)).result, 'pending');
});

test('refused before running: busy or not accepted', async () => {
  const real = xdr.TransactionResult.fromXDR(Buffer.from('0000000000000000fffffffb00000000', 'hex'));
  await assert.rejects(chain({ sendTransaction: async () => ({ status: 'TRY_AGAIN_LATER' }) }).submit(ours), { code: 'busy' });
  await assert.rejects(chain({ sendTransaction: async () => ({ status: 'ERROR', errorResult: real }) }).submit(ours), (e) => e.code === 'not_accepted' && /txBadSeq/.test(e.message));
});

test('missing wallets are told apart, and a dropped connection is neither', async () => {
  const c = (entries) => chain({ getLedgerEntries: async () => ({ entries }) });
  await assert.rejects(c([entry(W)]).prepare('lock', A.publicKey(), terms), { code: 'account_missing' });
  await assert.rejects(c([entry(A)]).prepare('lock', A.publicKey(), terms), { code: 'worker_missing' });
  await assert.rejects(chain({ getLedgerEntries: async () => { throw new Error('reset'); } }).prepare('lock', A.publicKey(), terms), (e) => !e.code);
});

test('contract errors become reasons', async () => {
  const c = (n) => chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ error: `HostError: Error(Contract, #${n})`, events: [] }) });
  for (const [n, code] of [[10, 'not_enough'], [102, 'already_locked'], [107, 'too_early']]) await assert.rejects(c(n).prepare('lock', A.publicKey(), terms), { code });
});

test('a node with trouble is asked once more; a contract refusal is not', async () => {
  const sim = async (errors) => { let n = 0; await chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ error: errors[Math.min(n++, errors.length - 1)], events: [] }) }).prepare('lock', A.publicKey(), terms).catch(() => {}); return n; };
  assert.equal(await sim(['could not query captive core']), 2);
  assert.equal(await sim(['HostError: Error(Contract, #102)']), 1);
});

test('a worker who signs is looked up once: the network rejects a repeated key', async () => {
  let asked; await chain({ getLedgerEntries: async (...keys) => { asked = keys.length; return { entries: [entry(W)] }; }, simulateTransaction: async () => ({ error: 'HostError: Error(Contract, #103)', events: [] }) }).prepare('give_back', W.publicKey(), terms).catch(() => {});
  assert.equal(asked, 1);
});
