# Deploying

Not deployed yet. **This replaces the balance-proof product:** every existing `/v/…` link will answer "retired" (410).

1. `npm run check -- live` is green.
2. Vercel production variables: set `PROOFMATCH_CONTRACT` to the locked-payment contract and keep `PUBLIC_ORIGIN` and `TRUST_PROXY=1`. `PROOFMATCH_SECRET` and `PROOFMATCH_LEGACY_CONTRACT` are no longer read; remove them once a rollback is no longer wanted.
3. Deploy from a clean `git archive` export with `vercel deploy --prod --skip-domain`, check it, then `vercel promote <url>`. Merging to `main` does not deploy.
4. `BASE_URL=https://proofmatch-app.vercel.app npm run e2e`, then sign by hand with Varial and with Albedo on a phone.

**Roll back:** `vercel rollback <previous deployment>`. It keeps the variables it was built with. Money already locked is unaffected: it is in the contract, not on the site.

**A new contract strands old links.** The site reads one contract. Before changing `PROOFMATCH_CONTRACT`, make sure nothing is still locked in the old one.

## Before real money

Not a setting: the code refuses mainnet. It needs at least an audit, legal advice on holding funds, a stable currency, a way out of a permanent freeze, and a browser check of what is being signed.

## Watch
- `npm run stats` (with `PROOFMATCH_CONTRACT` set): payments locked, paid, returned and frozen in the last 7 days, from the public chain. Test runs count too. **Still frozen** is the one to watch: neither side has given way. It can't see anything older, so keep each week's list of frozen ids.
- `/api/health`: 503 means the contract can't be read. `.github/workflows/uptime.yml` checks it every 30 minutes and emails whoever last edited that file. GitHub may switch it off after 60 days without repository activity.
