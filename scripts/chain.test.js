// app/chain.js against a scripted RPC server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Address, Asset, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ACTIONS, makeChain, termsScVal } from '../app/chain.js';
import { decode, encode } from '../app/terms.js';

const OURS = 'CBRTFKNLHKJN6EBDC353IHZ3SBL3UBRD6UV3D4APRD34BKLOGTBYU3BL', OTHER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const A = Keypair.random(), W = Keypair.random();
const terms = decode(encode({ worker: W.publicKey(), amount: 10n, steps: 3, period: 60, note: 'Job' }));
const chain = (server) => makeChain({ contractId: OURS, server, pollMs: 5, callMs: 50, waitMs: 200 });
const signed = (op) => { const t = new TransactionBuilder(new Account(A.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(300).build(); t.sign(A); return t.toXDR(); };
const ours = signed(new Contract(OURS).call('start', termsScVal(terms)));
const entry = (kp) => ({ val: { type: 'account', account: { accountId: kp.xdrAccountId(), seqNum: 7n } } });

test('relays only calls to our contract', async () => {
  let sent = 0; const c = chain({ sendTransaction: async () => { sent++; return { status: 'PENDING' }; } });
  for (const bad of [signed(new Contract(OTHER).call('start')), signed(Operation.payment({ destination: W.publicKey(), asset: Asset.native(), amount: '1' })), 'junk', '']) await assert.rejects(c.submit(bad), { code: 'not_ours' });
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

test('a payment Stellar never received is sent again, and only until it is received', async () => {
  let sends = 0, polls = 0;
  const r = await chain({ sendTransaction: async () => { if (++sends < 3) throw new Error('timeout'); return { status: 'PENDING' }; }, getTransaction: async () => (sends >= 3 && ++polls > 4 ? { status: 'SUCCESS' } : { status: 'NOT_FOUND' }) }).submit(ours);
  assert.equal(r.result, 'done'); assert.equal(sends, 3);
  // Once it may have arrived, a "no" to the repeat proves nothing: keep looking.
  let first = true; const again = await chain({ sendTransaction: async () => { if (first) { first = false; throw new Error('timeout'); } return { status: 'ERROR' }; }, getTransaction: async () => ({ status: 'NOT_FOUND' }) }).submit(ours);
  assert.equal(again.result, 'pending');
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
  await assert.rejects(c([entry(W)]).prepare('start', A.publicKey(), terms), { code: 'account_missing' });
  await assert.rejects(c([entry(A)]).prepare('start', A.publicKey(), terms), { code: 'worker_missing' });
  await assert.rejects(chain({ getLedgerEntries: async () => { throw new Error('reset'); } }).prepare('start', A.publicKey(), terms), (e) => !e.code);
});

test('contract errors become reasons', async () => {
  const c = (n) => chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ error: `HostError: Error(Contract, #${n})`, events: [] }) });
  for (const [n, code] of [[10, 'not_enough'], [102, 'already_started'], [105, 'not_funded'], [109, 'too_early'], [111, 'already_going']]) await assert.rejects(c(n).prepare('start', A.publicKey(), terms), { code });
});

test('a node with trouble is asked once more; a contract refusal is not', async () => {
  const sim = async (errors) => { let n = 0; await chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ error: errors[Math.min(n++, errors.length - 1)], events: [] }) }).prepare('start', A.publicKey(), terms).catch(() => {}); return n; };
  assert.equal(await sim(['could not query captive core']), 2);
  assert.equal(await sim(['HostError: Error(Contract, #102)']), 1);
});

test('a worker who signs is looked up once: the network rejects a repeated key', async () => {
  let asked; await chain({ getLedgerEntries: async (...keys) => { asked = keys.length; return { entries: [entry(W)] }; }, simulateTransaction: async () => ({ error: 'HostError: Error(Contract, #103)', events: [] }) }).prepare('deliver', W.publicKey(), terms).catch(() => {});
  assert.equal(asked, 1);
});

test('a job is read as what it is, with the ledger it was read at', async () => {
  const map = (o) => xdr.ScVal.scvMap(Object.entries(o).map(([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val }))), u32 = (n) => nativeToScVal(n, { type: 'u32' }), i128 = (n) => nativeToScVal(n, { type: 'i128' });
  for (const [s, stage] of [[1, 'working'], [2, 'review'], [3, 'disputed']]) for (const [f, flow] of [[1, 'going'], [2, 'paused'], [3, 'stopped'], [4, 'over']]) {
    const retval = map({ by: nativeToScVal(9n, { type: 'u64' }), client: new Address(A.publicKey()).toScVal(), done: u32(1), earned: i128(10n), flow: u32(f), funded: u32(2), owed_client: i128(0n), owed_worker: i128(5n), stage: u32(s) });
    assert.deepEqual(await chain({ simulateTransaction: async () => ({ latestLedger: 77, transactionData: {}, result: { retval } }) }).get(terms), { ledger: 77, job: { client: A.publicKey(), stage, flow, by: 9, funded: 2, done: 1, earned: '10', owedWorker: '5', owedClient: '0' } });
  }
  assert.deepEqual(await chain({ simulateTransaction: async () => ({ latestLedger: 78, transactionData: {}, result: { retval: xdr.ScVal.scvVoid() } }) }).get(terms), { ledger: 78, job: null });
});

test('each action calls the right function with the right arguments', async () => {
  const c = chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ id: '1', latestLedger: 1, events: [], _parsed: true, minResourceFee: '100', transactionData: new SorobanDataBuilder(), result: { auth: [], retval: xdr.ScVal.scvVoid() } }) });
  for (const action of ACTIONS) {
    const tx = TransactionBuilder.fromXDR(await c.prepare(action, A.publicKey(), terms, 2), Networks.TESTNET), call = tx.operations[0].func.invokeContract, args = call.args.map(scValToNative);
    assert.equal(String(call.functionName), action); assert.equal(tx.source, A.publicKey()); const named = ['approve', 'object'].includes(action) ? [2] : []; if (named.length) assert.deepEqual(args.splice(-1), named); assert.equal(args.at(-1).worker, W.publicKey()); assert.deepEqual(args.slice(0, -1), action === 'start' ? [A.publicKey()] : []);
  }
});

test('a node that asks for an absurd fee is refused', async () => {
  const c = (fee) => chain({ getLedgerEntries: async () => ({ entries: [entry(A), entry(W)] }), simulateTransaction: async () => ({ id: '1', latestLedger: 1, events: [], _parsed: true, minResourceFee: fee, transactionData: new SorobanDataBuilder().setResourceFee(fee), result: { auth: [], retval: xdr.ScVal.scvVoid() } }) }).prepare('start', A.publicKey(), terms);
  await c('1500000'); await assert.rejects(c('900000000'), (e) => !e.code && /fee too high/.test(e.message));
});

test('a repeat of the same transaction is followed, two operations are refused, a missing worker only stops starting', async () => {
  assert.equal((await chain({ sendTransaction: async () => ({ status: 'DUPLICATE' }), getTransaction: async () => ({ status: 'SUCCESS' }) }).submit(ours)).result, 'done');
  const op = () => new Contract(OURS).call('start', termsScVal(terms)), two = new TransactionBuilder(new Account(A.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(op()).addOperation(op()).setTimeout(300).build();
  two.sign(A); await assert.rejects(chain({}).submit(two.toXDR()), { code: 'not_ours' });
  await assert.rejects(chain({ getLedgerEntries: async () => ({ entries: [entry(A)] }), simulateTransaction: async () => ({ error: 'Error(Contract, #104)', events: [] }) }).prepare('approve', A.publicKey(), terms), { code: 'finished' });
});
