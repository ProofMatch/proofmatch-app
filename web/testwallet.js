// Throwaway testnet keys kept in this browser, so anyone can try the real flow without installing a wallet.
// One per side, so one person can play both. Loaded on demand because it carries the Stellar library.
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk/base';

/** null when this browser won't keep the key: a payment made with it would be lost for good. */
export function open(side) {
  const key = side === 'worker' ? 'pm:test-wallet' : 'pm:test-wallet-client';
  let kp = null;
  try {
    const saved = localStorage.getItem(key);
    try { kp = saved && Keypair.fromSecret(saved); } catch { /* unreadable: replace it */ }
    if (!kp) { kp = Keypair.random(); localStorage.setItem(key, kp.secret()); }
  } catch { return null; }
  return { address: kp.publicKey(), sign(xdr) { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); tx.sign(kp); return tx.toXDR(); } };
}
