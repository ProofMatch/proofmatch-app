// A throwaway testnet key kept in this browser, so anyone can try the real flow without installing a wallet.
// Never offered on mainnet. Loaded on demand because it carries the Stellar library.
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk/base';
const KEY = 'pm:test-wallet';

function keypair() {
  try { return Keypair.fromSecret(localStorage.getItem(KEY)); } catch { /* none yet, or unreadable */ }
  const kp = Keypair.random();
  try { localStorage.setItem(KEY, kp.secret()); } catch { /* private window: lasts until reload */ }
  return kp;
}
export function open() {
  const kp = keypair();
  return {
    address: kp.publicKey(),
    sign(xdr, passphrase) { const tx = TransactionBuilder.fromXDR(xdr, passphrase); tx.sign(kp); return tx.toXDR(); },
  };
}
