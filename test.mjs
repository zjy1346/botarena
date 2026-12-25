// BotArena core-logic tests. Run: node test.mjs
// Loads game/logic.js exactly as the browser does (classic script via vm,
// no ES-module import), so the file:// path is what gets tested.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "game", "logic.js"), "utf8");
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: "logic.js" });
const BA = sandbox.BotArena;
if (!BA) throw new Error("logic.js did not define the BotArena global");

let checks = 0;
function ok(cond, label) {
  checks += 1;
  if (!cond) throw new Error("FAIL: " + label);
  console.log("  ok - " + label);
}
function eq(a, b, label) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  const shown = sa.length > 90 ? sa.slice(0, 87) + "..." : sa;
  ok(sa === sb, label + " (" + shown + ")");
}

console.log("orders");
const orders = BA.generateOrders(42);
eq(orders.length, 30, "exactly 30 orders");
ok(orders.every(o => o.size >= 1 && o.size <= 5), "every size in 1..5");
ok(orders.every(o => o.ceiling >= 8 && o.ceiling <= 28), "every ceiling in 8..28");
eq(BA.generateOrders(42), orders, "order generation is deterministic");

console.log("determinism");
const d1 = BA.runDuel("taktik-v2", "sprint", 42);
const d2 = BA.runDuel("taktik-v2", "sprint", 42);
eq(d1.hash, d2.hash, "same seed + bots -> identical hash");
eq(JSON.stringify(d1), JSON.stringify(d2), "same seed + bots -> identical full log");
const d3 = BA.runDuel("taktik-v2", "sprint", 43);
ok(d3.hash !== d1.hash, "different seed -> different hash");
const z1 = BA.runDuel("zufall-fix", "marge", 7);
const z2 = BA.runDuel("zufall-fix", "marge", 7);
eq(z1.hash, z2.hash, "Zufall-fix (seeded pseudo-random) replays identically");
eq(BA.duelHash(d1), d1.hash, "stored hash recomputes from the log");
const tampered = JSON.parse(JSON.stringify(d1));
tampered.legs[0].entries[0].profit += 1;
ok(BA.duelHash(tampered) !== d1.hash, "tampering with the log changes the hash");

console.log("seat-swap leg");
eq(d1.legs.length, 2, "duel has two legs");
eq([d1.legs[0].seatA, d1.legs[0].seatB], ["taktik-v2", "sprint"], "leg 1 seats as drawn");
eq([d1.legs[1].seatA, d1.legs[1].seatB], ["sprint", "taktik-v2"], "leg 2 seats swapped");
eq(d1.legs[0].entries.map(e => [e.size, e.ceiling]),
   d1.legs[1].entries.map(e => [e.size, e.ceiling]),
   "both legs play the identical order sequence");
ok(d1.legs.every(l => l.entries.length === 30), "30 orders per leg");

// Tie priority belongs to seat A, so swapping seats shares it fairly.
const twin = id => ({ id, name: id, version: "v1", bid: s =>
  s.order.size <= s.ownCapacity && s.order.ceiling > 3 * s.order.size
    ? 3 * s.order.size + 2 : null });
const tieDuel = BA.runDuel(twin("twin-a"), twin("twin-b"), 42);
const firstContested1 = tieDuel.legs[0].entries.find(e => e.bids.A.valid && e.bids.B.valid);
const firstContested2 = tieDuel.legs[1].entries.find(e => e.bids.A.valid && e.bids.B.valid);
eq(firstContested1.winnerSeat, "A", "tie goes to seat A in leg 1");
eq(firstContested2.winnerSeat, "A", "tie goes to seat A in leg 2 (the other bot)");
eq(firstContested1.winnerBotId, "twin-a", "leg 1 tie winner is twin-a");
eq(firstContested2.winnerBotId, "twin-b", "leg 2 tie winner is twin-b after the swap");

console.log("bid validation / pass handling");
const order = { index: 0, size: 2, ceiling: 20 }; // cost 6
ok(BA.validateBid(7, order, 24).valid, "bid above cost and under ceiling is valid");
ok(!BA.validateBid(6, order, 24).valid, "bid equal to cost is rejected (must be > cost)");
ok(!BA.validateBid(5, order, 24).valid, "bid below cost is rejected");
ok(!BA.validateBid(21, order, 24).valid, "bid above ceiling is rejected");
ok(!BA.validateBid(7.5, order, 24).valid, "non-integer bid is rejected");
ok(!BA.validateBid(7, order, 1).valid, "bid without enough capacity is rejected");
ok(BA.validateBid(null, order, 24).pass, "null is a pass");
ok(BA.validateBid("pass", order, 24).pass, "'pass' is a pass");

// Invalid bids inside a real duel are recorded and lose to a valid bid.
const cheater = { id: "cheater", name: "Cheater", version: "v1",
                  bid: s => s.order.ceiling + 5 };
const honest = { id: "honest", name: "Honest", version: "v1",
                 bid: s => (s.order.size <= s.ownCapacity &&
                            s.order.ceiling > 3 * s.order.size)
                           ? 3 * s.order.size + 1 : null };
const cheatDuel = BA.runDuel(cheater, honest, 42);
ok(cheatDuel.legs.every(l => l.entries.every(e =>
     e.winnerBotId !== "cheater")), "over-ceiling bids never win an order");
ok(cheatDuel.legs[0].entries.some(e => !e.bids.A.valid && !e.bids.A.pass &&
     /exceeds ceiling/.test(e.bids.A.reason)),
   "invalid bid is logged with its reason");
eq(cheatDuel.totals.cheater, 0, "cheater earns nothing");

const passer = id => ({ id, name: id, version: "v1", bid: () => null });
const passDuel = BA.runDuel(passer("p1"), passer("p2"), 42);
ok(passDuel.legs.every(l => l.entries.every(e => e.winnerSeat === null)),
   "both pass -> every order unfilled");
eq(passDuel.result, "draw", "both pass -> draw");
eq([passDuel.totals.p1, passDuel.totals.p2], [0, 0], "both pass -> 0 : 0");

console.log("accounting");
for (const duel of [d1, z1, tieDuel]) {
  const recomputed = {};
  for (const leg of duel.legs) {
    const cap = { A: 24, B: 24 };
    for (const e of leg.entries) {
      if (e.winnerSeat) {
        cap[e.winnerSeat] -= e.size;
        ok(e.profit === e.bids[e.winnerSeat].bid - 3 * e.size,
           "profit = bid - cost (leg " + e.leg + " order " + (e.orderIndex + 1) + ")");
        recomputed[e.winnerBotId] = (recomputed[e.winnerBotId] || 0) + e.profit;
      }
      eq(e.capacityAfter, { ...cap }, "capacity tracking (leg " + e.leg +
         " order " + (e.orderIndex + 1) + ")");
      ok(cap.A >= 0 && cap.B >= 0, "capacity never goes negative");
    }
  }
  for (const id of [duel.botA, duel.botB]) {
    eq(duel.totals[id], recomputed[id] || 0, "total for " + id + " matches entries");
  }
  const expectedWinner = duel.totals[duel.botA] === duel.totals[duel.botB] ? null
    : duel.totals[duel.botA] > duel.totals[duel.botB] ? duel.botA : duel.botB;
  eq(duel.winnerBotId, expectedWinner, "winner is the higher combined total");
}

console.log("built-in bots");
ok(BA.BOTS.length >= 4, "at least 4 built-in bots (" + BA.BOTS.length + ")");
for (const id of ["sprint", "marge", "taktik-v1", "taktik-v2", "zufall-fix"]) {
  ok(!!BA.botById(id), "bot present: " + id);
}
// Built-ins never submit an invalid bid (they pass instead) across many seeds.
for (let seed = 1; seed <= 25; seed++) {
  for (const a of BA.BOTS) for (const b of BA.BOTS) {
    if (a.id === b.id) continue;
    const duel = BA.runDuel(a.id, b.id, seed);
    for (const leg of duel.legs) for (const e of leg.entries) {
      for (const seat of ["A", "B"]) {
        if (!e.bids[seat].valid && !e.bids[seat].pass) {
          throw new Error("built-in invalid bid: " + e.bids[seat].botId +
                          " seed " + seed + " " + e.bids[seat].reason);
        }
      }
    }
  }
}
ok(true, "built-in bots never bid invalidly (25 seeds x all pairings)");

console.log("leaderboard");
const league = BA.runLeaderboard(42);
const n = BA.BOTS.length;
eq(league.matches.length, n * (n - 1), "round-robin both seat orders: " + n * (n - 1) + " duels");
for (const row of league.rows) {
  eq(row.played, 2 * (n - 1), row.botId + " played " + 2 * (n - 1));
  eq(row.won + row.drawn + row.lost, row.played, row.botId + " W+D+L = played");
  eq(row.points, 3 * row.won + row.drawn, row.botId + " points = 3W + D");
  ok(Math.abs(row.avgScore - row.scoreFor / row.played) < 0.051,
     row.botId + " avg score consistent");
}
eq(league.rows.reduce((s, r) => s + r.won, 0),
   league.rows.reduce((s, r) => s + r.lost, 0), "total wins = total losses");
eq(league.rows.reduce((s, r) => s + r.scoreFor, 0),
   league.rows.reduce((s, r) => s + r.scoreAgainst, 0), "total for = total against");
ok(league.rows.every((r, i) => i === 0 || league.rows[i - 1].points >= r.points),
   "table sorted by league points");
eq(JSON.stringify(BA.runLeaderboard(42)), JSON.stringify(league),
   "leaderboard is deterministic for a league seed");
console.log("  table: " + league.rows.map(r =>
  r.botId + " " + r.points + "pts avg " + r.avgScore).join(" | "));

console.log("version comparison");
const cmp = BA.compareBots("taktik-v1", "taktik-v2", 42);
eq(cmp.opponents.length, 3, "same 3 opponents for both versions");
eq(cmp.rows.reduce((s, r) => s + r.diff, 0), cmp.diff, "per-opponent diffs sum to total diff");
eq(cmp.totals.y - cmp.totals.x, cmp.diff, "diff = Y total - X total");
ok(cmp.changed.length > 0 && cmp.changed.length <= 180,
   "changed-order list populated (" + cmp.changed.length + " of 180)");
ok(cmp.changed.every(c => c.xResult !== c.yResult || c.xProfit !== c.yProfit),
   "every listed order really changed");
// Same-seed guarantee: replaying X vs opponent 1 reproduces the compared duel.
const replayed = BA.runDuel("taktik-v1", cmp.rows[0].opponentId, cmp.rows[0].seed);
eq(replayed.totals["taktik-v1"], cmp.rows[0].xScore,
   "comparison duel reproduces from its seed");
console.log("  taktik v1 " + cmp.totals.x + " vs v2 " + cmp.totals.y +
            " (diff " + (cmp.diff >= 0 ? "+" : "") + cmp.diff + "), " +
            cmp.changed.length + " orders changed");

console.log("\nAll " + checks + " checks passed.");
