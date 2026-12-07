// Soroban calls through @stellar/stellar-sdk: read via simulation, write via prepare -> sign -> send -> poll.
import { rpc, Address, Contract, TransactionBuilder, Networks, Keypair, Account, BASE_FEE, xdr, scValToNative } from '@stellar/stellar-sdk';

export function makeChain({ contractId, secret, network = 'testnet', rpcUrl }) {
  const passphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
  const server = new rpc.Server(rpcUrl || (network === 'mainnet' ? 'https://mainnet.sorobanrpc.com' : 'https://soroban-testnet.stellar.org'));
  const contract = new Contract(contractId);
  const kp = Keypair.fromSecret(secret);
  const attester = kp.publicKey();
  const build = (account, method, args) =>
    new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase }).addOperation(contract.call(method, ...args)).setTimeout(60).build();

  async function read(method, ...args) {
    const sim = await server.simulateTransaction(build(new Account(attester, '0'), method, args));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate ${method}: ${sim.error}`);
    return scValToNative(sim.result.retval);
  }

  async function writeOnce(method, args) {
    const tx = await server.prepareTransaction(build(await server.getAccount(attester), method, args));
    tx.sign(kp);
    const sent = await server.sendTransaction(tx);
    if (sent.status !== 'PENDING') {
      const code = sent.errorResult?.result().switch().name || sent.status;
      throw Object.assign(new Error(`send ${method}: ${code}`), { code });
    }
    const res = await server.pollTransaction(sent.hash, { attempts: 30 });
    if (res.status !== 'SUCCESS') throw new Error(`tx ${sent.hash}: ${res.status}`);
    return { txHash: sent.hash, value: scValToNative(res.returnValue) };
  }

  // One source account: concurrent sends race its sequence number. Serialize within an instance;
  // across serverless instances, retry on a stale sequence.
  let queue = Promise.resolve();
  function write(method, ...args) {
    const run = async () => {
      for (let i = 0; ; i++) {
        try { return await writeOnce(method, args); } catch (e) {
          if (!['txBadSeq', 'TRY_AGAIN_LATER'].includes(e.code) || i >= 3) throw e;
          await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
        }
      }
    };
    const r = queue.then(run);
    queue = r.catch(() => {});
    return r;
  }
  return { attester, read, write };
}

export const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
export const sym = (s) => xdr.ScVal.scvSymbol(s);
export const u64 = (n) => xdr.ScVal.scvU64(xdr.Uint64.fromString(n.toString()));
// #[contracttype] struct -> ScMap with symbol keys in sorted order (a < b < c).
export const proofScVal = (p) => xdr.ScVal.scvMap(['a', 'b', 'c'].map((k) => new xdr.ScMapEntry({ key: sym(k), val: bytes(p[k]) })));
export const addr = (a) => new Address(a).toScVal();
