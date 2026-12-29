# Contributing to proofmatch-app

Part of ProofMatch: [proofmatch-circuits](https://github.com/ProofMatch/proofmatch-circuits) → [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts) → [proofmatch-app](https://github.com/ProofMatch/proofmatch-app). File an issue in the repo whose code has to change. If a change spans repos, open one issue per repo and link them.

## Claiming an issue

1. Pick an open issue. Each states the problem, evidence, scope, "done when" checks and what's out of scope.
2. Comment that you're taking it. A maintainer assigns it, usually within 48 hours. Don't start until you're assigned, so two people don't do the same work.
3. If you go quiet for 7 days without a PR or an update, the issue goes back to unassigned.
4. Questions about the scope go in the issue before you write code, not in the PR.

## Pull requests

- Branch from `main`. Use one PR per issue, with `Closes #N` in the description.
- Keep to the issue's scope. Changes outside it go in a separate issue.
- Every PR must pass CI. Run the same checks locally first:

```
npm ci
npx playwright install chromium-headless-shell   # once; or set CHANNEL=chrome to use installed Chrome
npm run check
```

After editing `web/` or `app/amount.js`, run `npm run bundle` and commit the result.

- Add or update a test for any behaviour change. Proof, verification or money paths need a failing-case test, not just a happy-path one.
- Never commit keys, seeds, `.env` files or Stellar secret keys (`S...`).

## Reporting security problems

Don't open a public issue. See [SECURITY.md](SECURITY.md).
