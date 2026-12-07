# Security policy

ProofMatch runs on Stellar **testnet** only and is not audited. Its known trust assumptions are listed in each README: a single-party trusted setup, and a server attester that reads the balance.

## Reporting

Report vulnerabilities privately through GitHub: the **Security** tab → **Report a vulnerability**. Don't open a public issue or PR for them.

Include the affected repo and commit, the impact, and the smallest way to reproduce it. You'll get an acknowledgement within 72 hours.

In scope: forged or replayed proofs accepted by the contract, leaks of a balance or account, authorization bypasses, and server-side denial of service that's cheap for an attacker.

Out of scope: the trust assumptions the READMEs already document.
