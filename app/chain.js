// Soroban calls through @stellar/stellar-sdk: read via simulation, write via prepare -> sign -> send -> poll.
import { rpc, Address, Contract, TransactionBuilder, Networks, Keypair, Account, BASE_FEE, xdr, scValToNative } from '@stellar/stellar-sdk';

const TX_VALID_S = 30, MIN_START_MS = 15_000, MIN_SEND_MS = 8_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeChain({ contractId, legacyContractId, secret, network = 'testnet', rpcUrl, server = new rpc.Server(rpcUrl || (network === 'mainnet' ? 'https://mainnet.sorobanrpc.com' : 'https://soroban-testnet.stellar.org')), pollMs = 1000, callMs = 10_000 }) {
  const passphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
  // The SDK has no default timeout, and one hung call would block every write queued behind it.
  const within = (p, ms = callMs) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('rpc timeout')), ms); })]).finally(() => clearTimeout(t)); };
  const twice = (fn, ms) => within(fn(), ms?.()).catch(() => within(fn(), ms?.())); // only for calls that change nothing
  const contract = new Contract(contractId);
  const kp = Keypair.fromSecret(secret);
  const attester = kp.publicKey();
  const legacy = legacyContractId && new Contract(legacyContractId);
  const build = (account, method, args, target = contract) =>
    new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase }).addOperation(target.call(method, ...args)).setTimeout(TX_VALID_S).build();

  const read = (method, ...args) => readFrom(contract, method, args);
  // Proofs made before the attester was pinned live in an older contract; their links must keep working.
  const readLegacy = legacy && ((method, ...args) => readFrom(legacy, method, args));
  async function readFrom(target, method, args) {
    const sim = await twice(() => server.simulateTransaction(build(new Account(attester, '0'), method, args, target)));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate ${method}: ${sim.error}`);
    return scValToNative(sim.result.retval);
  }

  // The attester's sequence number, with the ledger it was read at.
  const accountKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: kp.xdrAccountId() }));
  async function sequenceAt(ms) {
    const { entries, latestLedger } = await within(server.getLedgerEntries(accountKey), ms);
    return { sequence: BigInt(entries[0].val.account.seqNum), latestLedger };
  }

  const busy = (method) => Object.assign(new Error(`${method}: queue full`), { code: 'BUSY' }); // nothing sent, nothing paid
  // Sends once and follows the transaction to a definite answer where possible:
  //   returns           it is on-chain
  //   throws            it is not on-chain and never will be (safe to retry)
  //   throws UNCONFIRMED  we ran out of time while it could still land (must not be retried blindly)
  async function writeOnce(method, args, deadline) {
    const left = () => deadline - Date.now(), cap = () => Math.max(1, Math.min(callMs, left())); // no single call may outlive the request
    const account = await twice(() => server.getAccount(attester), cap);
    const draft = build(account, method, args); // once: building bumps the account's sequence number
    const tx = await twice(() => server.prepareTransaction(draft), cap);
    if (left() < MIN_SEND_MS) throw busy(method); // too late to report the outcome, so do not start
    tx.sign(kp);
    const txHash = Buffer.from(tx.hash()).toString('hex');
    const sent = await within(server.sendTransaction(tx), cap()).catch(() => null); // no answer is not a no: it may have been accepted
    if (sent && !['PENDING', 'DUPLICATE'].includes(sent.status)) {
      const code = sent.errorResult?.result?.type || sent.status;
      throw Object.assign(new Error(`send ${method}: ${code}`), { code });
    }
    let usedAt = Infinity; // a ledger by which our sequence number was spent, by this transaction or by another instance's
    for (;;) {
      const res = await within(server.getTransaction(txHash), cap()).catch(() => null); // one dropped poll means nothing
      if (res?.status === 'SUCCESS') return { txHash, value: scValToNative(res.returnValue) };
      if (res?.status === 'FAILED') throw new Error(`tx ${txHash}: FAILED`);
      // The ledger's clock decides, not ours: only a ledger closed after the last valid second rules the transaction out.
      if (res?.status === 'NOT_FOUND' && Number(res.latestLedgerCloseTime) > Number(tx.timeBounds.maxTime)) throw new Error(`tx ${txHash}: expired`);
      // Spent, and a later ledger still does not know us: another transaction took the number, so ours can never land.
      // The ledger comparison matters: a node that lags behind would otherwise make us pay twice.
      if (res?.status === 'NOT_FOUND' && res.latestLedger > usedAt) throw Object.assign(new Error(`tx ${txHash}: outrun`), { code: 'txBadSeq' });
      if (Date.now() + pollMs > deadline) throw Object.assign(new Error(`tx ${txHash}: unconfirmed`), { code: 'UNCONFIRMED', txHash });
      const [seen] = await Promise.all([
        res?.status === 'NOT_FOUND' && usedAt === Infinity ? sequenceAt(Math.min(cap(), 3 * pollMs)).catch(() => null) : null,
        sleep(pollMs),
      ]);
      if (seen && seen.sequence >= BigInt(tx.sequence)) usedAt = seen.latestLedger;
    }
  }

  // One source account: concurrent sends race its sequence number. Serialize within an instance;
  // across serverless instances, retry on a stale sequence.
  // shortcut: about one proof per ledger (5 s) per attester. For more, add channel accounts.
  let queue = Promise.resolve();
  function write(method, args, deadline) {
    const run = async () => {
      for (let i = 0; ; i++) {
        if (Date.now() + MIN_START_MS > deadline) throw busy(method);
        try { return await writeOnce(method, args, deadline); } catch (e) {
          if (!['txBadSeq', 'TRY_AGAIN_LATER'].includes(e.code)) throw e;
          await sleep(pollMs * (i + 1));
        }
      }
    };
    const r = queue.then(run);
    queue = r.catch(() => {});
    return r;
  }
  return { attester, read, readLegacy, write };
}

export const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
export const str = (s) => xdr.ScVal.scvString(s);
export const sym = (s) => xdr.ScVal.scvSymbol(s);
export const u64 = (n) => xdr.ScVal.scvU64(xdr.Uint64.fromString(n.toString()));
// #[contracttype] struct -> ScMap with symbol keys in sorted order (a < b < c).
export const proofScVal = (p) => xdr.ScVal.scvMap(['a', 'b', 'c'].map((k) => new xdr.ScMapEntry({ key: sym(k), val: bytes(p[k]) })));
export const addr = (a) => new Address(a).toScVal();
