// Talks to the contract. Holds no key: wallets sign, this only builds, checks and relays.
import { rpc, xdr, Account, Address, Contract, Keypair, Networks, StrKey, TransactionBuilder, nativeToScVal, scValToNative, BASE_FEE } from '@stellar/stellar-sdk';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_FEE = 20_000_000n; // 2 XLM. The node names the fee; a wrong or hostile one must not be able to name any fee
const SIGN_S = 300; // time to read and approve in a wallet
const NOBODY = StrKey.encodeEd25519PublicKey(Buffer.alloc(32)); // reads need a source account, not a real one
const STAGE = { 1: 'working', 2: 'review', 3: 'disputed' }, FLOW = { 1: 'going', 2: 'paused', 3: 'stopped', 4: 'over' };
// Contract errors from 101 are ours. 10 is the token's: not enough balance.
const REASONS = { 10: 'not_enough', 101: 'bad_terms', 102: 'already_started', 103: 'not_started', 104: 'finished', 105: 'not_funded', 106: 'in_review', 107: 'not_in_review', 108: 'too_late', 109: 'too_early', 110: 'already_stopped', 111: 'already_going' };
export const ACTIONS = new Set(['start', 'deliver', 'approve', 'object', 'stop', 'resume', 'give_back', 'settle', 'claim']);
export const NAMED = new Set(['approve', 'object']); // the step is part of what the client signs

const coded = (code, message = code) => Object.assign(new Error(message), { code });

// #[contracttype] struct -> ScMap with symbol keys in sorted order.
export const termsScVal = (t) => xdr.ScVal.scvMap(Object.entries({
  amount: nativeToScVal(t.amount, { type: 'i128' }), note: xdr.ScVal.scvString(t.note), period: nativeToScVal(BigInt(t.period), { type: 'u64' }),
  salt: xdr.ScVal.scvBytes(t.salt), steps: nativeToScVal(t.steps, { type: 'u32' }), worker: new Address(t.worker).toScVal(),
}).map(([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val })));

export function makeChain({ contractId, rpcUrl = 'https://soroban-testnet.stellar.org', server = new rpc.Server(rpcUrl), pollMs = 1000, callMs = 10_000, waitMs = 40_000 }) {
  const contract = new Contract(contractId);
  // The SDK has no default timeout.
  const within = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('rpc timeout')), callMs); })]).finally(() => clearTimeout(t)); };
  const twice = (fn) => within(fn()).catch(() => within(fn())); // only for calls that change nothing
  const build = (account, method, args) => new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(contract.call(method, ...args)).setTimeout(SIGN_S).build();

  async function simulate(tx) {
    for (let again = true; ; again = false) {
      const sim = await twice(() => server.simulateTransaction(tx));
      if (!rpc.Api.isSimulationError(sim)) return sim;
      const reason = REASONS[/Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1]];
      if (reason || !again) throw coded(reason, `simulate: ${String(sim.error).slice(0, 200)}`); // no reason: the node had trouble, so ask once more
    }
  }
  const read = async (method, ...args) => { const sim = await simulate(build(new Account(NOBODY, '0'), method, args)); return { value: scValToNative(sim.result.retval), ledger: Number(sim.latestLedger) }; };

  // Our own lookup: the SDK's getAccount reports a dropped connection as "Account not found".
  async function sequences(...ids) {
    const keys = [...new Set(ids)].map((id) /* asking for the same entry twice is an error, and a worker who signs is both */ => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() })));
    const { entries } = await twice(() => server.getLedgerEntries(...keys));
    const found = new Map(entries.map((e) => [Address.fromScAddress(xdr.ScAddress.scAddressTypeAccount(e.val.account.accountId)).toString(), String(e.val.account.seqNum)]));
    return ids.map((id) => found.get(id) ?? null);
  }

  return {
    token: async () => (await read('token')).value,
    exists: async (account) => (await sequences(account))[0] !== null,

    /** What the contract says, and at which ledger: { job: null | {...}, ledger }. Amounts are strings, because JSON has no BigInt. */
    async get(terms) {
      const { value: j, ledger } = await read('get', termsScVal(terms));
      return { ledger, job: j && { client: j.client, stage: STAGE[j.stage], flow: FLOW[j.flow], by: Number(j.by), funded: j.funded, done: j.done, earned: String(j.earned), owedWorker: String(j.owed_worker), owedClient: String(j.owed_client) } };
    },

    /** An unsigned transaction for `account` to sign. */
    async prepare(action, account, terms, step) {
      const [seq, worker] = await sequences(account, terms.worker);
      if (seq === null) throw coded('account_missing');
      if (worker === null && action === 'start') throw coded('worker_missing'); // the money could not be paid out
      const args = [...(action === 'start' ? [new Address(account).toScVal()] : []), termsScVal(terms), ...(NAMED.has(action) ? [nativeToScVal(step, { type: 'u32' })] : [])];
      const tx = build(new Account(account, seq), action, args);
      const ready = rpc.assembleTransaction(tx, await simulate(tx)).build();
      if (BigInt(ready.fee) > MAX_FEE) throw new Error(`fee too high: ${ready.fee}`);
      return ready.toXDR();
    },

    /** Sends a signed transaction and follows it. Sending the same one twice is harmless: the network runs it once. */
    async submit(signed) {
      let tx, call;
      try { tx = TransactionBuilder.fromXDR(signed, Networks.TESTNET); call = tx.operations.length === 1 && tx.operations[0].func?.invokeContract; } catch { /* not a transaction */ }
      // A relay for our contract only, not for anything anyone signs.
      if (!call || Address.fromScAddress(call.contractAddress).toString() !== contractId) throw coded('not_ours');
      const hash = Buffer.from(tx.hash()).toString('hex'), stop = Date.now() + waitMs;
      const send = () => within(server.sendTransaction(tx)).catch(() => null); // no answer is not a no
      const sent = await send(); let heard = !!sent;
      if (sent && !['PENDING', 'DUPLICATE'].includes(sent.status)) throw coded(sent.status === 'TRY_AGAIN_LATER' ? 'busy' : 'not_accepted', `send: ${sent.errorResult?.result?.type || sent.status}`);
      for (;;) {
        const r = await within(server.getTransaction(hash)).catch(() => null);
        if (r?.status === 'SUCCESS') return { result: 'done', hash };
        if (r?.status === 'FAILED') return { result: 'refused', hash }; // it ran, and the rules said no: nothing moved
        // Never heard back, and Stellar doesn't have it: it may not have arrived, so send the same one again. Only a clear yes counts now.
        if (!heard && r?.status === 'NOT_FOUND') heard = ['PENDING', 'DUPLICATE'].includes((await send())?.status);
        if (Date.now() + pollMs > stop) return { result: 'pending', hash };
        await sleep(pollMs);
      }
    },
  };
}
