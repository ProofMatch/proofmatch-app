# Deploying

## Release to production
Target: Vercel project behind https://proofmatch-app.vercel.app.

1. `npm run check -- live` is green.
2. Set the production variables:
   - `PROOFMATCH_CONTRACT` = `CC6LD7LXLHSIAXEBFBLDGGIYBSDYHST4I5QRRDSVDUYNB2P5GNBBTYMH` (testnet, attester `GBJNIJ35…MQRRYSQ`)
   - `PROOFMATCH_LEGACY_CONTRACT` = `CBZYYGO2HUJJZSMQSXJLQ7N7S5NIQ34K7RSW3NXIG44KJWNLTX6JMUUB`, so existing links keep opening
   - `PUBLIC_ORIGIN` = `https://proofmatch-app.vercel.app`
   - `TRUST_PROXY` = `1`
   - `PROOFMATCH_SECRET`: the attester key the contract was deployed for. Pipe it in; never paste it into a file
3. Deploy from a clean `git archive` export, never from the working folder. Merging to `main` does not deploy. Use `vercel deploy --prod --skip-domain`, then `vercel promote <url>`.
4. `BASE_URL=https://proofmatch-app.vercel.app npm run e2e`, then sign in by hand with Varial (formerly Freighter) and with Albedo on a phone.

**Roll back:** `vercel rollback <previous deployment>`. A deployment keeps the variables it was built with, so nothing else has to change. Links made in between stop opening until you roll forward.

## Watch
- `/api/health`: anything but 200 means the contract is unreachable or the attester key is wrong.
- `fees` in `/api/health` turns `low` under 50 XLM. Send the attester more XLM; proofs stop when it runs out.
- `.github/workflows/uptime.yml` checks both every 30 minutes. It also fails when `fees` is `unknown`: that means Horizon is unreachable, so nobody can sign in. A failed run emails whoever last edited that file. GitHub may switch scheduled workflows off after 60 days without repository activity, so look at it now and then.
- Logs: `proof unconfirmed` (Stellar slow) and `queue full` (about one proof per 5 s per attester).

## Known debt
- Rate limits are in memory, per server instance.
- One attester account limits throughput; channel accounts would lift it.
- `@stellar/freighter-api` is deprecated upstream (bug fixes only). Its replacement is `@stellar/varial-sdk`; Varial says existing integrations keep working.
- Mainnet is blocked by the single-party trusted setup and the lack of an audit.
