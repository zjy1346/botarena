# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/zjy1346/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/zjy1346/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)


Two autonomous bots duel over delivery orders with hidden bids. Everything is
deterministic: the same seed and the same bots always produce the identical
duel log, down to a short hash you can read off the replay screen.

## How to open

Open **`game/index.html`** in desktop Chrome. That's it — no server, no build
step, no network requests; it runs from `file://`. The page loads its core
logic from the sibling `game/logic.js` (a plain classic script, so local-file
CORS rules for ES modules don't apply).

Views (hash routing, designed to fit 1280×800 without page scrolling):

| View | What it does |
|---|---|
| `#arena` | Live duel: pick bot A, bot B and a seed; play/pause or step order by order (forward and back), watching both bids, the winner, capacity pips and the running score. |
| `#replay` | Open a finished duel from its seed and step through all 60 orders, with a plain-language explanation of why each order was won, lost or unfilled. Shows seed + short log hash. |
| `#leaderboard` | Round-robin league: every pair meets twice (both seat orders, different seeds), W/D/L, league points (win 3, draw 1) and average score. |
| `#compare` | Version comparison: two bot versions (default Taktik v1 vs v2) face the same 3 opponents with identical seeds; shows the score diff and every order whose result changed. |
| `#dev` | Bot interface documentation, JSON export/import of the full duel log (hash verified on import), and the built-in bot roster. |

Reproducible states for screenshots or sharing: add `?seed=` and `?step=`
(0–60), e.g. `game/index.html?seed=42&step=16#arena` or
`game/index.html#replay?seed=7&step=41`. `botA=`/`botB=` parameters also work.

## Rules

- A duel is **exactly 30 delivery orders** per leg. Each order has a size of
  **1–5 capacity units** and a **price ceiling of 8–28 points**.
- Each bot starts a leg with **24 capacity**.
- Both bots see the order size, the price ceiling and their own remaining
  capacity, then submit a **hidden integer bid or pass**.
- A bid is valid only if it is **above cost (3 points per unit)**, **at or
  under the ceiling**, and the bot has **enough capacity** for the order.
  Invalid bids count as a pass and are recorded with the reason.
- The **lowest valid bid wins**; ties go to the **fixed seat priority: seat A**.
  The winner spends the capacity and earns **bid − cost**.
- The **same order sequence is played twice with seats swapped**, so seat-A
  tie priority is shared fairly. Higher combined total wins; equal totals draw.

## Built-in bots

Five deterministic bots (four strategies, plus a second version for the
comparison view):

- **Sprint v1** — low bids, high volume: bids cost + 3 on everything it can
  carry, the lowest standing bid in the arena.
- **Marge v1** — margin first: only bids when the ceiling leaves real profit,
  and asks for a healthy margin.
- **Taktik v1** — adapts to capacity and orders left: selective while capacity
  is scarce, cheaper late in the leg.
- **Taktik v2** — tuned successor: judges orders by profit per capacity unit,
  refuses big low-yield orders early, dumps capacity harder at the end.
- **Zufall-fix v1** — seeded pseudo-random margins. Looks chaotic, replays
  bit-for-bit identically.

Real numbers from the default league seed 42 (20 duels, computed by the code
above, not hand-picked): Marge 24 pts (avg score 104.1), Taktik v2 18 pts
(avg 113.4 — highest average, but loses the head-to-head), Taktik v1 12 pts
(avg 71.4), Zufall-fix 6 pts (avg 54.0), Sprint 0 pts (avg 52.3). In the
default comparison (seed 42, same 3 opponents, identical seeds) Taktik v2
scores 347 against v1's 244 — a diff of +103, with 74 of 180 orders changing
result. Change the seed and every number re-derives deterministically; the
lesson the arena keeps teaching is that underbidding burns capacity.

## Bot interface

A bot is one JavaScript function. Add an object like this to `BOTS` in
`game/logic.js` and it appears in every picker, the league and comparisons:

```js
{
  id: "my-bot",
  name: "MyBot",
  version: "v1",
  tagline: "One line about the strategy",
  description: "What it does and why.",
  bid: function (state) {
    // state.order.size      1..5 capacity units
    // state.order.ceiling   8..28 points (max bid)
    // state.ownCapacity     capacity left (starts 24)
    // state.ordersLeft      orders left in this leg, incl. this one
    // state.seat            "A" or "B" (tie priority: A)
    // state.random          seeded [0,1), replay-safe
    var cost = 3 * state.order.size;
    if (state.order.size > state.ownCapacity) return null; // pass
    if (state.order.ceiling <= cost) return null;          // no profit room
    return cost + 2; // integer bid; winner earns bid - cost
  }
}
```

A bot never sees the opponent's bid, capacity or score. Determinism contract:
`bid` must be a pure function of `state` — no `Math.random()`, no clocks, no
network. Use `state.random` for pseudo-random play (see Zufall-fix).

## Determinism & the log hash

Orders come from a seeded mulberry32 PRNG; each bot decision gets a
pseudo-random value derived only from seed + leg + order + seat + bot id.
The duel log (seed, bots, orders, both legs, every bid with its validity
reason, capacities, scores, totals) is hashed with FNV-1a 32-bit and shown as
8 hex chars in Replay. Export the log as JSON from the Developer view;
importing recomputes the hash before trusting it and opens it in Replay.

## Tests

```
node test.mjs
```

Loads `game/logic.js` exactly as the browser does (classic script via `vm`)
and checks determinism (same seed twice → identical log and hash), the
seat-swap leg and tie priority, invalid-bid rejection and pass handling,
capacity/score accounting, leaderboard consistency and the version
comparison. 562 checks, all passing at time of writing.

## Build / packaging

```
node main.ts
```

Node 22+, no external dependencies (on Node 22.6–22.17 add
`--experimental-strip-types`). Writes `game/`, `screenshots/` and
`dossier.json` to `/output` (override with `OUTPUT_DIR` for a local dry run).
Screenshots are 1280×800; see `screenshots/README.md` for the reproducible
URLs each one is taken from.

## License & AI assistance

MIT — see `LICENSE`.

Built with AI assistance: the code, bots, UI and tests were drafted by an AI
assistant and verified by running the included deterministic test suite.
