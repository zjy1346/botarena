/*
 * BotArena core logic.
 * Plain classic script: works from file:// in the browser (defines
 * window.BotArena) and can be loaded by Node tests (module.exports).
 * No network, no dependencies, fully deterministic for a given seed + bots.
 */
(function (global) {
  "use strict";

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;

  /* ---------- deterministic RNG / hashing ---------- */

  // mulberry32: small, fast, seedable PRNG. Same seed -> same stream.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Normalise any user seed (number or string) to a uint32.
  function normaliseSeed(seed) {
    if (typeof seed === "number" && isFinite(seed)) return Math.floor(Math.abs(seed)) >>> 0;
    var s = String(seed == null ? "42" : seed);
    if (/^-?\d+$/.test(s.trim())) return Math.floor(Math.abs(parseInt(s, 10))) >>> 0;
    return fnv1a(s);
  }

  // FNV-1a 32-bit hash -> uint32.
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function hashHex(str) {
    return ("0000000" + fnv1a(str).toString(16)).slice(-8);
  }

  // Deterministic pseudo-random in [0,1) for one bot decision. Derived only
  // from seed + leg + order + seat + bot id, so replays reproduce it exactly
  // and a bot cannot be affected by how many calls happened before.
  function decisionRandom(seed, leg, orderIndex, seat, botId) {
    var key = seed + "|" + leg + "|" + orderIndex + "|" + seat + "|" + botId;
    return mulberry32(fnv1a(key))();
  }

  /* ---------- orders ---------- */

  // Exactly 30 orders; size 1-5 capacity units, price ceiling 8-28 points.
  function generateOrders(seed) {
    var rng = mulberry32(normaliseSeed(seed));
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      orders.push({
        index: i,
        size: 1 + Math.floor(rng() * 5),
        ceiling: 8 + Math.floor(rng() * 21)
      });
    }
    return orders;
  }

  function orderCost(order) { return COST_PER_UNIT * order.size; }

  /* ---------- bid validation ---------- */

  // Returns {valid, reason}. A bid is valid only if it is an integer,
  // strictly above cost (3/unit), at or below the ceiling, and the bot
  // still has enough capacity for the whole order.
  function validateBid(bid, order, capacity) {
    if (bid === null || bid === undefined || bid === "pass") {
      return { valid: false, pass: true, reason: "pass" };
    }
    if (typeof bid !== "number" || !isFinite(bid) || Math.floor(bid) !== bid) {
      return { valid: false, pass: false, reason: "not an integer bid" };
    }
    if (order.size > capacity) {
      return { valid: false, pass: false, reason: "not enough capacity (" + capacity + " left, order needs " + order.size + ")" };
    }
    if (bid <= orderCost(order)) {
      return { valid: false, pass: false, reason: "bid " + bid + " is not above cost " + orderCost(order) };
    }
    if (bid > order.ceiling) {
      return { valid: false, pass: false, reason: "bid " + bid + " exceeds ceiling " + order.ceiling };
    }
    return { valid: true, pass: false, reason: "valid" };
  }

  /* ---------- built-in bots ----------
   * Bot interface: bid(state) -> integer bid | null ("pass").
   * Visible state ONLY: order size, price ceiling, own remaining capacity,
   * order position / orders left, own seat, and a deterministic `random`
   * value in [0,1) seeded from the duel seed (for Zufall-fix style bots).
   * A bot never sees the opponent's bid, capacity or score.
   */
  function profitRoom(state) { return state.order.ceiling - orderCost(state.order); }

  var BOTS = [
    {
      id: "sprint",
      name: "Sprint",
      version: "v1",
      tagline: "Low bids, high volume",
      description: "Bids cost + 3 (or the ceiling, if lower) on every order it can still carry — the lowest standing bid in the arena. Wins often, earns thin margins, burns capacity early.",
      bid: function (state) {
        if (state.order.size > state.ownCapacity) return null;
        if (profitRoom(state) < 1) return null;
        return orderCost(state.order) + Math.min(3, profitRoom(state));
      }
    },
    {
      id: "marge",
      name: "Marge",
      version: "v1",
      tagline: "Margin first",
      description: "Only bids when the ceiling leaves real profit, and asks for a healthy margin instead of chasing volume.",
      bid: function (state) {
        var room = profitRoom(state);
        if (state.order.size > state.ownCapacity) return null;
        if (room < 4) return null; // not worth the capacity
        var wanted = Math.max(4, state.order.size * 2);
        return Math.min(state.order.ceiling, orderCost(state.order) + wanted);
      }
    },
    {
      id: "taktik-v1",
      name: "Taktik",
      version: "v1",
      tagline: "Adapts to capacity & orders left",
      description: "Selective while capacity is scarce relative to the orders still to come; bids lower late in the leg to spend leftover capacity.",
      bid: function (state) {
        var room = profitRoom(state);
        if (state.order.size > state.ownCapacity) return null;
        if (room < 1) return null;
        // Expected remaining demand if it kept bidding: ~3 units/order.
        var scarcity = state.ownCapacity / Math.max(1, state.ordersLeft * 1.6);
        var margin;
        if (state.ordersLeft <= 5) margin = 1;                    // spend it or lose it
        else if (scarcity < 0.45) margin = Math.min(room, 6);    // capacity scarce: be picky
        else if (scarcity < 0.8) margin = Math.min(room, 4);
        else margin = Math.min(room, 2);                          // capacity plentiful: compete
        if (room < margin) return null;
        return orderCost(state.order) + margin;
      }
    },
    {
      id: "taktik-v2",
      name: "Taktik",
      version: "v2",
      tagline: "Taktik, tuned: profit per capacity unit",
      description: "Like Taktik v1, but judges orders by profit per capacity unit, refuses big low-yield orders early, and dumps capacity harder in the final orders.",
      bid: function (state) {
        var room = profitRoom(state);
        if (state.order.size > state.ownCapacity) return null;
        if (room < 1) return null;
        var late = state.ordersLeft <= 6;
        // Refuse orders whose ceiling cannot pay at least ~1.2 profit per
        // capacity unit while there is still time to wait for better ones.
        if (!late && room / state.order.size < 1.2) return null;
        var margin;
        if (state.ordersLeft <= 3) margin = 1;               // spend it or lose it
        else if (late) margin = Math.min(room, 3);
        else if (state.ownCapacity <= 8) margin = Math.min(room, Math.max(6, state.order.size * 2));
        else margin = Math.min(room, Math.max(5, state.order.size * 2));
        return orderCost(state.order) + margin;
      }
    },
    {
      id: "zufall-fix",
      name: "Zufall-fix",
      version: "v1",
      tagline: "Seeded pseudo-random",
      description: "Picks a pseudo-random margin from the duel seed. Looks chaotic, replays bit-for-bit identically.",
      bid: function (state) {
        var room = profitRoom(state);
        if (state.order.size > state.ownCapacity) return null;
        if (room < 1) return null;
        if (state.random < 0.12) return null; // occasional seeded pass
        var margin = 1 + Math.floor(state.random * room);
        return orderCost(state.order) + Math.min(room, margin);
      }
    }
  ];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }
  function botLabel(bot) { return bot.name + " " + bot.version; }

  /* ---------- duel engine ---------- */

  // One leg: seatA bot and seatB bot play the 30 orders once, fresh capacity.
  function runLeg(orders, seatABot, seatBBot, seed, legIndex) {
    var cap = { A: START_CAPACITY, B: START_CAPACITY };
    var score = { A: 0, B: 0 };
    var seats = { A: seatABot, B: seatBBot };
    var entries = [];

    orders.forEach(function (order) {
      var bids = {};
      ["A", "B"].forEach(function (seat) {
        var bot = seats[seat];
        var state = {
          order: { index: order.index, size: order.size, ceiling: order.ceiling },
          ownCapacity: cap[seat],
          ordersLeft: ORDERS_PER_LEG - order.index,
          orderIndex: order.index,
          seat: seat,
          random: decisionRandom(seed, legIndex, order.index, seat, bot.id)
        };
        var raw;
        try { raw = bot.bid(state); } catch (e) { raw = null; }
        var check = validateBid(raw, order, cap[seat]);
        bids[seat] = {
          botId: bot.id,
          bid: (typeof raw === "number" && isFinite(raw)) ? raw : null,
          valid: check.valid,
          pass: !!check.pass,
          reason: check.reason
        };
      });

      var winnerSeat = null;
      var why;
      var a = bids.A, b = bids.B;
      if (a.valid && b.valid) {
        if (a.bid < b.bid) { winnerSeat = "A"; why = "lowest valid bid (" + a.bid + " < " + b.bid + ")"; }
        else if (b.bid < a.bid) { winnerSeat = "B"; why = "lowest valid bid (" + b.bid + " < " + a.bid + ")"; }
        else { winnerSeat = "A"; why = "tie at " + a.bid + " — fixed seat priority goes to seat A"; }
      } else if (a.valid) {
        winnerSeat = "A"; why = "only valid bid (seat B: " + b.reason + ")";
      } else if (b.valid) {
        winnerSeat = "B"; why = "only valid bid (seat A: " + a.reason + ")";
      } else {
        why = "no valid bid (A: " + a.reason + "; B: " + b.reason + ") — order unfilled";
      }

      var profit = 0;
      if (winnerSeat) {
        profit = bids[winnerSeat].bid - orderCost(order);
        cap[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
      }

      entries.push({
        leg: legIndex,
        orderIndex: order.index,
        size: order.size,
        ceiling: order.ceiling,
        cost: orderCost(order),
        bids: bids,
        winnerSeat: winnerSeat,
        winnerBotId: winnerSeat ? seats[winnerSeat].id : null,
        profit: profit,
        why: why,
        capacityAfter: { A: cap.A, B: cap.B },
        scoreAfter: { A: score.A, B: score.B }
      });
    });

    return {
      leg: legIndex,
      seatA: seatABot.id,
      seatB: seatBBot.id,
      entries: entries,
      score: score,
      capacityLeft: cap
    };
  }

  // Full duel: the same 30-order sequence is played twice, seats swapped.
  // Higher combined total wins; equal totals are a draw.
  function runDuel(botAId, botBId, seedInput) {
    var botA = typeof botAId === "object" ? botAId : botById(botAId);
    var botB = typeof botBId === "object" ? botBId : botById(botBId);
    if (!botA || !botB) throw new Error("unknown bot: " + botAId + " / " + botBId);
    var seed = normaliseSeed(seedInput);
    var orders = generateOrders(seed);

    var leg1 = runLeg(orders, botA, botB, seed, 1); // botA in seat A
    var leg2 = runLeg(orders, botB, botA, seed, 2); // seats swapped

    var totals = {};
    totals[botA.id] = leg1.score.A + leg2.score.B;
    totals[botB.id] = leg1.score.B + leg2.score.A;
    // Same bot on both sides: totals collapse to one key; keep seat totals too.
    var winnerBotId = null;
    if (botA.id !== botB.id) {
      if (totals[botA.id] > totals[botB.id]) winnerBotId = botA.id;
      else if (totals[botB.id] > totals[botA.id]) winnerBotId = botB.id;
    }

    var log = {
      game: "BotArena",
      version: 1,
      seed: seed,
      botA: botA.id,
      botB: botB.id,
      ordersPerLeg: ORDERS_PER_LEG,
      startCapacity: START_CAPACITY,
      costPerUnit: COST_PER_UNIT,
      orders: orders,
      legs: [leg1, leg2],
      totals: totals,
      winnerBotId: winnerBotId,
      result: winnerBotId ? "win" : "draw"
    };
    log.hash = duelHash(log);
    return log;
  }

  // Short hash of the canonical duel log (FNV-1a 32-bit, 8 hex chars).
  // The hash field itself is excluded.
  function duelHash(log) {
    var copy = {};
    Object.keys(log).forEach(function (k) { if (k !== "hash") copy[k] = log[k]; });
    return hashHex(JSON.stringify(copy));
  }

  /* ---------- leaderboard: round-robin, both seat orders ---------- */

  function runLeaderboard(baseSeedInput) {
    var baseSeed = normaliseSeed(baseSeedInput == null ? 42 : baseSeedInput);
    var table = {};
    BOTS.forEach(function (bot) {
      table[bot.id] = { botId: bot.id, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0, scoreAgainst: 0 };
    });
    var matches = [];
    var pairIndex = 0;
    for (var i = 0; i < BOTS.length; i++) {
      for (var j = i + 1; j < BOTS.length; j++) {
        // Both seat orders, each its own seed so the two duels differ.
        [[BOTS[i], BOTS[j]], [BOTS[j], BOTS[i]]].forEach(function (pair, k) {
          var seed = (baseSeed + pairIndex * 1009 + k * 9176) >>> 0;
          var duel = runDuel(pair[0].id, pair[1].id, seed);
          matches.push({ botA: pair[0].id, botB: pair[1].id, seed: seed, hash: duel.hash, totals: duel.totals, winnerBotId: duel.winnerBotId });
          [pair[0], pair[1]].forEach(function (bot) {
            var row = table[bot.id];
            var other = bot.id === pair[0].id ? pair[1] : pair[0];
            row.played += 1;
            row.scoreFor += duel.totals[bot.id];
            row.scoreAgainst += duel.totals[other.id];
            if (duel.winnerBotId === bot.id) { row.won += 1; row.points += 3; }
            else if (duel.winnerBotId === null) { row.drawn += 1; row.points += 1; }
            else { row.lost += 1; }
          });
        });
        pairIndex += 1;
      }
    }
    var rows = BOTS.map(function (bot) {
      var r = table[bot.id];
      r.avgScore = r.played ? Math.round((r.scoreFor / r.played) * 10) / 10 : 0;
      return r;
    }).sort(function (x, y) {
      return y.points - x.points || y.avgScore - x.avgScore || (x.botId < y.botId ? -1 : 1);
    });
    return { baseSeed: baseSeed, rows: rows, matches: matches };
  }

  /* ---------- version comparison ---------- */

  // Focal outcome of one entry from the compared bot's point of view.
  function focalOutcome(entry, focalId) {
    if (!entry.winnerBotId) return { result: "unfilled", profit: 0 };
    if (entry.winnerBotId === focalId) return { result: "won order", profit: entry.profit };
    return { result: "lost order", profit: 0 };
  }

  // Bot X and bot Y each face the same 3 opponents with the same seeds.
  function compareBots(botXId, botYId, baseSeedInput) {
    var baseSeed = normaliseSeed(baseSeedInput == null ? 42 : baseSeedInput);
    var opponents = BOTS.filter(function (b) { return b.id !== botXId && b.id !== botYId; }).slice(0, 3);
    var rows = [];
    var changed = [];
    var totals = { x: 0, y: 0, xWins: 0, yWins: 0, draws: 0 };

    opponents.forEach(function (opp, idx) {
      var seed = (baseSeed + idx * 7919) >>> 0;
      var duelX = runDuel(botXId, opp.id, seed);
      var duelY = runDuel(botYId, opp.id, seed);
      var row = {
        opponentId: opp.id,
        seed: seed,
        xScore: duelX.totals[botXId], xAgainst: duelX.totals[opp.id], xHash: duelX.hash,
        yScore: duelY.totals[botYId], yAgainst: duelY.totals[opp.id], yHash: duelY.hash
      };
      row.diff = row.yScore - row.xScore;
      rows.push(row);
      totals.x += row.xScore; totals.y += row.yScore;
      if (duelX.winnerBotId === botXId) totals.xWins += 1; else if (!duelX.winnerBotId) totals.draws += 1;
      if (duelY.winnerBotId === botYId) totals.yWins += 1; else if (!duelY.winnerBotId) totals.draws += 1;

      for (var leg = 0; leg < 2; leg++) {
        for (var o = 0; o < ORDERS_PER_LEG; o++) {
          var ex = duelX.legs[leg].entries[o];
          var ey = duelY.legs[leg].entries[o];
          var fx = focalOutcome(ex, botXId);
          var fy = focalOutcome(ey, botYId);
          if (fx.result !== fy.result || fx.profit !== fy.profit) {
            changed.push({
              opponentId: opp.id, seed: seed, leg: leg + 1, orderIndex: o,
              size: ex.size, ceiling: ex.ceiling,
              xResult: fx.result, xProfit: fx.profit,
              yResult: fy.result, yProfit: fy.profit
            });
          }
        }
      }
    });

    return {
      botX: botXId, botY: botYId, baseSeed: baseSeed,
      opponents: opponents.map(function (b) { return b.id; }),
      rows: rows, totals: totals, diff: totals.y - totals.x, changed: changed
    };
  }

  var api = {
    ORDERS_PER_LEG: ORDERS_PER_LEG,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS,
    botById: botById,
    botLabel: botLabel,
    normaliseSeed: normaliseSeed,
    generateOrders: generateOrders,
    orderCost: orderCost,
    validateBid: validateBid,
    runLeg: runLeg,
    runDuel: runDuel,
    duelHash: duelHash,
    hashHex: hashHex,
    runLeaderboard: runLeaderboard,
    compareBots: compareBots
  };

  global.BotArena = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
