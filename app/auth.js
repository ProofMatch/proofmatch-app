// Wallet sign-in: SEP-10 challenge -> signed by the wallet -> short-lived HMAC session cookie.
// Stateless on purpose (serverless, no database): nothing links accounts to proofs on our side.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Keypair, Networks, WebAuth, Transaction } from '@stellar/stellar-sdk';

const CHALLENGE_S = 300, SESSION_S = 2 * 3600;
// Same bar as spending: a co-signer without enough weight, or a removed master key, does not control the funds.
export const controls = (onChain, keys) =>
  onChain.signers.filter((s) => keys.includes(s.key)).reduce((sum, s) => sum + s.weight, 0) >= Math.max(1, onChain.thresholds.med_threshold);
const nowS = () => Math.floor(Date.now() / 1000);

export function makeAuth({ secret, network = 'testnet', origin, fetchAccount }) {
  const server = Keypair.fromSecret(secret);
  const passphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
  const domain = new URL(origin).host;
  const secure = origin.startsWith('https:');
  // Derived, so there is no second secret to manage; rotating the attester key also ends every session.
  const key = createHmac('sha256', secret).update('proofmatch-session-v1').digest();
  // __Host- stops a sibling subdomain (e.g. another *.vercel.app) from planting our cookies.
  const NAME = { session: `${secure ? '__Host-' : ''}pm_session`, challenge: `${secure ? '__Host-' : ''}pm_challenge` };

  const mac = (kind, data) => createHmac('sha256', key).update(`${kind}.${data}`).digest('base64url');
  const seal = (kind, value, ttl) => { const d = `${value}.${nowS() + ttl}`; return `${d}.${mac(kind, d)}`; };
  function open(kind, token) {
    const m = /^([A-Za-z0-9]+)\.(\d+)\.([\w-]+)$/.exec(token || '');
    if (!m) return null;
    const want = Buffer.from(mac(kind, `${m[1]}.${m[2]}`)), got = Buffer.from(m[3]);
    return want.length === got.length && timingSafeEqual(want, got) && Number(m[2]) > nowS() ? m[1] : null;
  }
  const cookie = (kind, value, ttl) => `${NAME[kind]}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttl}${secure ? '; Secure' : ''}`;
  const readCookie = (req, kind) => {
    const hit = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(NAME[kind] + '='));
    return open(kind, hit && hit.slice(NAME[kind].length + 1));
  };
  const hashOf = (xdr) => Buffer.from(new Transaction(xdr, passphrase).hash()).toString('hex'); // hash() is a Uint8Array, not a Buffer

  return {
    network, passphrase,
    // Sealed value is the account followed by the keys that signed for it, 56 characters each.
    session(req) { const v = readCookie(req, 'session'); if (!v) return null; const [account, ...signers] = v.match(/.{56}/g); return { account, signers }; },
    logout: () => [cookie('session', '', 0), cookie('challenge', '', 0)],

    challenge(account) {
      const xdr = WebAuth.buildChallengeTx(server, account, domain, CHALLENGE_S, passphrase, domain);
      // Bind the challenge to this browser, so a leaked signed challenge is useless anywhere else.
      return { xdr, cookies: [cookie('challenge', seal('challenge', hashOf(xdr), CHALLENGE_S), CHALLENGE_S)] };
    },

    // -> { account, cookies } or { error }
    async verify(req, xdr) {
      let account, signed;
      try {
        if (readCookie(req, 'challenge') !== hashOf(xdr)) return { error: 'challenge_expired' };
        account = WebAuth.readChallengeTx(xdr, server.publicKey(), passphrase, domain, domain).clientAccountID;
      } catch { return { error: 'challenge_expired' }; }
      const onChain = await fetchAccount(account); // current signers and weights; null if unfunded
      try {
        if (onChain) {
          const signers = onChain.signers.filter((s) => s.type === 'ed25519_public_key').map((s) => ({ key: s.key, weight: s.weight }));
          signed = WebAuth.verifyChallengeTxThreshold(xdr, server.publicKey(), passphrase, Math.max(1, onChain.thresholds.med_threshold), signers, domain, domain);
        } else signed = WebAuth.verifyChallengeTxSigners(xdr, server.publicKey(), passphrase, [account], domain, domain);
      } catch { return { error: 'bad_signature' }; }
      return { account, cookies: [cookie('session', seal('session', account + signed.join(''), SESSION_S), SESSION_S), cookie('challenge', '', 0)] };
    },
  };
}
