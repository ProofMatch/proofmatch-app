# Architecture

```mermaid
sequenceDiagram
  actor W as Worker
  participant A as App (no key, no database)
  participant C as Contract
  actor K as Client
  W->>A: job, amount, period, wallet
  A-->>W: /p/<terms>
  W->>K: sends the link
  K->>A: opens it: "Not locked yet"
  A-->>K: unsigned lock(client, terms)
  K->>C: signed in the client's wallet, relayed by the app
  Note over W,A: the worker's open page turns green
  alt client pays
    K->>C: release
  else client goes quiet until the deadline
    W->>C: collect (anyone may)
  else client freezes it before the deadline
    K->>C: object: frozen until the client releases or the worker gives back
  end
```

## Decisions

- **The link is the record.** It holds the worker, amount, period, job and a random salt. The contract stores the deal under the hash of those terms, so there is nothing to keep in sync and an altered link finds no money.
- **The worker makes the link.** Their own wallet puts their address in it, so nobody copies an address by hand and the client can't fill in a different one unnoticed.
- **The clock starts when the money is locked**, so a client who takes a week to lock still gets the full period.
- **The server cannot move money.** It builds transactions, wallets sign them, and it relays only calls to its own contract.
- **"Try to take it" is real.** It sends `give_back`, which only the worker may authorise, signed by someone else. Stellar runs it and records the failure.
- **Silence pays, freezing holds.** (The contract calls a freeze `object`.) Paying on silence protects the worker from a client who vanishes. Freezing protects the client from bad work. Neither side can profit from a freeze, but either can use it as pressure.
- **Green is earned.** The page only fills with green when it has heard from Stellar in the last 45 seconds and the payment is to your own wallet. After the deadline it says "ready" only if it has checked at least 15 seconds past it, because a last-second freeze takes a moment to show. A status never goes backwards: a slow, older answer is ignored.
- **Nothing runs by itself.** At the deadline somebody has to press the button. Anyone can, and the money can only go to the worker.

## Known limits

- A frozen deal can stay frozen for good. There is no split and no arbiter.
- Losing a wallet key can strand the money: the worker's key is needed to give back, the client's to release after a freeze.
- Everything is public: amount, job and both wallets.
- Test XLM only. Real use needs a stable currency, an audit and legal advice on holding funds.
- Reload the page while something is being sent, and a refusal shows as "don't send it again" for up to 5½ minutes. No money moves.
- Rate limits are in memory, per server instance.
- The browser signs what the server built without checking it against the page, and wallets show it only in raw units. A taken-over server could swap the terms. Fine for test money, not for real money.
- `@stellar/freighter-api` is deprecated upstream (bug fixes only). Its replacement is `@stellar/varial-sdk`; Varial says existing integrations keep working.
