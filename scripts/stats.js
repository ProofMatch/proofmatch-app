// How jobs are going lately. Read from the public chain, so nobody is tracked.
//   PROOFMATCH_CONTRACT=C... npm run stats
// Stellar's server keeps about 7 days of events: run it weekly and write the numbers down.
import { rpc, scValToNative } from '@stellar/stellar-sdk';

const contract = process.env.PROOFMATCH_CONTRACT;
if (!contract) { console.error('Set PROOFMATCH_CONTRACT.'); process.exit(1); }
const server = new rpc.Server(process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org');
const retry = async (fn) => { for (let i = 0; ; i++) { let t; try { return await Promise.race([fn(), new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), 15_000); })]); } catch (e) { if (i === 4) throw e; } finally { clearTimeout(t); } } };

const { oldestLedger, latestLedger } = await retry(() => server.getHealth());
const filters = [{ type: 'contract', contractIds: [contract] }], jobs = new Map();
let page = { startLedger: oldestLedger + 100 }, since, last = 0;
do {
  const r = await retry(() => server.getEvents({ ...page, filters, limit: 1000 }));
  for (const e of r.events) {
    const [name, id] = e.topic.map(scValToNative), job = scValToNative(e.value).job;
    if (name !== 'job' || !job) continue;
    const key = Buffer.from(id).toString('hex'); jobs.set(key, [...(jobs.get(key) ?? []), job]); since ??= e.ledgerClosedAt;
  }
  if (r.cursor === page.cursor) break;
  page = { cursor: r.cursor }; last = Number(BigInt(r.cursor.split('-')[0]) >> 32n);
} while (last < latestLedger);

const all = [...jobs.values()], ever = (f) => all.filter((j) => j.some(f)).length;
console.log(`Since ${since ?? 'the last 7 days, nothing'}`);
console.log(`Jobs: ${all.length}   reached a second funded step: ${ever((j) => j.funded >= 2)}  <- the number to watch`);
console.log(`Went quiet or ran dry: ${ever((j) => j.flow === 2)}   stopped: ${ever((j) => j.flow === 3)}   objected: ${ever((j) => j.stage === 3)}   worker left: ${ever((j) => j.flow === 4)}`);
console.log(`Still holding money: ${all.filter((j) => j.at(-1).funded > j.at(-1).done).length}`);
console.log('A one-step job never reaches a second step. Test runs count too.');
