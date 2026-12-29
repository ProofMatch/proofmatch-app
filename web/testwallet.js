// Throwaway testnet keys kept in this browser, so anyone can try the real flow without installing a wallet.
// One per side, so one person can play both. Loaded on demand because it carries the Stellar library.
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk/base';

export function open(side) {
  const key = side === 'worker' ? 'pm:test-wallet' : 'pm:test-wallet-client';
  let kp;
  try { kp = Keypair.fromSecret(localStorage.getItem(key)); } catch { // none yet, or unreadable
    kp = Keypair.random();
    try { localStorage.setItem(key, kp.secret()); } catch { /* private window: lasts until reload */ }
  }
  return { address: kp.publicKey(), sign(xdr) { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); tx.sign(kp); return tx.toXDR(); } };
}
