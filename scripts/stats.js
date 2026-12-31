// How many payments were locked, frozen, paid and returned lately. Read from the public chain, so nobody is tracked.
//   PROOFMATCH_CONTRACT=C... npm run stats
// Stellar's server keeps about 7 days of events: run it weekly and write the numbers down.
import { rpc, scValToNative } from '@stellar/stellar-sdk';

const NAMES = { 1: 'locked', 2: 'frozen', 3: 'paid', 4: 'returned' }, contract = process.env.PROOFMATCH_CONTRACT;
if (!contract) { console.error('Set PROOFMATCH_CONTRACT.'); process.exit(1); }
const server = new rpc.Server(process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org');
const retry = async (fn) => { for (let i = 0; ; i++) { let t; try { return await Promise.race([fn(), new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), 15_000); })]); } catch (e) { if (i === 4) throw e; } finally { clearTimeout(t); } } };

const { oldestLedger, latestLedger } = await retry(() => server.getHealth());
const filters = [{ type: 'contract', contractIds: [contract] }], deals = new Map();
let page = { startLedger: oldestLedger + 100 }, since, last = 0;
do {
  const r = await retry(() => server.getEvents({ ...page, filters, limit: 1000 }));
  for (const e of r.events) {
    const [name, id] = e.topic.map(scValToNative), at = NAMES[scValToNative(e.value).status];
    if (name !== 'deal' || !at) continue;
    const key = Buffer.from(id).toString('hex'); deals.set(key, [...(deals.get(key) ?? []), at]); since ??= e.ledgerClosedAt;
  }
  if (r.cursor === page.cursor) break;
  page = { cursor: r.cursor }; last = Number(BigInt(r.cursor.split('-')[0]) >> 32n);
} while (last < latestLedger);

const all = [...deals.values()], count = (s) => all.filter((d) => d.includes(s)).length, ended = (s) => all.filter((d) => d.at(-1) === s).length;
console.log(`Since ${since ?? 'the last 7 days, nothing'}`);
console.log(`Locked: ${count('locked')}   ended paid: ${ended('paid')}   ended returned: ${ended('returned')}   still locked: ${ended('locked')}`);
console.log(`Ever frozen: ${count('frozen')}   still frozen: ${ended('frozen')}  <- the number to watch`);
console.log('Only payments that changed in this window are counted. One frozen earlier and never settled is not shown, so keep the frozen ids:');
for (const [id, d] of deals) if (d.at(-1) === 'frozen') console.log(`  ${id}`);
