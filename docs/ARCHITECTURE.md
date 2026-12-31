# Architecture

```mermaid
sequenceDiagram
  actor W as Worker
  participant A as App (no key, no database)
  participant C as Contract
  actor K as Client
  W->>A: job, amount per step, steps, time to answer, wallet
  A-->>W: /j/<terms>
  W->>K: sends the link
  K->>C: start: step 1 moves in, plus a capped allowance for the rest
  Note over W,A: the worker's open page turns green
  loop each step
    W->>C: deliver: the clock starts, and the next step is drawn from the client
    alt client is happy
      K->>C: approve: paid now
    else client says nothing until the deadline
      W->>C: settle (anyone may): paid, and the job pauses
    else client objects
      K->>C: object: then approve, give back, or settle splits it in half
    end
  end
  opt any time
    K->>C: stop: one period to hand over the funded step, or it goes back
  end
```

## Decisions

- **One yes, not ten.** Asking the client to fund every step would mean ten interruptions. `start` signs one token allowance, capped at the job's total, that only this contract can use and only one step at a time. After `stop` or `object` the contract refuses to draw, whatever the token still allows. It doesn't touch the allowance then: one allowance covers all of a client's jobs, so changing it could make a stop fail because of another job.
- **The next step is funded when work is handed over, not when it is approved.** Otherwise the worker sits idle for the whole answer time after every step. The price is that two steps can be held at once.
- **Silence pays, but never buys more.** Without the second half, a client on holiday could be drained of the whole job by empty hand-overs.
- **Approving only pays.** It never draws the next step, and it names the step, so a signature given for step 1 can't pay for step 2.
- **Split, not freeze.** Every state has a way out that needs only one side. The half-half split is crude on purpose: it needs no judge, and small steps keep it bearable. Either side can abuse it, for one step.
- **One clock.** The same period covers answering, settling an objection and wrapping up. One number to agree on.
- **A payout that can't be delivered waits for its owner** (`claim`), so closing a wallet can't block the other side.
- **The link is the record.** The job is stored under the hash of its terms, so there is nothing to keep in sync and an altered link finds no money.
- **The server cannot move money.** It builds transactions, wallets sign them, and it relays only calls to its own contract.
- **Green is earned.** Only for the worker's own wallet, only with a funded step to work on, and only if Stellar answered in the last 45 seconds. Every answer carries its ledger number, so a slow or lagging one can't turn the page back.
- **Nothing runs by itself.** At a deadline somebody has to press a button. Anyone can, and the money can only go where the rules say. Handing over the next step also settles the last one.

## Known limits

- The allowance ends after about 25 weeks. A longer job pauses, and the client renews it by pressing "Carry on".
- Starting a job can fail, harmlessly, if another job of the same client draws a step while the wallet is open. Trying again works.
- If one client has several jobs and spends the money elsewhere, the first to need a step gets it; the others pause.
- Losing a wallet key can strand up to two steps if the other side is gone too.
- Everything is public: amounts, job and both wallets.
- Reload the page while something is being sent, and a refusal shows as "don't send it again" for up to 5½ minutes. No money moves.
- Rate limits are in memory, per server instance.
- The browser signs what the server built without checking it against the page, and wallets show it only in raw units. A taken-over server could swap the terms. Fine for test money, not for real money.
- `scripts/rules.js` repeats the contract's rules for the page tests. Change both together; `npm run e2e` is what proves they agree.
- `@stellar/freighter-api` is deprecated upstream (bug fixes only). Its replacement is `@stellar/varial-sdk`; Varial says existing integrations keep working.
