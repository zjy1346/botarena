/**
 * BotArena build entry (Node 22+, no external dependencies).
 *
 * Run:  node main.ts            (Node >= 22.6 strips types natively;
 *                                on Node 22.6-22.17 add --experimental-strip-types)
 *
 * Writes to /output (override with OUTPUT_DIR for a local dry run):
 *   /output/game/index.html   the arena (open in desktop Chrome, file:// works)
 *   /output/game/logic.js     deterministic core logic, loaded by index.html
 *   /output/screenshots/      1280x800 screenshots (see screenshots/README.md)
 *   /output/dossier.json      machine-readable summary of this entry
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const sourceDir: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = process.env.OUTPUT_DIR ?? "/output";

function copyTree(from: string, to: string): string[] {
  const copied: string[] = [];
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyTree(src, dst));
    } else {
      copyFileSync(src, dst);
      copied.push(dst);
    }
  }
  return copied;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function main(): void {
  const gameSource = join(sourceDir, "game");
  if (!existsSync(join(gameSource, "index.html")) || !existsSync(join(gameSource, "logic.js"))) {
    throw new Error("game/index.html and game/logic.js must sit next to main.ts");
  }

  mkdirSync(outputDir, { recursive: true });
  const gameFiles = copyTree(gameSource, join(outputDir, "game"));

  // Screenshots are taken separately at 1280x800; always create the folder
  // and copy whatever is present (at minimum the placeholder note).
  const screenshotsOut = join(outputDir, "screenshots");
  mkdirSync(screenshotsOut, { recursive: true });
  const screenshotsSource = join(sourceDir, "screenshots");
  const screenshotFiles = existsSync(screenshotsSource)
    ? copyTree(screenshotsSource, screenshotsOut)
    : [];

  const dossier = {
    title: "BotArena — a replayable duel arena for autonomous bots",
    summary:
      "Two bots bid hidden integers on 30 delivery orders (size 1-5, ceiling 8-28, " +
      "24 starting capacity, cost 3/unit). Lowest valid bid wins; ties go to seat A. " +
      "The same order sequence is replayed with seats swapped. Same seed + same bots " +
      "always produce the identical duel log and short FNV-1a hash.",
    howToOpen:
      "Open game/index.html in desktop Chrome. No server, no build step, no network. " +
      "Views: #arena #replay #leaderboard #compare #dev. " +
      "Reproducible states via ?seed=42&step=16 (also accepted after the hash).",
    views: ["arena", "replay", "leaderboard", "compare", "dev"],
    bots: ["Sprint v1", "Marge v1", "Taktik v1", "Taktik v2", "Zufall-fix v1"],
    rules: {
      ordersPerLeg: 30,
      legs: 2,
      seatsSwappedInSecondLeg: true,
      orderSizeRange: [1, 5],
      priceCeilingRange: [8, 28],
      startCapacity: 24,
      costPerUnit: 3,
      tiePriority: "seat A",
      scoring: "winner earns bid - cost; higher combined total wins, equal is a draw",
    },
    determinism:
      "Seeded mulberry32 order generation; per-decision seeded random for bots; " +
      "FNV-1a 32-bit short hash of the canonical duel log, shown in Replay and " +
      "verified on JSON import. Covered by test.mjs (node test.mjs).",
    files: gameFiles.map((path) => ({
      path: path.slice(outputDir.length + 1),
      bytes: statSync(path).size,
      sha256: sha256(path),
    })),
    screenshots: screenshotFiles.map((path) => path.slice(outputDir.length + 1)),
    license: "MIT",
    aiAssistance:
      "Built with AI assistance (code, bots, UI and tests drafted by an AI assistant " +
      "and verified by running the included deterministic test suite).",
  };

  writeFileSync(join(outputDir, "dossier.json"), JSON.stringify(dossier, null, 2) + "\n");
  console.log(`BotArena written to ${outputDir}:`);
  for (const file of [...gameFiles, ...screenshotFiles, join(outputDir, "dossier.json")]) {
    console.log("  " + file);
  }
}

main();
