// Proving + snarkjs JSON -> Soroban BLS12-381 hex (uncompressed, big-endian).
import * as snarkjs from 'snarkjs';
import { readFileSync } from 'node:fs';

const BUILD = new URL('../circuits/', import.meta.url);
const WASM = new URL('proof_of_funds_js/proof_of_funds.wasm', BUILD).pathname;
const ZKEY = new URL('proof_of_funds_final.zkey', BUILD).pathname;
export const vkJson = () => JSON.parse(readFileSync(new URL('verification_key.json', BUILD)));

const fe = (d) => BigInt(d).toString(16).padStart(96, '0'); // 48-byte field element
export const g1 = (p) => fe(p[0]) + fe(p[1]);
// G2 Fp2 coords are [c0, c1]; Soroban wants c1 || c0 per coordinate.
export const g2 = (p) => fe(p[0][1]) + fe(p[0][0]) + fe(p[1][1]) + fe(p[1][0]);

export const proofArg = (pr) => ({ a: g1(pr.pi_a), b: g2(pr.pi_b), c: g1(pr.pi_c) });
export const vkArg = (vk) => ({
  alpha: g1(vk.vk_alpha_1), beta: g2(vk.vk_beta_2), gamma: g2(vk.vk_gamma_2),
  delta: g2(vk.vk_delta_2), ic: vk.IC.map(g1),
});

const MAX_U64 = (1n << 64n) - 1n;

// Exact decimal -> stroops (7 dp). No floats anywhere near the threshold boundary.
export function toStroops(s) {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(s).trim());
  if (!m) throw new Error('amount must be a non-negative decimal with at most 7 places');
  const v = BigInt(m[1]) * 10_000_000n + BigInt((m[2] || '').padEnd(7, '0'));
  if (v > MAX_U64) throw new Error('amount exceeds 64 bits');
  return v;
}

// Caller must already know balance >= threshold; a throw here is an infra error, not "insufficient".
export async function prove(balance, threshold) {
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    { balance: balance.toString(), threshold: threshold.toString() }, WASM, ZKEY);
  if (!(await snarkjs.groth16.verify(vkJson(), publicSignals, proof))) throw new Error('local verify failed');
  return { proof, publicSignals };
}
